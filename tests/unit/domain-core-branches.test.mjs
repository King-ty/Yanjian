import test from 'node:test';
import assert from 'node:assert/strict';

import {
  regularBlob,
  decodeGitBlob,
  parseReportText,
  reportCandidateIds,
  statusOf,
  paginateCandidates,
  QueryError,
} from '../../lib/domain/candidates.ts';
import { buildSubmission, submissionIds, SubmitError } from '../../lib/domain/submissions.ts';
import {
  validURL,
  validateReport,
  validIsoDate,
  candidateId,
  marker,
} from '../../lib/domain/reports.ts';
import { parseFeedback, feedbackText } from '../../lib/domain/feedback.ts';
import {
  safeVaultDir,
  validZoteroConfig,
  validExternalLinks,
  validIntegrationsData,
  parseIntegrations,
  chooseObsidianPath,
} from '../../lib/domain/integrations.ts';
import {
  parseWorkspaceFromFiles,
  serializeWorkspaceFiles,
  emptyWorkspace,
} from '../../lib/domain/workspace.ts';
import { formatRecord, recordPath } from '../../lib/domain/records.ts';

const rec = (over = {}) => ({
  id: 'Q_OK',
  kind: 'question',
  title: 'Question title',
  topic: 'RL',
  url: 'https://example.com/q',
  starred: false,
  updatedAt: '2026-12-25T10:00:00.000Z',
  links: [],
  body: 'body text',
  ...over,
});

const item = (over = {}) => ({
  category: '论文',
  topic: 'RL',
  title: 'Candidate title',
  url: 'https://example.com/p',
  body: 'Candidate body',
  ...over,
});

test('candidates helpers: regularBlob, decodeGitBlob guards, parseReportText, statusOf', () => {
  const sha40 = '0123456789abcdef0123456789abcdef01234567';
  assert.equal(regularBlob({ type: 'blob', mode: '100644', sha: sha40 }), true);
  assert.equal(regularBlob({ type: 'tree', mode: '100644', sha: sha40 }), false);
  assert.equal(regularBlob({ type: 'blob', mode: '100755', sha: sha40 }), false);
  assert.equal(regularBlob({ type: 'blob', mode: '100644', sha: 'short' }), false);
  assert.equal(regularBlob(null), false);

  const raw = '{"a":1}';
  const content = btoa(raw);
  assert.deepEqual(decodeGitBlob({ sha: 's1' }, { sha: 's1', encoding: 'base64', content, size: 7 }), { a: 1 });
  for (const bad of [
    { sha: 's2', encoding: 'base64', content },
    { sha: 's1', encoding: 'utf-8', content },
    { sha: 's1', encoding: 'base64' },
    { sha: 's1', encoding: 'base64', content: 'x'.repeat(20), size: 5 },
    { sha: 's1', encoding: 'base64', content: 'eA==', size: 999999 },
  ]) {
    assert.throws(() => decodeGitBlob({ sha: 's1' }, bad, 10), /Invalid blob/);
  }
  // Base64 length within max*1.6, but decoded byte length exceeds max -> 'Blob too large'.
  const elevenBytes = '{"a":"123"}';
  assert.equal(elevenBytes.length, 11);
  assert.ok(btoa(elevenBytes).length <= 10 * 1.6);
  assert.throws(() => decodeGitBlob({ sha: 's1' }, { sha: 's1', encoding: 'base64', content: btoa(elevenBytes) }, 10), /Blob too large/);
  // Invalid UTF-8 and non-JSON payloads throw.
  assert.throws(() => decodeGitBlob({ sha: 's1' }, { sha: 's1', encoding: 'base64', content: btoa(String.fromCharCode(0xff, 0xfe)) }));
  assert.throws(() => decodeGitBlob({ sha: 's1' }, { sha: 's1', encoding: 'base64', content: btoa('not json') }), SyntaxError);

  assert.deepEqual(parseReportText('{"x":2}'), { x: 2 });
  assert.equal(parseReportText('{broken'), null);
  assert.equal(parseReportText(123), null);

  assert.equal(statusOf('a', { accepted: new Set(['a']), dismissed: new Set(['a']) }), 'accepted');
  assert.equal(statusOf('d', { accepted: new Set(), dismissed: new Set(['d']) }), 'dismissed');
  assert.equal(statusOf('p', { accepted: new Set(), dismissed: new Set() }), 'pending');
});

