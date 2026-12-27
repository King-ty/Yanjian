import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAgentSetupPrompt } from '../../lib/agent-prompt.ts';
import { createNavigatorLock, LockBusyError } from '../../lib/platform/locks.ts';
import { createWorkspaceEvents } from '../../lib/platform/events.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createSyncCoordinator } from '../../lib/app/sync-coordinator.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { mergeWorkspaces } from '../../lib/sync/merge.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { indexText, viewOf, stateText } from '../../lib/domain/records.ts';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    raw: m,
  };
}

test('buildAgentSetupPrompt builds ready-to-paste prompt with clean slug and base URL', () => {
  const p1 = buildAgentSetupPrompt({ gatewayUrl: 'https://gw.example.com///', token: 'tok-secret', agentSlug: 'agent-kimi' });
  assert.ok(p1.includes('Base URL: https://gw.example.com\n'));
  assert.ok(p1.includes('「agent-kimi」'));
  assert.ok(p1.includes('"task": "agent-kimi"'), 'agent- prefix not duplicated');
  assert.ok(p1.includes('Bearer tok-secret'));
  assert.ok(p1.includes('/api/agent/v1/inbox?status=all'), 'read whiteboard first instruction present');
  assert.ok(p1.includes('防提示词注入'));
  assert.ok(p1.includes('key 为 ""') && p1.includes('绝不代表该 URL 或主题被封杀'), 'explains about dismissal key:"" semantics');
  for (const tag of ['不感兴趣', '无新意', '已看过', '手写自由文字']) assert.ok(p1.includes(tag), 'reason guidance includes ' + tag);
  assert.ok(!p1.includes('优先找原论文'), 'legacy 太浅 primary-paper instruction removed');
  assert.ok(p1.includes('starred=true') && p1.includes('/api/agent/v1/records?q='), 'positive starred signal guidance present');

  const p2 = buildAgentSetupPrompt({ gatewayUrl: 'https://gw.example', token: 't', agentSlug: 'radar' });
  assert.ok(p2.includes('"task": "agent-radar"'));
});

test('navigator lock memory fallback serializes same name, parallelizes different names, recovers after error', async () => {
  const lock = createNavigatorLock('test-fallback-' + crypto.randomUUID(), null);
  const events = [];
  const p1 = lock.run(async () => {
    events.push('a-start');
    await new Promise((r) => setTimeout(r, 20));
    events.push('a-end');
    throw new Error('a failed');
  });
  const p2 = lock.run(async () => {
    events.push('b-start');
    return 'b-ok';
  });
  await assert.rejects(p1, /a failed/);
  assert.equal(await p2, 'b-ok');
  assert.deepEqual(events, ['a-start', 'a-end', 'b-start'], 'second runs only after first finishes even after rejection');

  // Different lock names do not block each other.
  const l2 = createNavigatorLock('other-name-' + crypto.randomUUID(), null);
  const seq = [];
  const r1 = lock.run(async () => { seq.push('l1-in'); await new Promise((r) => setTimeout(r, 15)); seq.push('l1-out'); });
  const r2 = l2.run(async () => { seq.push('l2-in'); });
  await Promise.all([r1, r2]);
  assert.ok(seq.indexOf('l2-in') < seq.indexOf('l1-out'), 'different lock names run concurrently');

  // LockManagerLike provided: busy null -> LockBusyError, non-null lock -> runs work.
  const mgr = { request: async (name, opts, cb) => cb(opts.ifAvailable ? null : null) };
  await assert.rejects(createNavigatorLock('m', mgr).run(async () => 1), (e) => e instanceof LockBusyError);
  const okMgr = { request: async (name, opts, cb) => cb({ name }) };
  assert.equal(await createNavigatorLock('m', okMgr).run(async () => 42), 42);
});

