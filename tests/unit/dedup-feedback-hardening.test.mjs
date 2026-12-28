import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canonicalizeUrl,
  canonicalKeyFor,
  checkCandidatesAgainst,
} from '../../lib/domain/dedup.ts';
import {
  feedbackKeyMap,
  parseFeedback,
  validFeedbackItem,
  FEEDBACK_PATH,
} from '../../lib/domain/feedback.ts';
import {
  emptyWorkspace,
  deriveFeedbackLedger,
  serializeWorkspaceFiles,
  parseWorkspaceFromFiles,
} from '../../lib/domain/workspace.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { candidateId } from '../../lib/domain/reports.ts';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { handleGateway } from '../../gateway/worker.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { sha256Base64Url, randomBase64Url } from '../../lib/utils/encoding.ts';

function rec(id, kind, url, extra = {}) {
  return {
    id,
    kind,
    title: 'Title ' + id,
    topic: 'AI',
    url,
    starred: false,
    updatedAt: '2026-12-25T00:00:00.000Z',
    links: [],
    body: 'Body ' + id,
    ...extra,
  };
}

test('arxiv /html/ URLs canonicalize with abs/pdf and legacy HTML feedback keys still suppress matching candidates', async () => {
  assert.equal(
    canonicalizeUrl('https://arxiv.org/html/2612.39087v1'),
    'https://arxiv.org/abs/2612.39087',
  );
  assert.equal(
    canonicalizeUrl('https://export.arxiv.org/html/2612.39087'),
    'https://arxiv.org/abs/2612.39087',
  );
  assert.equal(
    canonicalizeUrl('https://www.arxiv.org/html/math/0601001v2/'),
    'https://arxiv.org/abs/math/0601001',
  );
  assert.equal(
    canonicalizeUrl('https://arxiv.org/html/2612.39087v2.pdf'),
    'https://arxiv.org/abs/2612.39087',
  );

  // Legacy feedback.json row written before /html/ canonicalization: stored key is the old HTML URL.
  const legacyKey = 'url:https://arxiv.org/html/2612.39087v1';
  const canonicalKey = canonicalKeyFor({ url: 'https://arxiv.org/abs/2612.39087' }).key;
  assert.equal(legacyKey === canonicalKey, false);
  const fbItem = {
    id: 'AUTO-2026-12-24-daily-1',
    url: 'https://arxiv.org/html/2612.39087v1',
    title: 'Legacy HTML Paper',
    topic: 'AI',
    category: '论文',
    task: 'daily',
    key: legacyKey,
    reason: '太旧',
    at: '2026-12-24T00:00:00.000Z',
  };
  assert.equal(validFeedbackItem(fbItem), true);
  const ledger = { version: 1, items: [fbItem] };
  assert.equal(parseFeedback(JSON.stringify(ledger)).items.length, 1);

  const fmap = feedbackKeyMap(ledger);
  assert.equal(fmap.get(legacyKey), fbItem);
  assert.equal(fmap.get(canonicalKey), fbItem);

  // Two feedback rows sharing the same URL keep the first mapping for the recomputed canonical key.
  const fbDup = { ...fbItem, id: 'AUTO-2026-12-24-daily-2', key: 'url:https://arxiv.org/pdf/2612.39087.pdf', reason: '重复' };
  const fmap2 = feedbackKeyMap({ version: 1, items: [fbItem, fbDup] });
  assert.equal(fmap2.get(canonicalKey), fbItem);
  assert.equal(fmap2.get(fbDup.key), fbDup);

  // /check dedup helper also bridges legacy stored feedback keys to canonical URLs.
  const chk = checkCandidatesAgainst(
    [{ url: 'https://arxiv.org/abs/2612.39087', title: 'Fresh abs link' }],
    { feedbackItems: [fbItem] },
  );
  assert.equal(chk[0].status, 'dismissed');
  assert.equal(chk[0].reason, '太旧');
  assert.equal(chk[0].existingId, fbItem.id);

  // Projection-level dedup: /abs/ and /html/ candidates share dedupKey and converge once one is accepted.
  const rA = {
    date: '2026-12-25',
    task: 'agent-a',
    items: [
      { title: 'Paper HTML variant', category: '论文', url: 'https://arxiv.org/html/2612.39087v1', topic: 'AI', body: 'from agent a' },
    ],
  };
  const rB = {
    date: '2026-12-25',
    task: 'agent-b',
    items: [
      { title: 'Paper abs variant', category: '论文', url: 'https://arxiv.org/abs/2612.39087', topic: 'AI', body: 'from agent b' },
    ],
  };
  const ws = emptyWorkspace();
  ws.reports['inbox/2026-12-25-agent-a.json'] = rA;
  ws.reports['inbox/2026-12-25-agent-b.json'] = rB;
  const store = createMemoryLocalStore({ state: ws });
  const actions = createActions({ store, now: () => new Date('2026-12-26T01:00:00.000Z') });

  const before = await projectFeed(store.getSnapshot().state);
  assert.equal(before.items.length, 1, 'two pending non-about duplicates fold into one triage card');
  assert.equal(before.items[0].dedupKey, canonicalKey);
  assert.equal(before.items[0].folded?.length, 2);
  const [mainCardId, siblingId] = [before.items[0].id, before.items[0].folded[1].id];

  const firstId = await actions.accept(before.items[0]);
  assert.equal(firstId, mainCardId);
  const afterFirst = await projectFeed(store.getSnapshot().state);
  assert.equal(afterFirst.items.length, 1, 'accepted duplicates stay on one card');
  assert.equal(afterFirst.items[0].folded.length, 2);
  assert.ok(afterFirst.items.every((it) => it.status === 'accepted' && it.recordId === firstId));

  // Direct duplicate accept of the folded sibling candidate ID still reuses the existing formal record.
  const secondId = await actions.accept({
    id: siblingId,
    category: '论文',
    title: 'Paper abs variant',
    topic: 'AI',
    url: 'https://arxiv.org/abs/2612.39087',
    body: 'from agent b',
  });
  assert.equal(secondId, firstId);
  assert.equal(Object.keys(store.getSnapshot().state.records).length, 1);
});

