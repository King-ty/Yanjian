import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { makeReports } from '../../scripts/benchmark-triage.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 8));
async function until(fn) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await tick();
  }
  assert.fail('delivery state did not settle');
}
function storage() {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
export async function setup(t, { send, auto = false } = {}) {
  const local = storage(),
    session = storage(),
    credentials = createCredentialStore({ local, session });
  const fake = createFakeGitHub({
    initialFiles: Object.fromEntries(
      Object.entries(makeReports(6)).map(([p, r]) => [p, JSON.stringify(r)]),
    ),
  });
  const store = createMemoryLocalStore();
  const calls = [];
  const json = (data) => new Response(JSON.stringify(data), { status: 200 });
  const platform = {
    kind: 'node',
    workspace: createMemoryLocalStore(),
    workspaceFor: () => store,
    credentials,
    syncLock: { run: (f) => f() },
    now: Date.now,
    openExternal() {},
    downloadFile() {},
    fetch: async (input, init = {}) => {
      const url = String(input);
      if (!url.startsWith('https://api.zotero.org/')) return fake.fetch(input, init);
      if (url.includes('/collections')) return json([]);
      const request = {
        method: init.method ?? 'GET',
        url,
        body: init.body ? JSON.parse(init.body) : null,
        token: new Headers(init.headers).get('zotero-write-token'),
      };
      calls.push(request);
      if (send) {
        const response = await send(request);
        if (response) return response;
      }
      if (request.method === 'POST')
        return json({
          successful: { 0: { key: 'TEST' + String(calls.length).padStart(4, '0') } },
        });
      return json([]);
    },
  };
  let dispose, app;
  async function start() {
    dispose?.();
    app = createAppFacade({ platform, storage: local, sessionStorage: session });
    dispose = await app.start();
    return app;
  }
  t.after(() => dispose?.());
  await start();
  app.setAutoSyncEnabled(auto);
  await app.connectWithPat({
    ownerRepo: fake.ownerRepo,
    token: 'github_pat_fixture',
    remembered: true,
  });
  await app.saveZoteroCredentials({
    userId: '123',
    apiKey: 'zotero_synthetic_1234',
    remembered: true,
  });
  return {
    app,
    store,
    fake,
    calls,
    start,
    second: async () => {
      const next = createAppFacade({
        platform,
        storage: local,
        sessionStorage: session,
      });
      t.after(await next.start());
      return next;
    },
    rows: app.getState().feed.items,
    posts: () => calls.filter((c) => c.method === 'POST'),
  };
}
test('default sends only the confirmed record version, duplicate receipts are no-ops and later accepts wait for their own receipt', async (t) => {
  const { app, rows, calls, posts, fake, store } = await setup(t);
  assert.equal(app.getState().zoteroMode, 'after-sync');
  await app.actions.accept(rows[0]);
  await tick();
  assert.equal(calls.length, 0);
  fake.hooks.beforeCommitMutation = async () => {
    await app.actions.accept(rows[1]);
    assert.equal(calls.length, 0);
  };
  await app.syncNow();
  await until(() => posts().length === 1);
  assert.equal(posts()[0].body[0].title, rows[0].title);
  assert.ok(fake.readFileAtHead('records/paper/' + rows[0].id + '.md'));
  assert.equal(fake.readFileAtHead('records/paper/' + rows[1].id + '.md'), null);
  await app.syncNow();
  await until(() => posts().length === 2);
  await until(() => !!app.getState().integrations.links?.[rows[1].id]);
  await app.syncNow();
  await app.syncNow();
  await tick();
  assert.deepEqual(
    posts().map((c) => c.body[0].title),
    rows.slice(0, 2).map((r) => r.title),
  );
  assert.equal(Object.keys(store.getSnapshot().meta.zoteroJobs ?? {}).length, 0);
  assert.ok(!JSON.stringify(fake.filesAtHead()).includes(posts()[0].token));
});

test('manual mode on either GitHub setting never backfills, even after restarting, and selective batch pushes once each', async (t) => {
  for (const auto of [false, true]) {
    const { app, rows, start, calls, posts, store } = await setup(t, { auto });
    await app.actions.accept(rows[0]);
    await app.setZoteroMode('manual');
    await app.actions.accept(rows[1]);
    await app.actions.accept(rows[2]);
    await app.syncNow();
    const next = await start();
    await next.syncNow();
    assert.equal(next.getState().zoteroMode, 'manual');
    await next.findZoteroMatch(rows[0]);
    await tick();
    assert.deepEqual(calls, []);
    await next.pushZoteroBatch([rows[0].id, rows[0].id, rows[2].id]);
    assert.deepEqual(
      posts().map((c) => c.body[0].title),
      [rows[0].title, rows[2].title],
    );
    await next.pushZotero(store.getSnapshot().state.records[rows[1].id]);
    await next.setZoteroMode('immediate');
    await next.syncNow();
    await tick();
    assert.equal(posts().length, 3);
    assert.equal(next.getState().autoSyncEnabled, auto);
  }
});
test('immediate delivery needs no GitHub push, a timeout requires an explicit retry using the original token', async (t) => {
  let fail = true;
  const { app, rows, start, posts, store, fake } = await setup(t, {
    send: (req) => {
      if (fail && req.method === 'POST') throw Error('timeout');
    },
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  await until(() => app.getState().externalNotice?.kind === 'err');
  assert.ok(store.getSnapshot().state.records[rows[0].id]);
  assert.equal(fake.readFileAtHead('records/paper/' + rows[0].id + '.md'), null);
  assert.equal(posts().length, 1);
  await app.setZoteroMode('manual');
  await app.syncNow();
  const next = await start();
  await next.syncNow();
  await tick();
  assert.equal(posts().length, 1);
  fail = false;
  await next.pushZotero(store.getSnapshot().state.records[rows[0].id]);
  assert.equal(posts().length, 2);
  assert.equal(posts()[0].token, posts()[1].token);
  assert.ok(next.getState().integrations.links?.[rows[0].id]?.zotero?.key);
});

test('receipt from a superseded edition cannot deliver unsynced body edits', async (t) => {
  const { app, rows, posts, store, fake } = await setup(t);
  await app.actions.accept(rows[0]);
  fake.hooks.beforeCommitMutation = async () => {
    await app.actions.saveRecord({
      ...store.getSnapshot().state.records[rows[0].id],
      body: 'Version 2',
    });
  };
  await app.syncNow();
  await tick();
  assert.equal(posts().length, 0);
  await app.syncNow();
  await until(() => posts().length === 1);
  assert.equal(posts()[0].body[0].abstractNote, 'Version 2');
});

test('a waiting job survives reopen and lookup failures do not create or auto-retry', async (t) => {
  let available = false;
  const { app, rows, start, posts, calls, store } = await setup(t, {
    send: (r) => {
      if (!available && r.method === 'GET')
        return new Response('busy', { status: 503 });
    },
  });
  await app.actions.accept(rows[0]);
  const next = await start();
  assert.equal(calls.length, 0);
  await next.syncNow();
  await until(() => next.getState().externalNotice?.kind === 'err');
  assert.equal(posts().length, 0);
  assert.equal(calls.length, 1);
  await next.syncNow();
  await tick();
  assert.equal(calls.length, 1);
  available = true;
  await next.pushZotero(store.getSnapshot().state.records[rows[0].id]);
  assert.equal(posts().length, 1);
});
test('legacy modes, same-mode selection and invalid mode do not remove work or grant extra authority', async (t) => {
  const { app, store, rows, posts } = await setup(t);
  await app.setZoteroAutoPush(false);
  assert.equal(app.getState().zoteroMode, 'manual');
  await app.setZoteroAutoPush(true);
  assert.equal(app.getState().zoteroMode, 'immediate');
  await app.setZoteroMode('after-sync');
  await app.actions.accept(rows[0]);
  await app.setZoteroMode('after-sync');
  await assert.rejects(app.setZoteroMode('invalid'), /无效/);
  assert.equal(Object.keys(store.getSnapshot().meta.zoteroJobs).length, 1);
  await app.syncNow();
  await until(() => posts().length === 1);
  await until(() => !app.getState().pendingExternal['zotero:' + rows[0].id]);
  const result = await app.pushZoteroBatch(['missing']);
  assert.deepEqual(result, { sent: 0, total: 1 });
  assert.equal(app.getState().externalNotice.kind, 'err');
});
test('only one foreground tab can claim an automatic delivery, including during parallel sync wakeups', async (t) => {
  const { app, store, rows, posts, second } = await setup(t);
  await app.actions.accept(rows[0]);
  await second();
  const snapshot = store.getSnapshot();
  const original = store.transact;
  await original(
    (tx) => {
      tx.setBase({ ...snapshot.base, state: snapshot.state, headOid: '123456' });
      tx.updateMeta({ dirtySince: null, pendingEdits: 0 });
    },
    { remote: true },
  );
  await until(() => posts().length === 1);
  const id = rows[0].id;
  await until(() => app.getState().integrations.links?.[id]);
  await store.transact((tx) => tx.updateMeta({ notBefore: 10 }));
  await tick();
  assert.equal(posts().length, 1);
});

function pauseRequest() {
  let finish, enter;
  const reached = new Promise((resolve) => {
    enter = resolve;
  });
  const wait = new Promise((resolve) => {
    finish = resolve;
  });
  return { enter, reached, wait, finish };
}
test('toggling manual and back cancels an in-progress automatic lookup permanently', async (t) => {
  const q = pauseRequest();
  const { app, rows, posts, store } = await setup(t, {
    send: async (req) => {
      if (req.method === 'GET') {
        q.enter();
        await q.wait;
      }
    },
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  await q.reached;
  await app.setZoteroMode('manual');
  await app.setZoteroMode('immediate');
  q.finish();
  await until(() => !app.getState().pendingExternal['zotero:' + rows[0].id]);
  assert.equal(posts().length, 0);
  assert.deepEqual(store.getSnapshot().meta.zoteroJobs, {});
});
test('undo before the confirming sync removes the job with no external traffic even after reload', async (t) => {
  const { app, rows, store, calls, start } = await setup(t);
  await app.actions.accept(rows[0]);
  await app.actions.undoReview(app.getState().undo.key);
  assert.equal(app.getState().externalNotice.text, '已取消尚未发送的 Zotero 推送');
  assert.deepEqual(store.getSnapshot().meta.zoteroJobs, {});
  await app.syncNow();
  const next = await start();
  await next.syncNow();
  await tick();
  assert.equal(calls.length, 0);
});
test('undo during preflight cancels the write and a late lookup cannot resurrect it', async (t) => {
  const q = pauseRequest();
  const { app, rows, calls, store } = await setup(t, {
    send: async (req) => {
      if (req.method === 'GET') {
        q.enter();
        await q.wait;
      }
    },
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  await q.reached;
  await app.actions.undoReview(app.getState().undo.key);
  q.finish();
  await until(() => !app.getState().pendingExternal['zotero:' + rows[0].id]);
  assert.deepEqual(
    calls.map((r) => r.method),
    ['GET'],
  );
  assert.deepEqual(store.getSnapshot().meta.zoteroJobs, {});
  assert.equal(app.getState().externalNotice.text, '已取消尚未发送的 Zotero 推送');
});
test('an in-flight Zotero write which finishes after undo is retained without recreating the local record or link', async (t) => {
  const q = pauseRequest();
  const external = [];
  const { app, rows, calls, store } = await setup(t, {
    send: async (req) => {
      if (req.method === 'POST') {
        q.enter();
        await q.wait;
        external.push({ ...req.body[0], tags: ['keep'], attachments: ['notes.pdf'] });
      }
    },
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  await q.reached;
  await app.actions.undoReview(app.getState().undo.key);
  assert.match(app.getState().externalNotice.text, /正在核实/);
  q.finish();
  await until(() => !app.getState().pendingExternal['zotero:' + rows[0].id]);
  assert.equal(app.getState().externalNotice.text, '已撤销研笺收录，Zotero 条目已保留');
  assert.deepEqual(
    calls.map((r) => r.method),
    ['GET', 'POST'],
  );
  assert.equal(external.length, 1);
  assert.deepEqual(external[0].tags, ['keep']);
  assert.deepEqual(external[0].attachments, ['notes.pdf']);
  assert.equal(store.getSnapshot().state.records[rows[0].id], undefined);
  assert.equal(app.getState().integrations.links?.[rows[0].id], undefined);
});
test('a lost response after undo is reconciled read-only by exact marker and a title alone is inconclusive', async (t) => {
  for (const exact of [true, false]) {
    const q = pauseRequest();
    let posted = false;
    const { app, rows, calls } = await setup(t, {
      send: async (req) => {
        if (req.method === 'POST') {
          posted = true;
          q.enter();
          await q.wait;
          throw Error('lost receipt');
        }
        if (posted)
          return new Response(
            JSON.stringify([
              {
                key: 'EXISTS01',
                data: {
                  title: rows[0].title,
                  extra: 'Yanjian-ID: ' + rows[0].id + (exact ? '' : 'more'),
                },
              },
            ]),
          );
      },
    });
    await app.setZoteroMode('immediate');
    await app.actions.accept(rows[0]);
    await q.reached;
    await app.actions.undoReview(app.getState().undo.key);
    q.finish();
    await until(() => !app.getState().pendingExternal['zotero:' + rows[0].id]);
    assert.match(app.getState().externalNotice.text, exact ? /条目已保留/ : /无法确认/);
    assert.deepEqual(
      calls.map((r) => r.method),
      ['GET', 'POST', 'GET'],
    );
  }
});
test('undo of a linked or confirmed record is local only and retains user-supplied notes and collections', async (t) => {
  const existing = {
    key: 'LINKED99',
    data: {
      title: 'Original',
      url: 'https://example.com/papers/0',
      collections: ['LIBRARY1'],
      tags: ['annotated'],
      notes: ['keep me'],
    },
  };
  const { app, rows, calls } = await setup(t, {
    send: () => new Response(JSON.stringify([existing])),
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  await until(() => !!app.getState().integrations.links?.[rows[0].id]?.zotero?.key);
  await app.actions.undoReview(app.getState().undo.key);
  await app.syncNow();
  assert.match(app.getState().externalNotice.text, /条目已保留/);
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET'],
  );
  assert.deepEqual(existing.data.notes, ['keep me']);
});

test('re-accept during an undone write keeps its receipt without a duplicate POST', async (t) => {
  const q = pauseRequest();
  const { app, rows, posts, store } = await setup(t, {
    send: async (req) => {
      if (req.method === 'POST') {
        q.enter();
        await q.wait;
      }
    },
  });
  await app.setZoteroMode('immediate');
  const { id } = rows[0];
  await app.actions.accept(rows[0]);
  await q.reached;
  const receipt = store.getSnapshot().meta.zoteroJobs[id].token;
  await app.actions.undoReview(app.getState().undo.key);
  await app.actions.accept(rows[0]);
  q.finish();
  await until(() => !app.getState().pendingExternal['zotero:' + id]);
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].token, receipt.replaceAll('-', ''));
  assert.equal(app.getState().integrations.links?.[id]?.zotero?.key, 'TEST0002');
  assert.ok(store.getSnapshot().state.records[id]);
  assert.deepEqual(store.getSnapshot().meta.zoteroJobs, {});
});

test('a conflict arriving during automatic lookup prevents the write by record entity ID', async (t) => {
  const q = pauseRequest();
  const { app, rows, store, posts } = await setup(t, {
    send: async (req) => {
      if (req.method === 'GET') {
        q.enter();
        await q.wait;
      }
    },
  });
  await app.setZoteroMode('immediate');
  await app.actions.accept(rows[0]);
  const id = rows[0].id;
  await q.reached;
  await store.transact(
    (tx) =>
      tx.setConflicts([
        {
          collection: 'records',
          id: 'records:' + id,
          entityId: id,
          base: null,
          local: tx.state.records[id],
          remote: null,
        },
      ]),
    { remote: true },
  );
  q.finish();
  await until(() => !app.getState().pendingExternal['zotero:' + id]);
  assert.equal(posts().length, 0);
  assert.ok(store.getSnapshot().state.records[id]);
});

test('demo defers newly observed primary deliveries and resumes only eligible jobs', async t=>{
 const {app,rows,posts,store}=await setup(t);
 await app.setZoteroMode('immediate');
 app.setDemoActive(true);
 // Represents a separate view finishing an edit in the primary store.
 await app.actions.accept(rows[0]);
 await tick();
 assert.equal(posts().length,0);
 assert.ok(store.getSnapshot().meta.zoteroJobs[rows[0].id]);
 app.setDemoActive(false);
 await until(()=>app.getState().integrations.links?.[rows[0].id]?.zotero?.key);
 assert.equal(posts().length,1);
 await app.setZoteroMode('manual');
 app.setDemoActive(true);
 await app.actions.accept(rows[1]);
 app.setDemoActive(false);
 await tick();
 assert.equal(posts().length,1);
 assert.equal(app.getState().zoteroMode,'manual');
});