test('workspace events cross-tab filter, local poke, postMessage error safety and close cleanup', () => {
  const channels = [];
  class FakeChannel {
    constructor(name) { this.name = name; this.handlers = new Set(); this.closed = false; this.posted = []; this.throwOnPost = false; channels.push(this); }
    postMessage(m) { if (this.throwOnPost) throw new Error('channel closed'); this.posted.push(m); }
    close() { this.closed = true; }
    addEventListener(type, fn) { if (type === 'message') this.handlers.add(fn); }
    removeEventListener(type, fn) { this.handlers.delete(fn); }
    emit(data) { for (const fn of this.handlers) fn({ data }); }
  }
  const target = new EventTarget();
  let n = 0;
  const ev = createWorkspaceEvents('ch-test', { Channel: FakeChannel, windowId: 'win-' + (++n), customTarget: target });
  const ev2 = createWorkspaceEvents('ch-test', { Channel: FakeChannel, windowId: 'win-' + (++n), customTarget: target });
  void ev2;
  const ch = channels[0];
  assert.ok(ch);

  let count = 0;
  const unsub = ev.subscribe(() => count++);
  // Message from self windowId ignored.
  ev.announce();
  const selfSource = ch.posted[0].source;
  ch.emit({ source: selfSource });
  assert.equal(count, 0, 'self message ignored');
  ch.emit({ source: 'other-window' });
  assert.equal(count, 1, 'other window message notifies');

  // Local custom event notifies.
  target.dispatchEvent(new Event('yanjian-local-poke'));
  assert.equal(count, 2);

  // postMessage throwing is swallowed.
  ch.throwOnPost = true;
  assert.doesNotThrow(() => ev.announce());
  ch.throwOnPost = false;

  // close removes listener from channel & target.
  ev.close();
  assert.equal(ch.closed, true);
  ch.emit({ source: 'other-window' });
  target.dispatchEvent(new Event('yanjian-local-poke'));
  assert.equal(count, 2, 'no notifications after close');
  unsub();

  // Channel: null and throwing Channel constructor both handled without throwing.
  const evNoCh = createWorkspaceEvents('ch-null', { Channel: null, customTarget: null, windowId: 'w-null' });
  assert.doesNotThrow(() => { evNoCh.announce(); evNoCh.close(); });
  const evBadCh = createWorkspaceEvents('ch-bad', {
    Channel: class { constructor() { throw new Error('no channel'); } },
    customTarget: null,
    windowId: 'w-bad',
  });
  assert.doesNotThrow(() => { evBadCh.announce(); evBadCh.close(); });
});

test('credentials sessionOnly expiresAt branches (session token with expiry, memory fallback with expiry)', () => {
  const local = memStorage();
  const session = memStorage();
  const creds = createCredentialStore({ local, session, randomUUID: () => 'g-fixed-' + Math.random() });
  // Save unremembered with expiresAt -> local meta has sessionOnly + expiresAt; session has token.
  creds.save('github', { token: 'sess-tok', remembered: false, expiresAt: 555 });
  assert.equal(creds.read('github').expiresAt, 555);
  assert.equal(creds.read('github').token, 'sess-tok');

  // Remove session -> memory fallback has token + expiresAt (same instance memory map).
  session.removeItem('yanjian.cred.v1.github');
  const fromMem = creds.read('github');
  assert.equal(fromMem.token, 'sess-tok');
  assert.equal(fromMem.expiresAt, 555);
  assert.equal(fromMem.remembered, false);

  // Fresh store sharing same local/session: sessionOnly marker with session present, then session removed & empty memory -> empty token with generation.
  const sharedSession = memStorage();
  creds.save('zotero', { token: 'z-sess', remembered: false });
  // Manually craft local marker with sessionOnly + generation matching nothing in fresh memory:
  const marker = JSON.parse(local.raw.get('yanjian.cred.v1.github'));
  marker.expiresAt = 777;
  local.raw.set('yanjian.cred.v1.custom', JSON.stringify(marker));
  const fresh = createCredentialStore({ local, session: sharedSession });
  // Point PREFIX key for github to marker generation, clear memory by using fresh instance:
  local.raw.set('yanjian.cred.v1.github', JSON.stringify(marker));
  assert.equal(fresh.read('github').token, '');
  assert.equal(fresh.read('github').generation, marker.generation);
});