test('cross-review candidates with about stay pending and their dismissal never suppresses the shared URL', async () => {
  const paperUrl = 'https://example.com/paper-one';
  const noteUrl = 'https://example.com/external-take';
  const sharedTopicUrl = 'https://example.com/shared-topic';

  const ws = emptyWorkspace();
  ws.records.PAPER1 = rec('PAPER1', 'paper', paperUrl, { title: 'Paper One' });
  ws.records.Q1 = rec('Q1', 'question', 'https://example.com/q-one', { title: 'Question One' });

  const r = {
    date: '2026-12-25',
    task: 'agent-radar',
    items: [
      { title: 'Cross review on same paper URL', category: '研究', url: paperUrl, topic: 'AI', body: 'Critique body', about: 'PAPER1' },
      { title: 'Annotation about question with external URL', category: '研究', url: noteUrl, topic: 'AI', body: 'External discussion', about: 'Q1' },
      { title: 'Cross review with shared topic URL', category: '研究', url: sharedTopicUrl, topic: 'AI', body: 'Opinion on topic', about: 'Q1' },
      { title: 'Normal recommendation for paper URL', category: '论文', url: paperUrl, topic: 'AI', body: 'Regular recommendation' },
    ],
  };
  ws.reports['inbox/2026-12-25-agent-radar.json'] = r;
  const store = createMemoryLocalStore({ state: ws });
  const actions = createActions({ store, now: () => new Date('2026-12-26T02:00:00.000Z') });

  const p0 = await projectFeed(store.getSnapshot().state);
  const [crossSameUrl, crossExt, crossShared, normalPaper] = p0.items.filter((x) =>
    r.items.some((ri) => ri.title === x.title),
  );
  assert.equal(p0.items.find((x) => x.title === 'Cross review on same paper URL').status, 'pending', 'about item not swallowed by recordKeys');
  assert.equal(p0.items.find((x) => x.title === 'Normal recommendation for paper URL').status, 'accepted', 'non-about URL dedup unchanged');
  assert.equal(crossSameUrl.status, 'pending');
  assert.equal(crossExt.status, 'pending');
  assert.equal(crossShared.status, 'pending');
  assert.equal(normalPaper.status, 'accepted');
  assert.equal(normalPaper.recordId, 'PAPER1');

  // Pre-dismiss crossExt URL via a normal candidate to populate URL-level negative feedback.
  await actions.dismiss('C_NORMAL_DISMISS_SRC', '太浅');
  const normalDismissStore = createMemoryLocalStore({
    state: (() => {
      const w = emptyWorkspace();
      w.reports['inbox/2026-12-25-daily.json'] = {
        date: '2026-12-25',
        task: 'daily',
        items: [
          { title: 'Normal same URL', category: '博客', url: noteUrl, topic: 'AI', body: 'normal blog' },
          ...r.items,
        ],
      };
      w.records.PAPER1 = ws.records.PAPER1;
      w.records.Q1 = ws.records.Q1;
      return w;
    })(),
  });
  const normalActs = createActions({ store: normalDismissStore, now: () => new Date('2026-12-26T02:05:00.000Z') });
  const normalItem = (await projectFeed(normalDismissStore.getSnapshot().state)).items.find((x) => x.title === 'Normal same URL');
  await normalActs.dismiss(normalItem.id, '太浅');
  // Also inject an existing feedbackByKey matching noteUrl into a pure projection check for crossExt.
  const wsFb = structuredClone(normalDismissStore.getSnapshot().state);
  wsFb.reports['inbox/2026-12-25-agent-radar.json'] = r;
  const projFb = await projectFeed(wsFb);
  assert.equal(projFb.items.find((x) => x.title === 'Annotation about question with external URL').status, 'pending', 'about item ignores URL-level feedbackByKey from another candidate');
  assert.equal(projFb.items.find((x) => x.title === 'Normal same URL').status, 'dismissed');

  // Dismiss the cross-review on sharedTopicUrl -> its feedback ledger entry has key '' and never suppresses other candidates for that URL.
  await actions.dismiss(crossShared.id, '不相关');
  const stAfterDismiss = store.getSnapshot().state;
  const ledger = await deriveFeedbackLedger(stAfterDismiss);
  const aboutFbRow = ledger.items.find((f) => f.id === crossShared.id);
  assert.ok(aboutFbRow, 'about dismissal still recorded in feedback ledger by candidate id');
  assert.equal(aboutFbRow.key, '');
  assert.equal(validFeedbackItem(aboutFbRow), true);

  const feedAfter = await projectFeed(stAfterDismiss);
  assert.equal(feedAfter.items.find((x) => x.id === crossShared.id).status, 'dismissed');
  assert.equal(feedAfter.items.find((x) => x.id === crossShared.id).reason, '不相关');

  // Round-trip through serialized files (cross-device sync) keeps the about dismissal decision.
  const files = await serializeWorkspaceFiles(stAfterDismiss);
  const parsedBack = parseWorkspaceFromFiles(files).state;
  assert.equal(parsedBack.decisions[crossShared.id]?.status, 'dismissed');
  assert.equal(parsedBack.decisions[crossShared.id]?.reason, '不相关');

  // A fresh normal candidate sharing that exact URL is NOT dismissed by the about feedback.
  const chkFresh = checkCandidatesAgainst(
    [{ url: sharedTopicUrl, title: 'Fresh normal take on same URL' }],
    { feedbackItems: ledger.items },
  );
  assert.equal(chkFresh[0].status, 'new');

  // Explicitly accepting a cross-review creates its own record (links to question when about is a question; no link when about is paper).
  const qLinkedId = await actions.accept(crossExt);
  assert.equal(qLinkedId, crossExt.id);
  assert.deepEqual(store.getSnapshot().state.records[qLinkedId].links, ['Q1']);
  assert.equal((await projectFeed(store.getSnapshot().state)).items.find((x) => x.id === crossExt.id).status, 'accepted');

  const paperLinkedId = await actions.accept(crossSameUrl);
  assert.equal(paperLinkedId, crossSameUrl.id);
  assert.deepEqual(store.getSnapshot().state.records[paperLinkedId].links, [], 'about pointing to paper does not crash question-only link validation');
  assert.equal(store.getSnapshot().state.records.PAPER1.title, 'Paper One', 'original formal record not overwritten');
  assert.equal((await projectFeed(store.getSnapshot().state)).items.find((x) => x.id === crossSameUrl.id).status, 'accepted');
});

