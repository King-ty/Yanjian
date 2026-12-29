import { DISCUSSIONS_PATH, isDiscussionPath } from '../domain/reports.ts';
import { expandIndexChanges } from './index-publication.ts';
import { pendingCommit, recoveredBase, verifyCommits } from './commit-recovery.ts';
import { planReportRefresh } from './report-cache.ts';
import { mergeRestored } from './restore-merge.ts';
import { downloadChecked } from './downloads.ts';
import {
  isVerifiedBase,
  noPendingChanges,
  cacheScope,
  sealBase,
} from './base-cache.ts';
import { acknowledgeEdits, editVersion } from '../platform/workspace-tx.ts';
import type { LocalSnapshot, LocalStore } from '../platform/types.ts';
import type { SyncLock } from '../platform/locks.ts';
import { LockBusyError, createNavigatorLock } from '../platform/locks.ts';
import type { GitHubTransport } from './github-transport.ts';
import { SyncError, HeadMovedError, AmbiguousCommitError } from './errors.ts';
import { mergeWorkspaces, pinConflictsForPush } from './merge.ts';
import {
  assembleRemoteState,
  checkedMetadata,
  computeOutgoingChanges,
  isSmallCachedPath,
} from './remote-state.ts';
import {
  serializeWorkspaceFiles,
  cloneWorkspace,
  emptyWorkspace,
  type StoredBase,
  type WorkspaceState,
} from '../domain/workspace.ts';
import { gitBlobSha } from './git-sha.ts';
import type { Conflict } from '../domain/types.ts';

export interface SyncOutcome {
  status: 'synced' | 'noop' | 'busy';
  commitSha?: string;
  pushedFiles: number;
  conflictCount: number;
  remoteHead: string;
}

export interface SyncEngineDeps {
  store: LocalStore;
  getTransport: () => GitHubTransport | null;
  lock?: SyncLock;
  deviceId?: string;
  branch?: string | (() => string);
  expectedRepoId?: number | (() => number | undefined);
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onAfterCommit?: (info: {
    commitSha: string;
    recordsChanged: boolean;
  }) => Promise<void>;
  onProgress?: (p: {
    phase: 'listing' | 'downloading' | 'merging' | 'committing' | 'done';
    needsInitialization?: boolean;
    staged?: boolean;
    done?: number;
    total?: number;
  }) => void;
}

export class SyncEngine {
  private inflight: Promise<SyncOutcome> | null = null;
  private readonly store: LocalStore;
  private readonly getTransport: () => GitHubTransport | null;
  private readonly lock: SyncLock;
  private readonly branch: string | (() => string);
  private readonly expectedRepoId?: number | (() => number | undefined);
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onAfterCommit?: SyncEngineDeps['onAfterCommit'];
  private readonly onProgress?: SyncEngineDeps['onProgress'];

  constructor(deps: SyncEngineDeps) {
    this.store = deps.store;
    this.getTransport = deps.getTransport;
    this.lock = deps.lock || createNavigatorLock();
    this.branch = deps.branch ?? 'main';
    this.expectedRepoId = deps.expectedRepoId;
    this.now = deps.now || (() => Date.now());
    this.sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.onAfterCommit = deps.onAfterCommit;
    this.onProgress = deps.onProgress;
  }

  sync(options: { maxAttempts?: number } = {}): Promise<SyncOutcome> {
    if (this.inflight) return this.inflight;
    const maxAttempts = options.maxAttempts ?? 4;
    const run = this.lock
      .run(() => this.runLoop(maxAttempts))
      .catch((err) => {
        if (err instanceof LockBusyError) {
          throw new SyncError('busy', '另一个标签页正在同步', { status: 0 });
        }
        throw err;
      })
      .finally(() => {
        this.inflight = null;
      });
    this.inflight = run;
    return run;
  }

  private branchName(): string {
    return typeof this.branch === 'function' ? this.branch() : this.branch;
  }

  private verifyUnverifiedOps(transport: GitHubTransport, ref = this.branchName()) {
    return verifyCommits(this.store, transport, ref);
  }

  private async checkRepoOnce(
    transport: GitHubTransport,
    cache: { checked: boolean },
  ): Promise<void> {
    if (cache.checked) return;
    const meta = await transport.getRepoMeta();
    if (meta.private !== true || meta.archived) {
      throw new SyncError(
        'blocked',
        '目标数据仓库必须是私有且未归档的仓库（为保护隐私已拒绝写入）',
        {
          status: 403,
        },
      );
    }
    if (meta.full_name.toLowerCase() !== transport.ownerRepo.toLowerCase()) {
      throw new SyncError('blocked', '目标仓库名称与连接配置不一致', { status: 403 });
    }
    const expectedRepoId =
      typeof this.expectedRepoId === 'function'
        ? this.expectedRepoId()
        : this.expectedRepoId;
    if (expectedRepoId && Number(meta.id) !== Number(expectedRepoId)) {
      throw new SyncError('blocked', '数据仓库数字 ID 与预期不符（防止误写仓库）', {
        status: 403,
      });
    }
    cache.checked = true;
  }