test('mergeWorkspaces decision tag merges, deletion conflicts, aliases/integrations conflicts and tombstone edge cases', () => {
  const base = emptyWorkspace();
  const mkD = (reason, at = '2026-12-20T00:00:00.000Z') => ({ status: 'dismissed', reason, at, deviceId: 'd' });

  // Decisions:
  // D1: both added same cid with different reasons (b undefined) -> splitTags union; D2: b exists lb.ok true; D3: b exists lb.ok false -> splitTags; D4: local deleted & remote unchanged -> removed ok; D5: local deleted & remote changed -> conflict; D6: remote deleted & local unchanged -> removed ok; D7: remote deleted & local changed -> conflict (value l).
  const local = emptyWorkspace(), remote = emptyWorkspace();
  local.decisions.D1 = mkD('太浅、重复');
  remote.decisions.D1 = mkD('已看过, 太浅');
  base.decisions.D2 = mkD('A');
  local.decisions.D2 = mkD('B', '2026-12-24T00:00:00.000Z');
  remote.decisions.D2 = mkD('A');
  base.decisions.D3 = mkD('起点');
  local.decisions.D3 = mkD('长'.repeat(30) + '，标签一');
  remote.decisions.D3 = mkD('标签二');
  base.decisions.D4 = mkD('gone-locally');
  remote.decisions.D4 = mkD('gone-locally');
  base.decisions.D5 = mkD('base-r');
  local.decisions.D5 = undefined;
  delete local.decisions.D5;
  remote.decisions.D5 = mkD('remote-changed');
  base.decisions.D6 = mkD('del-r-base');
  local.decisions.D6 = mkD('del-r-base');
  delete remote.decisions.D6;
  base.decisions.D7 = mkD('del-r-base2');
  local.decisions.D7 = mkD('local-changed');
  delete remote.decisions.D7;

  // Aliases: non-conflicting new alias + conflict on same key.
  local.aliases = { NEW_A: 'id1', CONFLICT_A: 'local-v' };
  remote.aliases = { CONFLICT_A: 'remote-v' };

  // Integrations: links conflict + obsidian/zotero merge.
  base.integrations = { version: 1, zotero: { userId: '123', collectionKey: '' }, links: { R1: { zotero: { key: 'K1111111' } } } };
  local.integrations = { version: 1, zotero: { userId: '123', collectionKey: 'COLL0001' }, links: { R1: { zotero: { key: 'K2222222' } } } };
  remote.integrations = { version: 1, zotero: { userId: '123', collectionKey: 'COLL0002' }, links: { R1: { zotero: { key: 'K3333333' } } } };

  const out = mergeWorkspaces(base, local, remote);
  assert.equal(out.state.decisions.D1.reason.split('、').length, 3, 'union of tags from splitTags');
  assert.equal(out.state.decisions.D2.reason, 'B', 'lb.ok true branch uses merged value');
  assert.ok(out.state.decisions.D3.reason.length <= 40, 'splitTags slice(0,40) cap applied');
  assert.equal(out.state.decisions.D4, undefined);
  assert.ok(out.conflicts.some((c) => c.id === 'decisions:D5'));
  assert.equal(out.state.decisions.D6, undefined);
  assert.ok(out.conflicts.some((c) => c.id === 'decisions:D7'));
  assert.equal(out.state.aliases.NEW_A, 'id1');
  assert.ok(out.conflicts.some((c) => c.id === 'aliases:CONFLICT_A'));
  assert.ok(out.conflicts.some((c) => c.collection === 'integrations' && c.entityId === 'R1'));

  // Records merge edge cases:
  // (a) Concurrent addition same id same title/kind non-overlapping field merge; different title -> conflict.
  const b2 = emptyWorkspace(), l2 = emptyWorkspace(), r2 = emptyWorkspace();
  const recBase = { id: 'R_NEW', kind: 'note', title: 'Same', topic: 't', url: 'https://example.com/r', starred: false, updatedAt: '2026-12-20T00:00:00.000Z', links: [], body: 'body' };
  // Concurrent additions with identical fields except updatedAt merge cleanly (f.ok true).
  l2.records.R_NEW = { ...recBase, updatedAt: '2026-12-21T00:00:00.000Z' };
  r2.records.R_NEW = { ...recBase, updatedAt: '2026-12-22T00:00:00.000Z' };
  const sameAdd = mergeWorkspaces(b2, l2, r2);
  assert.equal(sameAdd.state.records.R_NEW.updatedAt, '2026-12-22T00:00:00.000Z');
  assert.equal(sameAdd.conflicts.length, 0);

  // Concurrent additions with same title/kind but divergent body -> mergeRecordFields ok=false branch.
  l2.records.R_NEW = { ...recBase, body: 'local body' };
  r2.records.R_NEW = { ...recBase, body: 'remote-body' };
  const diffBody = mergeWorkspaces(b2, l2, r2);
  assert.equal(diffBody.state.records.R_NEW.body, 'local body');
  assert.ok(diffBody.conflicts.some((c) => c.entityId === 'R_NEW'));

  r2.records.R_NEW = { ...r2.records.R_NEW, title: 'Different title' };
  const diffAdd = mergeWorkspaces(b2, l2, r2);
  assert.ok(diffAdd.conflicts.some((c) => c.entityId === 'R_NEW'));

  // (b) Remote deleted newer than base with local edited -> records conflict with remote null, out.records keeps local & removes tombstone.
  const b3 = emptyWorkspace(), l3 = emptyWorkspace(), r3 = emptyWorkspace();
  b3.records.R3 = { ...recBase, id: 'R3' };
  l3.records.R3 = { ...recBase, id: 'R3', body: 'local modified body', updatedAt: '2026-12-23T00:00:00.000Z' };
  r3.tombstones.R3 = { id: 'R3', kind: 'note', deletedAt: '2026-12-24T00:00:00.000Z', deviceId: 'remote-dev' };
  const delVsEdit = mergeWorkspaces(b3, l3, r3);
  const rDelConflict = delVsEdit.conflicts.find((c) => c.entityId === 'R3');
  assert.ok(rDelConflict && rDelConflict.collection === 'records' && rDelConflict.remote === null);
  assert.ok(delVsEdit.state.records.R3);
  assert.equal(delVsEdit.state.tombstones.R3, undefined);

  // (c) Remote deleted newer with local unchanged from base -> record deleted cleanly without conflict.
  const lClean = emptyWorkspace(); lClean.records.R3 = { ...b3.records.R3 };
  const cleanDel = mergeWorkspaces(b3, lClean, r3);
  assert.equal(cleanDel.state.records.R3, undefined);
  assert.ok(!cleanDel.conflicts.some((c) => c.entityId === 'R3'));
});