test('usecases.accept dedups strong URL/DOI keys by default but honors explicit different kind override and cleans prior dismissal', async () => {
  const store = createMemoryLocalStore();
  await store.transact((tx) => {
    tx.putRecord(rec('R_EXIST', 'paper', 'https://arxiv.org/abs/2612.39087', { title: 'Original Paper Title' }));
  });
  const actions = createActions({ store, now: () => new Date('2026-12-26T03:00:00.000Z') });

  await actions.dismiss('C_DUP', '以前误点忽略');
  const reused = await actions.accept({
    id: 'C_DUP',
    category: '论文',
    title: 'Duplicate paper title',
    topic: 'AI',
    url: 'https://arxiv.org/pdf/2612.39087v2.pdf',
    body: 'new body',
  });
  assert.equal(reused, 'R_EXIST');
  assert.equal(store.getSnapshot().state.records.R_EXIST.title, 'Original Paper Title', 'existing record content not clobbered');
  assert.equal(store.getSnapshot().state.records.C_DUP, undefined, 'no second formal record created');
  assert.equal(store.getSnapshot().state.decisions.C_DUP, undefined, 'prior dismissal decision cleared on accept');

  // Explicit same kind override also reuses existing record.
  const sameKind = await actions.accept(
    { id: 'C_SAMEKIND', category: '论文', title: 'Same kind', topic: 'AI', url: 'https://arxiv.org/abs/2612.39087', body: 'b' },
    { kind: 'paper' },
  );
  assert.equal(sameKind, 'R_EXIST');
  assert.equal(store.getSnapshot().state.records.C_SAMEKIND, undefined);

  // Explicit different kind override creates a separate typed record (e.g. note about the same source).
  const noteId = await actions.accept(
    { id: 'C_NOTE', category: '论文', title: 'My reading note', topic: 'AI', url: 'https://arxiv.org/abs/2612.39087', body: 'note body' },
    { kind: 'note', title: 'My reading note', links: [] },
  );
  assert.equal(noteId, 'C_NOTE');
  assert.equal(store.getSnapshot().state.records.C_NOTE.kind, 'note');

  // Non-strong (empty URL) records are never deduped by title alone.
  const n1 = await actions.accept({ id: 'N1', category: '想法', title: 'Same title', topic: 'AI', url: '', body: 'a' });
  const n2 = await actions.accept({ id: 'N2', category: '想法', title: 'Same title', topic: 'AI', url: '', body: 'b' });
  assert.equal(n1, 'N1');
  assert.equal(n2, 'N2');
});