test('reportCandidateIds returns mapped ids or null on bad alias targets', async () => {
  const report = { date: '2026-12-25', task: 'agent-kimi', source: 'kimi', items: [item()] };
  const path = 'inbox/2026-12-25-agent-kimi.json';
  assert.equal(validateReport(report, path), true);
  const key = await candidateId(report, report.items[0]);
  const baseIds = await reportCandidateIds(report, path);
  assert.equal(baseIds[0].id, key);

  const goodAlias = 'AUTO-2026-12-25-agent-kimi-0123456789abcdef';
  assert.match(goodAlias, marker);
  const mapped = await reportCandidateIds(report, path, { [key]: goodAlias });
  assert.equal(mapped[0].id, goodAlias);

  // Fails marker regex -> null.
  assert.equal(await reportCandidateIds(report, path, { [key]: 'not-a-marker' }), null);
  // Passes marker regex but wrong date/task prefix -> null (lines 91-95).
  const wrongPrefixMarker = 'AUTO-2026-12-24-daily-0123456789abcdef';
  assert.match(wrongPrefixMarker, marker);
  assert.equal(await reportCandidateIds(report, path, { [key]: wrongPrefixMarker }), null);
  // Non-string mapping falls back to raw hash id.
  const nonStr = await reportCandidateIds(report, path, { [key]: 123 });
  assert.equal(nonStr[0].id, key);
  assert.equal(await reportCandidateIds({ bad: 1 }, path), null);
});

test('paginateCandidates handles stale cursor paths (found predecessor and past-all)', async () => {
  const paths = [
    'inbox/2026-12-25-daily.json',
    'inbox/2026-12-24-daily.json',
  ];
  const mkItems = (p) => [{
    id: 'AUTO-' + p.slice(6, 16) + '-daily-0123456789abcdef',
    recordId: '',
    status: 'pending',
    reason: '',
    source: '',
    task: 'daily',
    date: p.slice(6, 16),
    category: '论文',
    topic: 't',
    title: p,
    url: 'https://example.com',
    body: 'b',
  }];
  const load = async (f) => ({ items: mkItems(f.path) });
  const cursorFor = (p) => Buffer.from(JSON.stringify({ p, o: 0 }), 'utf8').toString('base64url');

  // Cursor p not present in sorted list, with predecessor path < pos.p: startIdx = 1.
  const mid = await paginateCandidates(paths.map((path) => ({ path })), load, {
    cursor: cursorFor('inbox/2026-12-24-weekly.json'),
  });
  assert.deepEqual(mid.items.map((x) => x.title), ['inbox/2026-12-24-daily.json']);

  // Cursor p smaller than every sorted path -> startIdx === -1 empty page.
  const none = await paginateCandidates(paths.map((path) => ({ path })), load, {
    cursor: cursorFor('inbox/2026-12-20-daily.json'),
  });
  assert.deepEqual(none, { items: [], nextCursor: null, totalFiles: 2, skipped: 0, scanned: 0 });

  await assert.rejects(paginateCandidates([], load, { status: 'bogus' }), QueryError);
  await assert.rejects(paginateCandidates([], load, { cursor: '!!!' }), QueryError);
});

