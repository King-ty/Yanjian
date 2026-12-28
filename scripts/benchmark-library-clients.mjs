// Optional end-to-end fixture matrix. Nothing reads a configured data directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { randomBase64Url, sha256Base64Url } from '../lib/utils/encoding.ts';
import { formatRecord, recordPath, stateText } from '../lib/domain/records.ts';
import { handleGateway } from '../gateway/worker.ts';
import { invoke } from '../agents/service.mjs';

export async function checkClients(entries, files) {
  const base = fs.mkdtempSync(join(tmpdir(), 'yanjian-index-bench-'));
  const dir = join(base, 'copy');
  try {
    const count = entries.length,
      last = entries.at(-1);
    const date = '2026-12-27';
    const rows = Object.fromEntries(files);
    rows['data/state.json'] = stateText({ version: 1, entries });
    rows['data/aliases.json'] = '{}';
    for (const e of entries) rows[recordPath(e)] = formatRecord(e);
    const url = 'https://dx.doi.org/10.1234/sample';
    rows['inbox/2026/12/27/agent-a.json'] = JSON.stringify({
      date,
      task: 'agent-a',
      items: [
        { title: '另一个观点', category: '论文', url, topic: '资料', body: '研究笔记' },
      ],
    });
    for (const [p, s] of Object.entries(rows)) {
      const path = join(dir, p);
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, s);
    }
    const fake = createFakeGitHub({ initialFiles: rows });
    const owner = fake.ownerRepo;
    const token = randomBase64Url(32);
    const key = 'agt:' + (await sha256Base64Url(token));
    const env = {
      GITHUB_VAULT_TOKEN: 'sample',
      OWNER_ID: '1',
      DATA_REPO: owner,
      DATA_BRANCH: 'main',
      AGT_KV: {
        get: async (k) =>
          k === key ? { agent: 'test', createdAt: 1, expiresAt: 0 } : null,
      },
    };
    const route = (url, init) => handleGateway(new Request(url, init), env, fake.fetch);
    const local = { YANJIAN_DIR: dir };
    const gateway = {
      YANJIAN_GATEWAY_URL: 'https://example.org',
      YANJIAN_AGENT_TOKEN: token,
    };
    const commands = [
      ['inbox', { date, status: 'accepted' }],
      [
        'check',
        { items: [{ url }, { url: 'https://example.com/v/11?utm_source=other' }] },
      ],
      ['search', { query: '锚点匹配', kind: 'paper' }],
      ['list', { offset: count - 3, limit: 2 }],
      ['get', { id: last.id }],
      ['search', { query: '实验组', offset: count - 15, limit: 50 }],
    ];
    const verify = ([inbox, check, search, list, get, common]) => {
      assert.equal(inbox.items[0].status, 'accepted');
      assert.deepEqual(
        check.results.map((r) => r.existingId),
        [last.id, 'p11'],
      );
      assert.deepEqual(
        search.items.map((e) => e.id),
        [last.id],
      );
      assert.equal(list.next, count - 1);
      assert.deepEqual(
        list.items.map((e) => e.id),
        entries.slice(-3, -1).map((e) => e.id),
      );
      assert.equal(get.body, last.body);
      assert.equal(common.total, count);
      assert.equal(common.next, null);
      assert.deepEqual(
        common.items.map((e) => e.id),
        entries.slice(-15).map((e) => e.id),
      );
    };
    const counts = {};
    for (const [name, store, fetcher] of [
      ['local', local, () => assert.fail('unexpected local network call')],
      [
        'direct',
        {
          YANJIAN_REPO: owner,
          YANJIAN_REPO_ID: '123456',
          YANJIAN_GITHUB_TOKEN: 'synthetic',
        },
        fake.fetch,
      ],
      ['gateway', gateway, route],
    ]) {
      const results = [];
      const calls = [];
      for (const [cmd, input] of commands) {
        const n = fake.requestLog.length;
        results.push(await invoke(cmd, input, store, fetcher));
        const batch = fake.requestLog.slice(n);
        if (cmd === 'check' || cmd === 'inbox')
          assert.equal(
            batch.some((r) => r.url.includes('/records/')),
            false,
          );
        if (name === 'gateway') assert.ok(batch.length < 50);
        calls.push(batch.length);
      }
      verify(results);
      counts[name] = calls;
    }
    const rpc = (id, method, params) =>
      JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const request =
      [
        rpc(0, 'initialize', { protocolVersion: '2025-06-18' }),
        ...commands.map(([cmd, input], i) =>
          rpc(i + 1, 'tools/call', { name: 'yanjian_' + cmd, arguments: input }),
        ),
      ].join('\n') + '\n';
    const child = spawnSync(process.execPath, ['agents/mcp.mjs'], {
      input: request,
      encoding: 'utf8',
      env: local,
    });
    assert.equal(child.status, 0, child.stderr);
    verify(
      child.stdout
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => JSON.parse(JSON.parse(line).result.content[0].text)),
    );
    const run = (script, args) => {
      const c = spawnSync(process.execPath, [script, ...args], {
        encoding: 'utf8',
        env: local,
      });
      assert.equal(c.status, 0, c.stderr);
      return JSON.parse(c.stdout);
    };
    assert.equal(run('agents/cli.mjs', ['get', last.id]).body, last.body);
    assert.equal(run('scripts/library.mjs', ['verify', dir]).records, count);
    fs.unlinkSync(
      join(
        dir,
        'data/index',
        JSON.parse(rows['data/desk.json']).previews[0].hash + '.json',
      ),
    );
    assert.equal(run('scripts/library.mjs', ['rebuild', dir]).records, count);
    assert.equal(
      fs.readFileSync(join(dir, 'data/desk.json'), 'utf8'),
      rows['data/desk.json'],
    );
    return {
      commands: commands.map(([name]) => name),
      calls: counts,
      mcp: 'pass',
      rebuild: 'pass',
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}