test('sync-coordinator lifecycle callbacks, initial sync, autoSync toggle, error capture and stop cleanup', async () => {
  const fake = createFakeGitHub({
    ownerRepo: 'o/coord-test',
    repoId: 42,
    initialFiles: {
      'data/desk.json': indexText(viewOf({ version: 1, entries: [], dismissed: [] })),
      'data/state.json': stateText({ version: 1, entries: [], dismissed: [] }),
    },
  });
  const store = createMemoryLocalStore();
  const lock = { run: (fn) => fn() };
  let foregroundFn = null, hiddenFn = null;
  let fgCleaned = 0, hiddenCleaned = 0;
  const lifecycle = {
    onForeground: (fn) => { foregroundFn = fn; return () => { fgCleaned++; }; },
    onHidden: (fn) => { hiddenFn = fn; return () => { hiddenCleaned++; }; },
  };
  let canAuto = false;
  let failSync = false;
  const transport = createGitHubTransport({
    ownerRepo: 'o/coord-test',
    token: 'tok',
    fetchImpl: async (url, init) => {
      if (failSync) throw new TypeError('network down');
      return fake.fetch(url, init);
    },
  });

  const coord = createSyncCoordinator({
    store,
    getTransport: () => (failSync ? null : transport),
    lock,
    getBranch: () => 'main',
    getExpectedRepoId: () => 42,
    canAutoSync: () => canAuto,
    now: () => Date.now(),
    lifecycle,
    onChange: () => {},
  });

  // Initial sync disabled -> resolves without running.
  await coord.start(false);
  assert.equal(coord.getSnapshot().syncing, false);
  assert.equal(typeof foregroundFn, 'function');
  assert.equal(typeof hiddenFn, 'function');

  // Foreground when canAutoSync false -> no request; set canAutoSync true -> requests auto sync.
  canAuto = true;
  foregroundFn();
  // Hidden when dirtySince null -> no flush; then set dirtySince non-null via transact -> triggers flushNow.
  hiddenFn();
  await store.transact((tx) => tx.updateMeta({ dirtySince: Date.now() }));
  hiddenFn();
  // Give queued microtasks/timers a moment.
  await new Promise((r) => setTimeout(r, 30));

  // Manual syncNow succeeds and sets lastSyncedAt + message.
  await coord.syncNow();
  assert.equal(coord.getSnapshot().lastError, null);
  assert.ok(coord.getSnapshot().lastSyncedAt);

  // Failure path: queue converts errors into blocked/retry phase and never rejects manual syncNow.
  failSync = true;
  await assert.doesNotReject(coord.syncNow());
  assert.equal(coord.getSnapshot().progress, null);
  assert.ok(['blocked', 'retry'].includes(coord.getSnapshot().phase));

  // resetConnectionState clears error/message/progress.
  coord.resetConnectionState();
  assert.equal(coord.getSnapshot().lastError, null);
  assert.equal(coord.getSnapshot().message, '');

  // setAutoSyncEnabled pause/resume.
  coord.setAutoSyncEnabled(false);
  coord.setAutoSyncEnabled(true);
  failSync = false;
  coord.notifyLocalEdit();
  await new Promise((r) => setTimeout(r, 20));

  // stop idempotent and runs lifecycle cleanups once.
  coord.stop();
  coord.stop();
  assert.equal(fgCleaned, 1);
  assert.equal(hiddenCleaned, 1);
});
