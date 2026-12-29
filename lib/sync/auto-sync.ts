export type SyncPhase =
  | { phase: 'idle' }
  | { phase: 'scheduled'; at: number }
  | { phase: 'running' }
  | { phase: 'retry'; at: number; message?: string }
  | { phase: 'blocked'; message: string };

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

function isBlockingError(e: { kind?: string; status?: number }): boolean {
  if (e.kind === 'blocked' || e.kind === 'unauthorized') return true;
  // Transient sync kinds (rate limits incl. HTTP 403, branch races, network, locks) never block permanently.
  if (
    e.kind === 'retry' ||
    e.kind === 'busy' ||
    e.kind === 'head-moved' ||
    e.kind === 'ambiguous'
  ) {
    return false;
  }
  return !!(
    e.status &&
    e.status >= 400 &&
    e.status < 500 &&
    e.status !== 408 &&
    e.status !== 429
  );
}

// Only explicit local edits and foreground/network events enqueue automatic work.
// All runs execute on one serial promise chain (never overlapping). Generation guard
// makes jobs enqueued before reset()/dispose() skip without touching live state.
export class AutoSyncQueue {
  private requested = 0; // automatic requests enqueued (monotonic within generation)
  private completed = 0; // automatic requests confirmed covered by a successful run
  private autoJobQueued = false; // single-flight guard: at most one automatic job queued/running per generation
  private firstPending = 0;
  private notBefore = 0;
  private rateUntil = 0;
  private timer: unknown = null;
  private blocked = false;
  private disposed = false;
  private generation = 0;
  private runningGeneration: number | null = null;
  private tail: Promise<unknown> = Promise.resolve();

  private readonly debounceMs: number;
  private readonly maxDelayMs: number;
  private readonly run: (automatic: boolean) => Promise<boolean>;
  private readonly allowed: () => boolean;
  private readonly onState: (state: SyncPhase) => void;
  private readonly clock: Clock;

  constructor(
    run: (automatic: boolean) => Promise<boolean>,
    allowed: () => boolean,
    onState: (state: SyncPhase) => void,
    clock: Clock = realClock,
    options: { debounceMs?: number; maxDelayMs?: number } = {},
  ) {
    this.run = run;
    this.allowed = allowed;
    this.onState = onState;
    this.clock = clock;
    this.debounceMs = options.debounceMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 10000;
  }

  request(): void {
    if (this.disposed) return;
    if (this.requested === this.completed) this.firstPending = this.clock.now();
    this.requested++;
    if (this.runningGeneration !== this.generation) this.schedule();
  }

  reset(): void {
    this.generation++;
    this.requested = 0;
    this.completed = 0;
    this.autoJobQueued = false;
    this.blocked = false;
    this.rateUntil = 0;
    this.notBefore = 0;
    this.cancelTimer();
    this.emit({ phase: 'idle' });
  }

  pause(): void {
    this.cancelTimer();
  }

  resume(): void {
    if (this.runningGeneration !== this.generation) this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.cancelTimer();
    this.listeners.clear();
  }

  subscribe(listener: (state: SyncPhase) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Manual immediate sync: always runs once (even if autoSync disabled or caught up),
  // serialized after any currently executing run. Covers automatic requests enqueued
  // before this call started.
  flushNow(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    this.cancelTimer();
    const target = this.requested;
    return this.enqueueRun(
      false,
      () => {
        this.completed = Math.max(this.completed, target);
      },
      true,
    );
  }

  private listeners = new Set<(state: SyncPhase) => void>();

  private emit(state: SyncPhase): void {
    this.onState(state);
    for (const fn of this.listeners) fn(state);
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(): void {
    if (
      this.disposed ||
      this.blocked ||
      !this.allowed() ||
      this.requested <= this.completed
    ) {
      return;
    }
    this.cancelTimer();
    const now = this.clock.now();
    // A rate limit is a gate, never a timer that wakes the client on expiry.
    if (this.rateUntil > now) return;
    const due = Math.max(
      this.notBefore,
      Math.min(now + this.debounceMs, this.firstPending + this.maxDelayMs),
    );
    if (due <= now + 50) {
      this.startScheduled();
      return;
    }
    this.emit({ phase: 'scheduled', at: due });
    const gen = this.generation;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (gen !== this.generation || this.disposed) return;
      this.startScheduled();
    }, due - now);
  }