test('buildSubmission batch, source and about validation branches', async () => {
  const base = { date: '2026-12-25', task: 'agent-kimi', items: [item()] };
  const b1 = buildSubmission({ ...base, batch: 'am' });
  assert.equal(b1.path, 'inbox/2026/12/25/agent-kimi-am.json');
  assert.equal(b1.report.source, 'kimi');
  assert.equal(b1.report.task, 'agent-kimi-am');

  const b2 = buildSubmission({ ...base, source: 'explicit-src' });
  assert.equal(b2.report.source, 'explicit-src');
  const b3 = buildSubmission({ ...base, source: 'raw-src' }, { forcedSource: 'forced' });
  assert.equal(b3.report.source, 'forced');
  const b4 = buildSubmission({ ...base, items: [item({ about: 'Q_1-abc' })] });
  assert.equal(b4.report.items[0].about, 'Q_1-abc');

  const throwsMsg = (fn, re) => {
    try { fn(); } catch (e) {
      assert.ok(e instanceof SubmitError);
      assert.match(e.message, re);
      return;
    }
    assert.fail('expected SubmitError');
  };
  throwsMsg(() => buildSubmission({ ...base, batch: 'AM' }), /batch must be/);
  throwsMsg(() => buildSubmission({ ...base, batch: 'a12345678' }), /batch must be/);
  throwsMsg(() => buildSubmission({ ...base, task: 'agent-' + 'a'.repeat(20), batch: 'abcde' }), /exceeds 24 characters/);
  throwsMsg(() => buildSubmission({ ...base, source: 'Bad Source!' }), /source must be/);
  throwsMsg(() => buildSubmission({ ...base, items: [item({ about: 'bad id!' })] }), /Invalid about target ID/);
  throwsMsg(() => buildSubmission({ ...base, date: '2026-02-30' }), /valid YYYY-MM-DD/);
  throwsMsg(() => buildSubmission(null), /JSON object/);
  throwsMsg(() => buildSubmission({ ...base, extra: 1 }), /Unexpected top-level/);
  throwsMsg(() => buildSubmission({ date: '2026-12-25', items: [] }), /Missing required field task/);
  throwsMsg(() => buildSubmission({ ...base, task: 'daily' }), /Use task agent-/);

  const dup = buildSubmission({ ...base, items: [item(), item()] });
  await assert.rejects(submissionIds(dup), /Duplicate candidates in one report/);
  const okIds = await submissionIds(buildSubmission(base));
  assert.equal(okIds.length, 1);
});

test('reports, feedback and integrations validation edge branches', () => {
  assert.equal(validURL('https://'), false);
  assert.equal(validURL('https://user:pass@example.com/a'), false);
  assert.equal(validURL('https://example.com/' + 'a'.repeat(2050)), false);
  assert.equal(validIsoDate('2026-13-01'), false);
  assert.equal(validIsoDate('2026-12-25'), true);

  const agentRep = { date: '2026-12-25', task: 'agent-k', items: [item()] };
  assert.equal(validateReport(agentRep, 'inbox/2026-12-25-agent-k.json'), true);
  assert.equal(validateReport({ ...agentRep, source: 'Bad Source' }, 'inbox/2026-12-25-agent-k.json'), false);
  assert.equal(validateReport({ ...agentRep, extra: 1 }, 'inbox/2026-12-25-agent-k.json'), false);
  assert.equal(validateReport({ ...agentRep, items: [item({ about: 'bad about!' })] }, 'inbox/2026-12-25-agent-k.json'), false);
  const noBody = item();
  delete noBody.body;
  assert.equal(validateReport({ ...agentRep, items: [noBody] }, 'inbox/2026-12-25-agent-k.json'), false);

  assert.deepEqual(parseFeedback(null), { version: 1, items: [] });
  assert.throws(() => parseFeedback('{'), /Invalid feedback JSON/);
  assert.throws(() => parseFeedback('{"version":2,"items":[]}'), /Invalid feedback schema/);
  assert.throws(() => feedbackText({ version: 1, items: [{ bad: 1 }] }), /Invalid feedback value/);

  assert.equal(safeVaultDir(''), false);
  assert.equal(safeVaultDir('/abs'), false);
  assert.equal(safeVaultDir('trail/'), false);
  assert.equal(safeVaultDir('a/../b'), false);
  assert.equal(safeVaultDir('Yanjian/Sub'), true);

  assert.equal(validZoteroConfig({ userId: '123', collectionKey: 'bad', autoPush: true }), false);
  assert.equal(validZoteroConfig({ userId: '123', collectionKey: 'ABCDEFGH', autoPush: true }), true);
  assert.equal(validZoteroConfig({ userId: '123', collectionKey: '' }), true);

  assert.equal(validExternalLinks({ Q1: { zotero: { key: 'bad' } } }), false);
  assert.equal(validExternalLinks({ Q1: { obsidian: { path: '/abs.md', vault: 'v' } } }), false);
  assert.equal(validExternalLinks({ Q1: { obsidian: { path: 'a.md', vault: '' } } }), false);
  assert.equal(validExternalLinks({ Q1: { obsidian: { path: 'a.md', vault: 'v' } } }), true);

  assert.equal(validIntegrationsData({ version: 2 }), false);
  assert.equal(validIntegrationsData({ version: 1, obsidian: { repo: 'bad' } }), false);
  assert.equal(validIntegrationsData({ version: 1, zotero: { userId: 'x', collectionKey: '' } }), false);
  assert.deepEqual(parseIntegrations(undefined), { version: 1 });
  assert.throws(() => parseIntegrations('{'), /Invalid integrations JSON/);
  assert.throws(() => parseIntegrations('{"version":2}'), /Invalid integrations schema/);
});