function memKV() {
  const m = new Map();
  return {
    m,
    async get(k, type) {
      const v = m.get(k);
      return v === undefined ? null : type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) {
      m.set(k, String(v));
    },
    async delete(k) {
      m.delete(k);
    },
    async list({ prefix = '' } = {}) {
      return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    },
  };
}

async function gatewayHarness(initialFiles) {
  const kv = memKV();
  const token = randomBase64Url(32);
  await kv.put('agt:' + (await sha256Base64Url(token)), JSON.stringify({ agent: 'radar', createdAt: Date.now(), expiresAt: 0 }));
  const fake = createFakeGitHub({ initialFiles, ownerRepo: 'owner/research-desk', privateRepo: true });
  const env = {
    AGT_KV: kv,
    GITHUB_VAULT_TOKEN: 'vault-pat',
    OWNER_ID: '56447783',
    DATA_REPO: 'owner/research-desk',
    DATA_BRANCH: 'main',
    ALLOWED_ORIGINS: 'https://king-ty.github.io',
  };
  const check = (items) =>
    handleGateway(
      new Request('https://gw.example/api/agent/v1/check', {
        method: 'POST',
        headers: {
          origin: 'https://king-ty.github.io',
          authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items }),
      }),
      env,
      (u, i) => fake.fetch(u, i),
    );
  return { fake, check };
}

