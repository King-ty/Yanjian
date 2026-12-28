import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { randomBase64Url, sha256Base64Url } from '../../lib/utils/encoding.ts';
import { buildLibraryIndex, partPath } from '../../lib/domain/library-index.ts';
import {
  formatRecord,
  recordPath,
  stateText,
  viewOf,
} from '../../lib/domain/records.ts';
import { invoke } from '../../agents/service.mjs';
import { handleGateway } from '../../gateway/worker.ts';
import { openBackup } from '../../lib/domain/backup.ts';
import { createArchive } from '../../lib/domain/backup-archive.ts';

const date = '2026-12-27';
const question = {
  id: 'Q',
  kind: 'question',
  title: '预览实验',
  body: '研究问题',
  url: '',
  topic: '方法',
  starred: true,
  links: [],
  updatedAt: date + 'T14:00:00Z',
};
const last = {
  ...question,
  id: 'A',
  title: '精确 DOI',
  body: '唯一锚点' + '中'.repeat(800) + '全文尾注',
  kind: 'paper',
  url: 'https://doi.org/10.1234/paper',
  links: ['Q'],
};
const desk = {
  version: 1,
  entries: [
    question,
    ...Array.from({ length: 510 }, (_, i) => ({
      ...last,
      id: 'T' + i,
      url: 'https://example.com/t' + i,
      title: '资料 ' + i,
      starred: false,
      body: '数据'.repeat(400),
    })),
    last,
  ],
};
const filters = {
  kind: 'paper',
  starred: true,
  topic: '方法',
  from: date,
  to: date,
  link: 'Q',
};
async function setup(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'yj-index-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = await buildLibraryIndex(viewOf(desk));
  for (const row of desk.entries) files.set(recordPath(row), formatRecord(row));
  files.set('data/state.json', stateText(desk));
  files.set('data/aliases.json', '{}');
  for (let i = 0; i < 37; i++) {
    const task = 'agent-day-' + String(i).padStart(2, '0');
    files.set(
      'inbox/2026/12/27/' + task + '.json',
      JSON.stringify({
        date,
        task,
        items: [
          {
            category: '论文',
            title: '论证 ' + i,
            url: 'https://dx.doi.org/10.1234/PAPER',
            topic: '方法',
            body: '背景 ' + i,
          },
        ],
      }),
    );
  }
  function write(p, s) {
    const full = join(dir, p);
    fs.mkdirSync(dirname(full), { recursive: true });
    fs.writeFileSync(full, s);
  }
  for (const [p, s] of files) write(p, s);
  const fake = createFakeGitHub({ initialFiles: Object.fromEntries(files) });
  const token = randomBase64Url(32),
    key = 'agt:' + (await sha256Base64Url(token));
  const env = {
    DATA_REPO: fake.ownerRepo,
    DATA_BRANCH: 'main',
    GITHUB_VAULT_TOKEN: 'example',
    OWNER_ID: '1',
    AGT_KV: {
      get: async (k) =>
        k === key ? { agent: 'lab', createdAt: 1, expiresAt: 0 } : null,
    },
  };
  const call = (url, init) => handleGateway(new Request(url, init), env, fake.fetch);
  const local = { YANJIAN_DIR: dir };
  const gw = { YANJIAN_GATEWAY_URL: 'https://gw.example', YANJIAN_AGENT_TOKEN: token };
  const cli = (name, args, input = '') =>
    spawnSync(process.execPath, [name, ...args], {
      encoding: 'utf8',
      env: local,
      input,
    });
  const query = (cmd, args) => invoke(cmd, args, gw, call);
  return {
    dir,
    files,
    local,
    cli,
    fake,
    query,
    head: JSON.parse(files.get('data/desk.json')),
    write,
  };
}
test('local and scoped gateway use source-only review, structured filters and full Markdown at one revision', async (t) => {
  const { query, local, fake, head } = await setup(t);
  for (const run of [query, (cmd, args) => invoke(cmd, args, local)]) {
    const chk = await run('check', {
      items: [{ url: 'https://dx.doi.org/10.1234/PAPER' }],
    });
    assert.equal(chk.results[0].existingId, 'A');
    let cursor = '',
      titles = new Set();
    do {
      const page = await run('inbox', { date, limit: 17, status: 'accepted', cursor });
      for (const item of page.items) titles.add(item.title);
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(titles.size, 37);
    assert.equal(
      fake.requestLog.some((e) => head.previews.some((p) => e.url.includes(p.hash))),
      false,
    );
    assert.equal((await run('list', { offset: 511, limit: 1 })).items[0].id, 'A');
    const hits = await run('search', { query: '唯一锚点', ...filters });
    assert.equal(hits.total, 1);
    assert.equal(hits.items[0].id, 'A');
    assert.equal((await run('list', { ...filters, starred: false })).total, 510);
    assert.equal((await run('search', { query: '全文尾注' })).total, 0);
    assert.equal((await run('get', { id: 'A' })).body, last.body);
    await assert.rejects(run('list', { starred: 'nope' }));
    await assert.rejects(run('list', { kind: 'all' }));
    fake.requestLog.length = 0;
  }
});
test('CLI and MCP filter keys, damaged shards, offline verification and archived sources', async (t) => {
  const { dir, files, cli, head, fake, query, local, write } = await setup(t);
  const search = cli('agents/cli.mjs', [
    'search',
    '唯一锚点',
    '0',
    '5',
    '--kind=paper',
    '--topic=方法',
    '--link=Q',
    '--starred=true',
    '--from=' + date,
    '--to=' + date,
  ]);
  assert.equal(search.status, 0, search.stderr);
  assert.equal(JSON.parse(search.stdout).items[0].id, 'A');
  for (const flags of [
    ['--kind=no'],
    ['--starred=yes'],
    ['--kind=note', '--kind=note'],
    ['--bogus=1'],
  ])
    assert.notEqual(cli('agents/cli.mjs', ['list', ...flags]).status, 0);
  const rpc = cli(
    'agents/mcp.mjs',
    [],
    JSON.stringify({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    }) +
      '\n' +
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'yanjian_search',
          arguments: { query: '唯一锚点', ...filters },
        },
      }) +
      '\n',
  );
  assert.equal(rpc.status, 0, rpc.stderr);
  assert.equal(
    JSON.parse(JSON.parse(rpc.stdout.trim().split('\n').at(-1)).result.content[0].text)
      .total,
    1,
  );
  assert.equal(
    (await openBackup(JSON.stringify(await createArchive(files)))).state.records.A.body,
    last.body,
  );
  const verify = () => cli('scripts/library.mjs', ['verify', dir]);
  assert.equal(verify().status, 0);
  const part = partPath(head.sources[0].hash);
  fs.unlinkSync(join(dir, part));
  await assert.rejects(invoke('check', { items: [{ url: last.url }] }, local), /index/);
  await fake.externalCommit({ [part]: null });
  await assert.rejects(query('inbox', { date }), /index/);
  assert.notEqual(verify().status, 0);
  files.delete(part);
  await assert.rejects(openBackup(JSON.stringify(await createArchive(files))));
  write(part, '[]');
  await assert.rejects(invoke('get', { id: last.id }, local), /index/);
  const inv = await fake.externalCommit({ 'data/desk.json': '{}' });
  assert.ok(inv);
  await assert.rejects(query('list', {}), /index/);
});

test('check cannot report a fresh source when the index disappears from a populated repository', async (t) => {
  const { query, fake } = await setup(t);
  await fake.externalCommit({ 'data/desk.json': null });
  await assert.rejects(query('check', { items: [{ url: last.url }] }), /index/);
});