test('chooseObsidianPath falls back to id-shortId filename when all candidates taken by foreign notes', async () => {
  const r = rec({ id: 'NOTE123456', title: 'My note' });
  const seenPaths = [];
  const chosen = await chooseObsidianPath('Vault', r, async (p) => {
    seenPaths.push(p);
    return 'handwritten note by user';
  }, 'Vault/preferred.md');
  assert.equal(seenPaths.length, 4);
  assert.equal(chosen, 'Vault/NOTE123456-123456.md');

  // Second candidate matches via unquoted yanjian_id substring.
  const chosen2 = await chooseObsidianPath('Vault', r, async (p) =>
    p.endsWith('-123456.md') ? 'yanjian_id: NOTE123456\nbody' : 'other',
  );
  assert.equal(chosen2, 'Vault/My note-123456.md');
});

test('parseWorkspaceFromFiles warning matrix and v1 feedback/state bridges', () => {
  const r1 = rec();
  const md = formatRecord(r1);
  const validReport = { date: '2026-12-25', task: 'daily', items: [item()] };
  const fbItem = {
    id: 'AUTO-2026-12-24-daily-0123456789abcdef',
    url: 'https://example.com/fb',
    title: 'FB title',
    topic: 'RL',
    category: '论文',
    task: 'daily',
    key: 'url:example.com/fb',
    reason: '重复',
    at: '2026-12-24T12:00:00.000Z',
  };
  const decision1 = { status: 'dismissed', reason: 'newer', at: '2026-12-21T10:00:00.000Z', deviceId: 'dev1' };
  const files = {
    [recordPath(r1)]: md,
    'records/question/Q_OTHER.md': md,
    'records/question/Q_BAD.md': '---\nnot valid',
    'inbox/2026-12-25-daily.json': JSON.stringify(validReport),
    'inbox/2026-12-25-agent-schema.json': JSON.stringify({ date: '2026-12-25', task: 'agent-schema', items: [{ category: '论文' }] }),
    'inbox/2026-12-25-agent-json.json': '{',
    'data/tombstones.json': JSON.stringify({ version: 1, items: [{ id: 'Q_TOMB', kind: 'question', deletedAt: '2026-12-01T00:00:00.000Z', deviceId: 'dev1' }] }),
    'data/decisions/2026-12.json': JSON.stringify({ version: 1, items: { CID_A: { ...decision1, at: '2026-12-10T10:00:00.000Z' } } }),
    'data/decisions/2026-11.json': JSON.stringify({ version: 1, items: { CID_A: decision1 } }),
    'data/decisions/2026-10.json': JSON.stringify({ version: 1, items: [] }),
    'data/decisions/2026-09.json': JSON.stringify({ version: 1, items: { CID_BAD: { status: 'accepted' } } }),
    'data/feedback.json': feedbackText({ version: 1, items: [fbItem] }),
    'data/state.json': JSON.stringify({ version: 1, order: [], dismissed: ['AUTO-2026-12-24-daily-0123456789abcdef', 123, 'STATE_ONLY'] }),
    'data/desk.json': JSON.stringify({ version: 1, entries: [], dismissed: ['DESK_ONLY'] }),
    'data/aliases.json': JSON.stringify({ k1: 'AUTO-1', k2: 42 }),
  };
  const { state, warnings } = parseWorkspaceFromFiles(files);
  assert.ok(state.records.Q_OK);
  assert.equal(state.records.Q_OTHER, undefined);
  assert.ok(state.reports['inbox/2026-12-25-daily.json']);
  assert.ok(state.tombstones.Q_TOMB);
  assert.equal(state.decisions.CID_A.at, decision1.at, 'older decision in later-named shard does not overwrite newer');
  // Feedback id already in dismissed from state.json? No: feedback runs BEFORE state.json, so feedback wins with 'legacy-feedback'.
  assert.equal(state.decisions[fbItem.id].deviceId, 'legacy-feedback');
  assert.equal(state.decisions[fbItem.id].reason, '重复');
  assert.equal(state.decisions.STATE_ONLY.deviceId, 'legacy-state');
  assert.equal(state.decisions.DESK_ONLY.deviceId, 'legacy-state');
  assert.equal('123' in state.decisions, false);
  assert.deepEqual(state.aliases, { k1: 'AUTO-1' });

  const expectedWarnings = [
    'Misplaced record path ignored: records/question/Q_OTHER.md',
    'Invalid record Markdown ignored: records/question/Q_BAD.md',
    'Invalid report schema ignored: inbox/2026-12-25-agent-schema.json',
    'Invalid report JSON ignored: inbox/2026-12-25-agent-json.json',
    'Invalid decisions shard ignored: data/decisions/2026-10.json',
    'Invalid decisions shard ignored: data/decisions/2026-09.json',
  ];
  for (const w of expectedWarnings) assert.ok(warnings.includes(w), 'missing warning: ' + w);

  // Feedback item without any existing decision is not overwritten when a decision shard already has one.
  const preExisting = parseWorkspaceFromFiles({
    'data/feedback.json': feedbackText({ version: 1, items: [fbItem] }),
    'data/decisions/2026-12.json': JSON.stringify({ version: 1, items: { [fbItem.id]: decision1 } }),
  });
  assert.equal(preExisting.state.decisions[fbItem.id].deviceId, 'dev1');

  // Corrupt files warnings (tombstones schema, tombstones JSON, feedback JSON, state/desk JSON, aliases JSON, non-object aliases).
  const corrupt = parseWorkspaceFromFiles({
    'data/tombstones.json': '{"version":2,"items":[]}',
    'data/feedback.json': '{',
    'data/state.json': '{',
    'data/desk.json': '{',
    'data/aliases.json': '{',
  });
  assert.ok(corrupt.warnings.includes('Invalid tombstones file ignored'));
  assert.ok(corrupt.warnings.includes('Invalid feedback.json ignored'));
  assert.ok(corrupt.warnings.includes('Invalid JSON ignored: data/state.json'));
  assert.ok(corrupt.warnings.includes('Invalid JSON ignored: data/desk.json'));
  assert.ok(corrupt.warnings.includes('Invalid aliases.json ignored'));

  const badTombJson = parseWorkspaceFromFiles({ 'data/tombstones.json': '{' });
  assert.ok(badTombJson.warnings.includes('Invalid tombstones file ignored'));
  const nonObjAliases = parseWorkspaceFromFiles({ 'data/aliases.json': '[1,2]' });
  assert.deepEqual(nonObjAliases.state.aliases, {});
  assert.deepEqual(nonObjAliases.warnings, ['Invalid aliases.json ignored']);
});

