import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import { handleGateway } from '../../gateway/worker.ts';
import { parseArgs, agentKvKey, buildAgentTokenRecord } from '../../scripts/agt-token.mjs';

test('local http OAuth redirect only allowed with explicit ALLOW_LOCAL_HTTP and exact allowlisted origin', async () => {
  const baseEnv = {
    GITHUB_CLIENT_ID: 'cid',
    GITHUB_CLIENT_SECRET: 'secret',
    GITHUB_VAULT_TOKEN: 'vtoken',
    OWNER_ID: '11111',
    DATA_REPO: 'o/r',
    ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
    AGT_KV: { async get() { return null; } },
  };
  let called = 0;
  const fakeFetch = async () => {
    called++;
    return new Response('{}');
  };
  const req = () =>
    new Request('https://gw.local/auth/oauth/exchange', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'abc.123',
        code_verifier: 'C'.repeat(43),
        redirect_uri: 'http://127.0.0.1:5173/auth/callback',
      }),
    });

  // Default OFF: http redirect rejected before exchange call.
  const r1 = await handleGateway(req(), baseEnv, fakeFetch);
  assert.equal(r1.status, 400);
  assert.equal(called, 0);

  // Explicit ON: passes redirect check (then fails exchange upstream since fakeFetch returns empty object, not validation 400).
  const r2 = await handleGateway(req(), { ...baseEnv, ALLOW_LOCAL_HTTP: '1' }, fakeFetch);
  assert.notEqual(r2.status, 400);
  assert.equal(called, 1);
});

test('agt-token CLI helpers and --dry-run never call real Cloudflare', () => {
  const parsed = parseArgs(['mint', '--agent', 'radar', '--days', '30', '--dry-run']);
  assert.equal(parsed.cmd, 'mint');
  assert.equal(parsed.agent, 'radar');
  assert.equal(parsed.days, 30);
  assert.equal(parsed.dryRun, true);
  assert.throws(() => parseArgs(['mint', '--bogus']), /Unknown option/);

  const rec = buildAgentTokenRecord('radar', 30, 1000);
  assert.deepEqual(rec, { agent: 'radar', createdAt: 1000, expiresAt: 1000 + 30 * 86400000 });
  assert.equal('githubToken' in rec, false);
  assert.equal(agentKvKey('x'.repeat(43)).startsWith('agt:'), true);

  const out = execFileSync(
    process.execPath,
    ['scripts/agt-token.mjs', 'mint', '--agent', 'radar', '--days', '30', '--dry-run'],
    { encoding: 'utf8' },
  );
  assert.match(out, /DRY-RUN:/);
  assert.match(out, /Token \(shown ONCE/);
});