  private async runLoop(maxAttempts: number): Promise<SyncOutcome> {
    const transport = this.getTransport();
    if (!transport)
      throw new SyncError('unauthorized', '尚未连接 GitHub 数据仓库', { status: 401 });
    const repoCache = { checked: false };

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      this.onProgress?.({ phase: 'listing' });
      await this.store.ensureBase?.();
      const offline = () => {
        throw new SyncError('unauthorized', '恢复后请重新连接 GitHub', { status: 401 });
      };
      const snap = this.store.getSnapshot();
      if (snap.meta.restored === 'offline') offline();
      const branchName = this.branchName();
      const remoteHead = await transport.getBranchHead(branchName);
      const expected =
        typeof this.expectedRepoId === 'function'
          ? this.expectedRepoId()
          : this.expectedRepoId;
      const scope = cacheScope(transport.ownerRepo, branchName, expected);
      const match = await isVerifiedBase(snap.base, scope);
      // A v2 cache predates the discussion catalog. Relist root and data
      // once, but preserve verified Markdown, inbox and decision subtrees.
      const valid =
        match ||
        (await isVerifiedBase(
          snap.base,
          cacheScope(transport.ownerRepo, branchName, expected, 2),
        ));
      const same = match && remoteHead === snap.base.headOid;
      // BroadcastChannel delivery can lag behind another tab's committed edit.
      // Check the persisted revision without taking a write lock.
      if (same && noPendingChanges(snap)) await this.store.ensureBase?.(true);
      const latest = this.store.getSnapshot();
      if (same && latest.revision === snap.revision && noPendingChanges(latest)) {
        this.onProgress?.({ phase: 'done' });
        return { status: 'noop', pushedFiles: 0, conflictCount: 0, remoteHead };
      }
      // Even a clean cached head grants no permission to read new content or
      // write. Validate identity, visibility and archive status before either.
      await this.checkRepoOnce(transport, repoCache);
      const proof = await this.verifyUnverifiedOps(transport, remoteHead);
      const directories: Record<string, string> = same
        ? { ...snap.base.cache!.directories }
        : {};
      const remotePathShas = same
        ? new Map(Object.entries(snap.base.fileShas!))
        : await transport.listTrackedPaths(remoteHead, {
            directories,
            previous: valid
              ? {
                  directories: match
                    ? snap.base.cache!.directories
                    : { ...snap.base.cache!.directories, '': '', data: '' },
                  files: snap.base.fileShas!,
                }
              : undefined,
          });
      const input = valid
        ? snap.base
        : { headOid: '', state: emptyWorkspace(), fileShas: {}, fileTexts: {} };

      const staging = !valid ? this.store.downloads : undefined;
      let remoteState: WorkspaceState;
      let remoteTexts = new Map<string, string>();
      const baseFileShas = input.fileShas || {};
      const baseFileTexts = input.fileTexts || {};

      if (same) {
        // Remote unchanged since last known base: zero blob downloads needed.
        remoteState = snap.base.state;
        for (const [p, t] of Object.entries(baseFileTexts)) {
          if (isSmallCachedPath(p)) remoteTexts.set(p, t);
        }
        checkedMetadata(remoteTexts, remotePathShas);
      } else {
        const toFetch: string[] = [];
        for (const [p, sha] of remotePathShas) {
          if (p === 'data/desk.json' || isDiscussionPath(p)) continue; // never download derived full preview index
          if (baseFileShas[p] !== sha) toFetch.push(p);
        }
        // Also need base.fileTexts for unchanged small files -> they come from cache.
        // Ensure previously cached base.fileTexts covers every unchanged small path.
        const missingCachedSmall: string[] = [];
        for (const [p, sha] of remotePathShas) {
          if (!isSmallCachedPath(p)) continue;
          if (baseFileShas[p] === sha && baseFileTexts[p] === undefined)
            missingCachedSmall.push(p);
        }
        const fetchList = [...new Set([...toFetch, ...missingCachedSmall])];
        const changedTexts = await downloadChecked({
          initial: !valid,
          cache: staging,
          scope,
          transport,
          head: remoteHead,
          paths: fetchList,
          shas: remotePathShas,
          progress: (done) =>
            this.onProgress?.({
              phase: 'downloading',
              done,
              total: fetchList.length,
              staged: !!staging,
            }),
        });
        const asm = await assembleRemoteState(input, remotePathShas, changedTexts);
        remoteState = asm.state;
        remoteTexts = asm.remoteTexts;
      }

      const recovered =
        proof && !snap.meta.restored
          ? await recoveredBase(
              proof,
              scope,
              transport,
              remoteHead,
              directories,
              remotePathShas,
              remoteTexts,
              remoteState,
            )
          : undefined;
      // Read local snapshot AFTER network awaits: concurrent local edits saved during pull
      // must be merged, never overwritten by a pre-download snapshot via applyWorkspace diff.
      if (this.store.getSnapshot().base.loaded === false)
        await this.store.ensureBase?.();
      const localSnap = this.store.getSnapshot();
      if (localSnap.base.headOid !== snap.base.headOid) continue;
      const effectiveBaseState =
        recovered ?? (localSnap.base.headOid ? localSnap.base.state : emptyLikeBase());

      this.onProgress?.({
        phase: 'merging',
        needsInitialization:
          remotePathShas.size === 0 ||
          (remotePathShas.size === 1 && remotePathShas.has('data/aliases.json')),
      });
      const refresh = same
        ? undefined
        : planReportRefresh(input, remoteState.reports, remotePathShas);
      const reconcile = (snapshot: LocalSnapshot) => {
        const { state } = snapshot;
        if (snapshot.meta.restored)
          return { ...mergeRestored(state, remoteState), refresh: undefined };
        const working = refresh?.(state) ?? state;
        return {
          ...mergeWorkspaces(effectiveBaseState, working, remoteState),
          refresh: working === state ? undefined : working.reports,
        };
      };
      const merged = reconcile(localSnap);

      // Sticky unresolved conflicts: carry forward prior unresolved conflicts not yet resolved by user.
      const conflictMap = new Map<string, Conflict>();
      for (const c of localSnap.conflicts) conflictMap.set(c.id, c);
      for (const c of merged.conflicts) conflictMap.set(c.id, c);
      let conflicts = [...conflictMap.values()];

      const remoteChanged =
        localSnap.base.headOid !== remoteHead && localSnap.base.headOid !== '';
      const localHadEdits = hasUnsyncedLocalEdits(effectiveBaseState, localSnap.state);

      // Apply merged working state + conflicts + protection backup in one local transaction.
      await this.store.transact(
        (tx) => {
          // Another tab may have committed to IndexedDB between the pull and this write.
          if (tx.original.meta.restored === 'offline') offline();
          const latest =
            tx.original.revision === localSnap.revision
              ? merged
              : reconcile(tx.original);
          if (latest !== merged) {
            const all = new Map(tx.original.conflicts.map((c) => [c.id, c]));
            for (const conflict of latest.conflicts) all.set(conflict.id, conflict);
            conflicts = [...all.values()];
          }
          if (latest.refresh) tx.restoreReports(latest.refresh);
          tx.applyWorkspace(latest.state);
          tx.setConflicts(conflicts);
        },
        {
          forceBackup:
            remoteChanged &&
            (!!merged.refresh ||
              localHadEdits ||
              Object.keys(remoteState.records).length > 0),
          reason: 'pre-merge-sync',
          remote: true,
        },
      );

      const captured = this.store.getSnapshot();
      const included = editVersion(captured.meta);
      const maskedState = pinConflictsForPush(captured.state, remoteState, conflicts);
      const desiredFiles = await serializeWorkspaceFiles(maskedState);
      const changes = await computeOutgoingChanges(
        maskedState,
        remoteState,
        remotePathShas,
        remoteTexts,
        desiredFiles,
      );

      if (
        !same &&
        (!match ||
          directories.inbox !== snap.base.cache!.directories.inbox ||
          directories['data/discussions'] !==
            snap.base.cache!.directories['data/discussions'] ||
          remotePathShas.get(DISCUSSIONS_PATH) !== baseFileShas[DISCUSSIONS_PATH]) &&
        (Object.keys(remoteState.reports).length ||
          remotePathShas.has(DISCUSSIONS_PATH))
      ) {
        const { publishDiscussions } = await import('./discussion-publication.ts');
        await publishDiscussions(
          changes,
          transport,
          remoteHead,
          directories,
          remotePathShas,
          remoteState,
        );
      }

      if (!changes.length) {
        const cleanBase: StoredBase = await sealBase(
          {
            headOid: remoteHead,
            state: cloneWorkspace(remoteState),
            fileShas: Object.fromEntries(remotePathShas),
            fileTexts: Object.fromEntries(remoteTexts),
          },
          scope,
          directories,
        );
        await this.store.transact((tx) => {
          tx.setBase(cleanBase);
          tx.updateMeta({
            ...acknowledgeEdits(tx.original.meta, included),
            restored: false,
            unverifiedOps: [],
            pendingCommit: undefined,
          });
        });
        await staging?.clear().catch(() => {});
        this.onProgress?.({ phase: 'done' });
        return {
          status: remoteChanged || localHadEdits ? 'synced' : 'noop',
          pushedFiles: 0,
          conflictCount: conflicts.length,
          remoteHead,
        };
      }

      await this.checkRepoOnce(transport, repoCache);

      await expandIndexChanges(
        changes,
        transport,
        remoteHead,
        directories,
        remotePathShas.get('data/desk.json'),
        remoteState,
      );
      const opId = crypto.randomUUID();
      const headline = `yanjian: sync (${changes.length} files)`;
      this.onProgress?.({ phase: 'committing' });
      try {
        const { commitSha } = await transport.commitFiles({
          branch: branchName,
          expectedHeadOid: remoteHead,
          headline,
          opId,
          changes,
        });

        // Exact remote state at commitSha: maskedState + unchanged remote reports.
        const afterState: WorkspaceState = {
          ...cloneWorkspace(maskedState),
          reports: { ...remoteState.reports },
        };
        const nextShas: Record<string, string> = Object.fromEntries(remotePathShas);
        const nextTexts: Record<string, string> = Object.fromEntries(remoteTexts);
        for (const ch of changes) {
          if (ch.path.startsWith('data/index/')) continue;
          if (ch.content === null) {
            delete nextShas[ch.path];
            delete nextTexts[ch.path];
          } else {
            nextShas[ch.path] = await gitBlobSha(ch.content);
            if (isSmallCachedPath(ch.path)) nextTexts[ch.path] = ch.content;
          }
        }

        const recordsChanged = changes.some(
          (c) => c.path.startsWith('records/') || c.path === 'data/desk.json',
        );
        const committedBase = await sealBase(
          {
            headOid: commitSha,
            state: afterState,
            fileShas: nextShas,
            fileTexts: nextTexts,
          },
          scope,
          directories,
          changes.map((c) => c.path),
        );
        await this.store.transact((tx) => {
          tx.setBase(committedBase);
          tx.updateMeta({
            ...acknowledgeEdits(tx.original.meta, included),
            restored: false,
            unverifiedOps: tx.original.meta.unverifiedOps.filter(
              (o) => o !== opId && o !== proof?.opId,
            ),
            pendingCommit: undefined,
          });
        });

        await staging?.clear().catch(() => {});
        if (this.onAfterCommit) {
          try {
            await this.onAfterCommit({ commitSha, recordsChanged });
          } catch {
            // External push callbacks manage their own retry UI; never fail a committed sync.
          }
        }

        this.onProgress?.({ phase: 'done' });
        return {
          status: 'synced',
          commitSha,
          pushedFiles: changes.length,
          conflictCount: conflicts.length,
          remoteHead: commitSha,
        };
      } catch (err) {
        if (err instanceof HeadMovedError) {
          // Branch moved concurrently: pull and merge again on next attempt.
          await this.sleep(
            Math.min(2500, 200 * 2 ** attempt) + Math.floor(Math.random() * 150),
          );
          continue;
        }
        if (err instanceof AmbiguousCommitError) {
          const pending = await pendingCommit(scope, err.opId, remotePathShas, changes);
          await this.store.transact((tx) => {
            const rest = tx.original.meta.unverifiedOps.filter(
              (op) => op !== err.opId && op !== proof?.opId,
            );
            tx.updateMeta({
              unverifiedOps: [...rest, err.opId].slice(-20),
              pendingCommit: pending,
            });
          });
          throw new SyncError('retry', '提交结果待核实，下一轮同步自动核对', {
            retryAt: this.now() + 8000,
          });
        }
        throw err;
      }
    }

    throw new SyncError('retry', '远端分支更新频繁，请稍后重试');
  }
}

function emptyLikeBase(): WorkspaceState {
  return emptyWorkspace();
}

function hasUnsyncedLocalEdits(base: WorkspaceState, local: WorkspaceState): boolean {
  return (
    JSON.stringify(serializeComparable(base)) !==
    JSON.stringify(serializeComparable(local))
  );
}

function serializeComparable(s: WorkspaceState) {
  return {
    records: s.records,
    decisions: s.decisions,
    tombstones: s.tombstones,
    aliases: s.aliases,
    integrations: s.integrations,
    interests: s.interests,
    reports: Object.keys(s.reports).sort(),
  };
}