  private startScheduled(): void {
    if (
      this.disposed ||
      this.blocked ||
      !this.allowed() ||
      this.requested <= this.completed ||
      this.autoJobQueued
    ) {
      return;
    }
    const gen = this.generation;
    let coveredTarget = this.requested;
    this.autoJobQueued = true;
    void this.enqueueRun(
      true,
      () => {
        this.completed = Math.max(this.completed, coveredTarget);
      },
      false,
      {
        onStart: () => {
          coveredTarget = this.requested;
        },
        onSettled: () => {
          if (gen === this.generation) this.autoJobQueued = false;
        },
      },
    );
  }

  private enqueueRun(
    automatic: boolean,
    onSuccess: () => void,
    bypassAllowed: boolean,
    hooks: { onStart?: () => void; onSettled?: () => void } = {},
  ): Promise<boolean> {
    const gen = this.generation;
    const job = this.tail.then(async (): Promise<boolean> => {
      if (this.disposed || gen !== this.generation) return false;
      if (!bypassAllowed && (this.blocked || !this.allowed())) return false;
      if (this.rateUntil > this.clock.now()) {
        this.emit({
          phase: 'retry',
          at: this.rateUntil,
          message: 'GitHub API 限流，请稍后重试',
        });
        return false;
      }
      this.runningGeneration = gen;
      this.emit({ phase: 'running' });
      hooks.onStart?.();
      try {
        const ok = await this.run(automatic);
        if (gen !== this.generation || this.disposed) return ok;
        if (ok) {
          this.blocked = false;
          onSuccess();
          this.notBefore = 0;
        } else {
          this.notBefore = this.clock.now() + 5000;
          this.emit({ phase: 'retry', at: this.notBefore });
        }
        return ok;
      } catch (err) {
        if (gen !== this.generation || this.disposed) return false;
        this.handleFailure(
          err as { kind?: string; message?: string; retryAt?: number; status?: number },
        );
        return false;
      } finally {
        this.runningGeneration = null;
        hooks.onSettled?.();
      }
    });

    this.tail = job.then(
      () => undefined,
      () => undefined,
    );

    return job.then((result) => {
      if (!this.disposed && gen === this.generation) {
        if (this.blocked) {
          // A manual success or reset can unblock automatic work.
        } else if (this.requested > this.completed && this.allowed()) {
          // Edits arriving while a batch is uploading are already debounced by the
          // transfer. Only the successful batch may trigger an immediate follow-up.
          if (result) {
            this.cancelTimer();
            this.startScheduled();
          } else this.schedule();
        } else {
          this.emit({ phase: 'idle' });
        }
      }
      return result;
    });
  }

  private handleFailure(e: {
    kind?: string;
    message?: string;
    retryAt?: number;
    status?: number;
  }): void {
    if (e.kind === 'busy') {
      this.notBefore = this.clock.now() + 2000;
      return;
    }
    if (isBlockingError(e)) {
      this.blocked = true;
      this.emit({
        phase: 'blocked',
        message: e.message || '同步需要处理后才能继续',
      });
      return;
    }
    const wait =
      e.retryAt && e.retryAt > this.clock.now() ? e.retryAt - this.clock.now() : 15000;
    this.notBefore = this.clock.now() + wait;
    if (e.status === 429 || e.status === 403) {
      this.cancelTimer();
      this.rateUntil = this.notBefore;
    }
    this.emit({
      phase: 'retry',
      at: this.notBefore,
      message: e.message || '网络暂不可用',
    });
  }
}