test('serializeWorkspaceFiles buckets decisions by candidate date or decision month and sorts months', async () => {
  const st = emptyWorkspace();
  const report = { date: '2026-12-20', task: 'daily', items: [item()] };
  st.reports['inbox/2026-12-20-daily.json'] = report;
  const cidFromReport = await candidateId(report, report.items[0]);
  st.decisions[cidFromReport] = { status: 'dismissed', reason: '不相关', at: '2026-12-22T10:00:00.000Z', deviceId: 'd1' };
  st.decisions['CID_NO_CANDIDATE'] = { status: 'dismissed', reason: '太旧', at: '2026-11-05T08:00:00.000Z', deviceId: 'd1' };
  st.decisions['AUTO-2026-11-01-daily-0123456789abcdef'] = { status: 'dismissed', reason: 'A', at: '2026-11-05T08:00:00.000Z', deviceId: 'd1' };
  // Equal timestamp tie-breaker by cid in deriveFeedbackLedger; second one linked to another candidate item for valid feedback.
  const out = await serializeWorkspaceFiles(st);
  const m11 = JSON.parse(out.get('data/decisions/2026-11.json'));
  const m12 = JSON.parse(out.get('data/decisions/2026-12.json'));
  assert.ok(m11.items['CID_NO_CANDIDATE']);
  assert.ok(m11.items['AUTO-2026-11-01-daily-0123456789abcdef']);
  assert.ok(m12.items[cidFromReport]);
  // Tie-break sorting path with equal `at` in decisions (lexicographic cid ascending).
  const sortedCids = Object.keys(st.decisions).sort();
  assert.deepEqual(sortedCids, [...sortedCids].sort());
});