test('gateway /check scans recent multi-day inbox window regardless of UTC date with bounded subrequest budget', async () => {
  const q = rec('Q1', 'question', 'https://example.com/q1');
  const acceptedPaper = rec('P_ACC', 'paper', 'https://arxiv.org/abs/2612.11111');
  const desk = { version: 1, entries: [q, acceptedPaper], dismissed: [] };
  const files = {
    'records/question/Q1.md': formatRecord(q),
    'records/paper/P_ACC.md': formatRecord(acceptedPaper),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Interests\n',
  };

  // Legacy feedback row whose stored key is pre-fix HTML URL, while URL field allows recomputing canonical key.
  const legacyFb = {
    id: 'AUTO-2026-11-01-daily-1',
    url: 'https://arxiv.org/html/2611.00001v2',
    title: 'Dismissed long ago',
    topic: 'AI',
    category: '论文',
    task: 'daily',
    key: 'url:https://arxiv.org/html/2611.00001v2',
    reason: '太旧',
    at: '2026-11-01T00:00:00.000Z',
  };
  files[FEEDBACK_PATH] = JSON.stringify({ version: 1, items: [legacyFb] }) + '\n';

  // 30 Nov report files (8 items each) -> old backlog.
  for (let d = 1; d <= 30; d++) {
    const date = '2026-11-' + String(d).padStart(2, '0');
    files[`inbox/${date}-agent-back.json`] = JSON.stringify({
      date,
      task: 'agent-back',
      items: Array.from({ length: 8 }, (_, i) => ({
        title: `Backlog ${date}-${i}`,
        category: '论文',
        url: `https://example.com/backlog-${d}-${i}`,
        topic: 'AI',
        body: 'backlog',
      })),
    });
  }

  // Dec 14 (13th newest report after adding Dec 15..26) -> just outside window.
  files['inbox/2026-12-14-agent-r1.json'] = JSON.stringify({
    date: '2026-12-14',
    task: 'agent-r1',
    items: [
      { title: 'Day14 Outside Window', category: '论文', url: 'https://example.com/day14-outside', topic: 'AI', body: 'outside' },
    ],
  });

  // 12 Dec reports Dec 15..Dec 26 (8 items each = 96 items > old limit 50 cap).
  for (let d = 15; d <= 26; d++) {
    const date = '2026-12-' + String(d).padStart(2, '0');
    const items = Array.from({ length: 8 }, (_, i) => ({
      title: `Recent ${date}-${i}`,
      category: '论文',
      url: `https://example.com/recent-${d}-${i}`,
      topic: 'AI',
      body: 'recent',
    }));
    if (d === 26) {
      items[0] = {
        title: 'Cross review in recent inbox',
        category: '研究',
        url: 'https://example.com/recent-26-cross',
        topic: 'AI',
        body: 'cross',
        about: 'P_ACC',
      };
    }
    files[`inbox/${date}-agent-r1.json`] = JSON.stringify({ date, task: 'agent-r1', items });
  }

  const { fake, check } = await gatewayHarness(files);
  fake.requestLog.length = 0;

  const res = await check([
    { url: 'https://example.com/recent-15-7', title: 'Last item of oldest in-window report' },
    { url: 'https://example.com/recent-25-3', title: 'Yesterday cross-day item' },
    { url: 'https://example.com/recent-26-cross', title: 'Cross review URL' },
    { url: 'https://example.com/day14-outside', title: 'Just outside 12-report window' },
    { url: 'https://example.com/backlog-1-0', title: 'Way outside window backlog' },
    { url: 'https://arxiv.org/abs/2611.00001', title: 'Canonical abs matching legacy HTML feedback' },
    { url: 'https://arxiv.org/pdf/2612.11111.pdf', title: 'Already accepted formal paper' },
  ]);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.results.length, 7);

  assert.equal(j.results[0].status, 'inbox', 'oldest in-window report item (>50 items away) still found');
  assert.equal(j.results[0].itemStatus, 'pending');
  assert.equal(j.results[1].status, 'inbox', 'yesterday inbox candidate found cross-day');
  assert.equal(j.results[2].status, 'inbox', 'recent about cross-review candidate found in inbox');
  assert.equal(j.results[3].status, 'new', '13th newest report (just outside 12-file bound) not scanned');
  assert.equal(j.results[4].status, 'new', 'old backlog report not scanned');
  assert.equal(j.results[5].status, 'dismissed', 'legacy HTML feedback key matches /abs/ query in /check');
  assert.equal(j.results[5].reason, '太旧');
  assert.equal(j.results[6].status, 'accepted');
  assert.equal(j.results[6].existingId, 'P_ACC');

  assert.ok(
    fake.requestLog.length > 0 && fake.requestLog.length < 45,
    `expected bounded GitHub calls well below 50, got ${fake.requestLog.length}`,
  );
});

