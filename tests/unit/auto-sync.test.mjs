import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoSyncQueue } from '../../lib/sync/auto-sync.ts';

function fakeClock() {
  let t = 1000;
  let seq = 1;
  const timers = new Map();
  return {
    now: () => t,
    setTimeout: (fn, ms) => {
      const id = seq++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    advance(ms) {
      const target = t + ms;
      while (true) {
        let bestId = null;
        let best = null;
        for (const [id, item] of timers) {
          if (item.at <= target && (!best || item.at < best.at)) {
            best = item;
            bestId = id;
          }
        }
        if (!best) break;
        timers.delete(bestId);
        t = best.at;
        best.fn();
      }
      t = target;
    },
    pendingCount: () => timers.size,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('debounce coalesces bursts with automatic=true and never self-triggers; maxDelay caps delay', async () => {
  const clock = fakeClock();
  const runs = [];
  const q = new AutoSyncQueue(
    async (automatic) => { runs.push({ automatic, at: clock.now() }); return true; },
    () => true,
    () => {},
    clock,
    { debounceMs: 1000, maxDelayMs: 10000 },
  );

  q.request();
  clock.advance(300);
  q.request();
  clock.advance(300);
  q.request();
  assert.equal(runs.length, 0);
  clock.advance(1000); // t=2600 fires last debounce (1600+1000)
  await tick();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].automatic, true);
  clock.advance(50000);
  await tick();
  assert.equal(runs.length, 1, 'no self-trigger loop');
  assert.equal(clock.pendingCount(), 0);

  // Continuous requests capped at maxDelayMs = 10s.
  q.request(); // t ~ 51200
  for (let i = 0; i < 9; i++) {
    clock.advance(800);
    q.request();
  }
  assert.equal(runs.length, 1, 'debounce keeps deferring');
  clock.advance(3000); // exceeds firstPending + 10s
  await tick();
  assert.equal(runs.length, 2);
  assert.equal(runs[1].automatic, true);
  q.dispose();
});

test('clicks arriving MID-RUN are not swallowed by completion snapshot', async () => {
  let releaseFirst;
  const runs = [];
  const q = new AutoSyncQueue(
    async (automatic) => {
      runs.push(automatic);
      if (runs.length === 1) await new Promise((r) => { releaseFirst = r; });
      return true;
    },
    () => true,
    () => {},
    undefined,
    { debounceMs: 10, maxDelayMs: 100 },
  );

  q.request();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(runs.length, 1, 'first run started');
  // Click arrives while first run is still in-flight.
  q.request();
  releaseFirst();
  await tick();
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(runs.length >= 2, 'click during in-flight run must trigger a follow-up run');
  q.dispose();
});

test('manual flushNow runs immediately even when autoSync disallowed or caught up, with automatic=false, serialized', async () => {
  const flags = [];
  let active = 0;
  let maxConcurrent = 0;
  let allow = false;
  const q = new AutoSyncQueue(
    async (automatic) => {
      flags.push(automatic);
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return true;
    },
    () => allow,
    () => {},
  );

  // Nothing queued -> flushNow still runs.
  const ok = await q.flushNow();
  assert.equal(ok, true);
  assert.deepEqual(flags, [false], 'manual flush passes automatic=false');

  // Concurrent flushNow while a run is active never overlaps.
  q.request();
  allow = true;
  const p1 = q.flushNow();
  const p2 = q.flushNow();
  await Promise.all([p1, p2]);
  assert.equal(maxConcurrent, 1, 'runs strictly serialized');
  assert.ok(flags.every((f) => f === false), 'manual flushes all automatic=false');
  q.dispose();
});

test('a manual retryable failure stays idle after Retry-After until the user tries again', async () => {
  const clock = fakeClock();
  const flags = [];
  const states = [];
  const q = new AutoSyncQueue(async (automatic) => {
    flags.push(automatic);
    if (flags.length === 1) {
      throw Object.assign(new Error('GitHub API 限流，请稍后重试'), {
        kind: 'retry', status: 429, retryAt: clock.now() + 1000,
      });
    }
    return true;
  }, () => false, (state) => states.push(state), clock);
  q.request();
  assert.equal(await q.flushNow(), false);
  assert.equal(states.find((s) => s.phase === 'retry')?.at, 2000);
  clock.advance(60000);
  await tick();
  assert.deepEqual(flags, [false]);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(await q.flushNow(), true);
  assert.deepEqual(flags, [false, false]);
  q.dispose();
});

test('blocked on 401 stops automatic work until reset, manual flush can retry recovery', async () => {
  const clock = fakeClock();
  const phases = [];
  let calls = 0;
  let fail = true;
  const q = new AutoSyncQueue(
    async () => {
      calls++;
      if (fail) {
        const e = new Error('bad token');
        e.status = 401;
        e.kind = 'unauthorized';
        throw e;
      }
      return true;
    },
    () => true,
    (s) => phases.push(s.phase),
    clock,
  );

  q.request();
  clock.advance(2000);
  await tick();
  assert.equal(calls, 1);
  assert.equal(phases.at(-1), 'blocked');

  q.request();
  clock.advance(5000);
  await tick();
  assert.equal(calls, 1, 'automatic work stays blocked');

  fail = false;
  // Manual flush explicitly retries even from blocked state.
  await q.flushNow();
  assert.equal(calls, 2);
  q.dispose();
});

test('independent lifecycle signals during a transfer collapse into one debounced check',async()=>{
  const clock=fakeClock();
  const gate=Promise.withResolvers();
  const flags=[],states=[];
  let allow=true;
  const q=new AutoSyncQueue(async auto=>{
    flags.push(auto);if(flags.length===1)await gate.promise;return true;
  },()=>allow,s=>states.push(s.phase),clock);
  q.request();
  clock.advance(999);await tick();assert.equal(flags.length,0);
  clock.advance(1);await tick();assert.deepEqual(flags,[true]);
  q.request();q.request();q.request();
  assert.equal(states.at(-1),'running');
  assert.equal(clock.pendingCount(),0);
  gate.resolve();await tick();
  assert.deepEqual(flags,[true]);
  clock.advance(1000);await tick();
  assert.deepEqual(flags,[true,true]);
  assert.equal(clock.pendingCount(),0);
  assert.equal(states.at(-1),'idle');
  allow=false;
  q.request();q.request();
  clock.advance(50000);await tick();assert.equal(flags.length,2);
  await q.flushNow();assert.deepEqual(flags,[true,true,false]);
  q.dispose();
});

test('turning off auto sync mid-flight keeps the follow-up manual, and failures back off',async()=>{
  const clock=fakeClock(), gate=Promise.withResolvers();
  let calls=0, allowed=true;
  const states=[];
  const q=new AutoSyncQueue(async()=>{
    calls++;
    if(calls===1)await gate.promise;
    if(calls===3)throw Object.assign(new Error('offline'),{kind:'retry',retryAt:clock.now()+4000});
    return true;
  },()=>allowed,s=>states.push(s.phase),clock);
  q.request();clock.advance(1000);await tick();
  allowed=false;q.pause();q.request();gate.resolve();await tick();
  assert.equal(calls,1);
  assert.equal(states.at(-1),'idle');
  await q.flushNow();
  allowed=true;q.request();clock.advance(1000);await tick();
  assert.equal(calls,3);
  clock.advance(3999);await tick();assert.equal(calls,3);
  clock.advance(1);await tick();assert.equal(calls,3);
  q.request();clock.advance(1000);await tick();assert.equal(calls,4);
  q.dispose();
});

test('a reset during a transfer does not starve a new generation',async()=>{
  const gate=Promise.withResolvers(), clock=fakeClock();
  let runs=0;
  const q=new AutoSyncQueue(async()=>{if(++runs===1)await gate.promise;return true;},()=>true,()=>{},clock);
  q.request();clock.advance(1000);await tick();
  q.reset();q.request();clock.advance(1000);gate.resolve();await tick();
  assert.equal(runs,2);
  q.dispose();
});

test('GitHub limits gate all sync entry points through the advertised time and never trigger a run on expiry', async () => {
  for (const status of [403,429]) for(const minutes of [1,5,10,60]) {
    const clock=fakeClock(), times=[], states=[];
    const wait=minutes*60000;
    const q=new AutoSyncQueue(async()=>{
      times.push(clock.now());
      if(times.length===1)throw {kind:'retry',status,retryAt:clock.now()+wait};
      return true;
    },()=>true,state=>states.push(state),clock);
    q.request();
    clock.advance(1000);await tick();
    assert.equal(states.find(s=>s.phase==='retry')?.at,2000+wait);
    q.request(); q.resume();
    clock.advance(wait-1);
    assert.equal(await q.flushNow(),false);
    clock.advance(1);await tick();
    assert.deepEqual(times,[2000]);
    assert.equal(clock.pendingCount(),0);
    assert.equal(await q.flushNow(),true);
    assert.deepEqual(times,[2000,2000+wait]);
    q.dispose();
  }
});

test('a lifecycle trigger waiting behind a manual transfer cannot outlive the auto-sync switch',async()=>{
  const gate=Promise.withResolvers(),runs=[];
  let enabled=true;
  const queue=new AutoSyncQueue(async auto=>{runs.push(auto); await gate.promise; return true},()=>enabled,()=>{});
  const manual=queue.flushNow();
  await tick();
  const exit=queue.flushNow(true);
  enabled=false;gate.resolve();
  assert.equal(await manual,true);
  assert.equal(await exit,false);
  assert.deepEqual(runs,[false]);
  queue.dispose();
});