test('gateway /check tolerates missing small files, missing report bodies, bad JSON/schema and broken aliases without throwing', async () => {
  const okReport = {
    date: '2026-12-26',
    task: 'daily',
    items: [{ title: 'Healthy Candidate', category: '论文', url: 'https://example.com/healthy', topic: 'AI', body: 'ok' }],
  };
  const aliasReport = {
    date: '2026-12-26',
    task: 'agent-a3',
    items: [{ title: 'Broken alias target', category: '论文', url: 'https://example.com/alias-item', topic: 'AI', body: 'x' }],
  };
  const aliasRawId = await candidateId(aliasReport, aliasReport.items[0]);
  const missingBodyReportPath = 'inbox/2026-12-26-agent-a4.json';

  // Intentionally omit data/state.json (readTextAt returns null -> typeof t === 'string' false branch).
  const initialFiles = {
    'data/desk.json': JSON.stringify({ version: 1, entries: [] }),
    'data/aliases.json': JSON.stringify({ [aliasRawId]: 'BROKEN_ALIAS_ID' }),
    [FEEDBACK_PATH]: '{"version":1,"items":[]}\n',
    'inbox/2026-12-26-daily.json': JSON.stringify(okReport),
    'inbox/2026-12-26-agent-a1.json': '{broken json',
    'inbox/2026-12-26-agent-a2.json': JSON.stringify({ date: '2026-12-25', task: 'agent-a2', items: [] }),
    'inbox/2026-12-26-agent-a3.json': JSON.stringify(aliasReport),
    [missingBodyReportPath]: JSON.stringify({
      date: '2026-12-26',
      task: 'agent-a4',
      items: [{ title: 'Will 404 on contents read', category: '论文', url: 'https://example.com/missing-body', topic: 'AI', body: 'x' }],
    }),
  };

  const { fake, check } = await gatewayHarness(initialFiles);
  fake.hooks.onRequest = async ({ url }) => {
    if (url.includes('/contents/' + missingBodyReportPath + '?')) {
      return new Response('Not Found', { status: 404 });
    }
    return undefined;
  };

  const res = await check([
    { url: 'https://example.com/healthy', title: 'Healthy Candidate' },
    { url: 'https://example.com/alias-item', title: 'Broken alias target' },
  ]);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.results[0].status, 'inbox');
  assert.equal(j.results[0].existingId.startsWith('AUTO-2026-12-26-daily-'), true);
  // Broken alias report skipped entirely -> its URL is not falsely reported as in inbox.
  assert.equal(j.results[1].status, 'new');
});

test('foldRecommendations folds all ordinary strong-key duplicates without mutating inputs, and group dismiss/restore converges cleanly', async () => {
  const { foldRecommendations } = await import('../../lib/domain/projection.ts');
  const mk = (id, over = {}) => ({
    id,
    status: 'pending',
    recordId: id,
    reason: '',
    dedupKey: 'url:https://example.com/p',
    source: 'alpha',
    date: '2026-12-25',
    task: 'agent-alpha',
    category: '论文',
    topic: 'AI',
    title: 'T ' + id,
    url: 'https://example.com/p',
    body: 'B ' + id,
    ...over,
  });

  const items = [
    mk('C1'),
    mk('C2', { source: '', task: 'agent-beta' }), // source '' falls back to task in summary
    mk('C3', { status: 'dismissed', dedupKey: 'url:https://example.com/p' }), // a legacy decision wins over pending siblings
    mk('C4', { about: 'Q1', dedupKey: 'url:https://example.com/p' }), // about never folds nor joins group
    mk('C5', { dedupKey: 'title:weak title', url: '', title: 'weak title' }),
    mk('C6', { dedupKey: 'title:weak title', url: '', title: 'weak title' }), // weak title keys never fold
    mk('C7', { dedupKey: 'doi:10.1000/xyz' }),
    mk('C8', { dedupKey: 'doi:10.1000/xyz' }), // doi: strong key folds
    mk('C9', { dedupKey: 'url:https://example.com/solo' }), // singleton stays without folded prop
  ];
  const out = foldRecommendations(items);
  assert.equal('folded' in items[0], false, 'input items never mutated');

  const c1 = out.find((x) => x.id === 'C1');
  assert.equal(c1.folded.length, 3);
  assert.equal(c1.status, 'dismissed');
  assert.equal(c1.folded[1].id, 'C2');
  assert.equal(c1.folded[1].source, 'agent-beta');
  assert.ok(c1.folded.some((x) => x.id === 'C3'), 'dismissed sibling joins the group');
  assert.ok(out.some((x) => x.id === 'C4'), 'about item remains its own card');
  assert.equal(c1.folded.some((f) => f.id === 'C4'), false);
  assert.ok(out.some((x) => x.id === 'C5') && out.some((x) => x.id === 'C6'), 'weak title keys not folded');
  assert.equal(out.find((x) => x.id === 'C7').folded.length, 2);
  assert.equal('folded' in out.find((x) => x.id === 'C9'), false, 'singleton has no folded property');

  // End-to-end: two cross-day candidates same work + one about cross-review on that URL.
  const ws = emptyWorkspace();
  ws.reports['inbox/2026-12-24-agent-a.json'] = {
    date: '2026-12-24',
    task: 'agent-a',
    source: 'a',
    items: [{ title: 'Day24 pick', category: '论文', url: 'https://arxiv.org/abs/2612.22222', topic: 'AI', body: 'A reason' }],
  };
  ws.reports['inbox/2026-12-25-agent-b.json'] = {
    date: '2026-12-25',
    task: 'agent-b',
    source: 'b',
    items: [
      { title: 'Day25 pick html', category: '论文', url: 'https://arxiv.org/html/2612.22222v1', topic: 'AI', body: 'B reason' },
      { title: 'Cross review of same paper', category: '研究', url: 'https://arxiv.org/pdf/2612.22222.pdf', topic: 'AI', body: 'CR body', about: 'Q1' },
    ],
  };
  const store = createMemoryLocalStore({ state: ws });
  const actions = createActions({ store, now: () => new Date('2026-12-26T04:00:00.000Z') });

  const f0 = await projectFeed(store.getSnapshot().state);
  assert.equal(f0.counts.pending, 2, 'folded group + about card = 2 pending cards (3 raw candidates)');
  assert.equal(f0.items.length, 2);
  const groupCard = f0.items.find((x) => x.folded);
  assert.equal(groupCard.folded.length, 2);
  assert.equal(groupCard.folded.map((f) => f.source).sort().join(','), 'a,b');

  // Dismiss folded main card -> sibling auto-dismisses via feedback key, about cross-review stays pending.
  await actions.dismiss(groupCard.id, '重复');
  const f1 = await projectFeed(store.getSnapshot().state);
  assert.equal(f1.counts.pending, 1, 'whole folded group dismissed together');
  assert.equal(f1.items.filter((x) => x.status === 'dismissed').length, 1);
  assert.equal(f1.items.find((x) => x.status === 'dismissed').folded.length, 2);
  assert.equal(f1.items.find((x) => x.about).status, 'pending', 'about cross-review untouched by group dismiss');

  // Restore main -> both return to pending and re-fold into one group.
  await actions.restore(groupCard.id);
  const f2 = await projectFeed(store.getSnapshot().state);
  assert.equal(f2.counts.pending, 2);
  assert.ok(f2.items.find((x) => x.folded && x.folded.length === 2));
});
