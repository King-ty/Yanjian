#!/usr/bin/env node
// Manage scoped Agent bearer tokens in Cloudflare Workers KV (used by the slim gateway).
// Uses `wrangler kv` under the hood so it reuses your existing Wrangler OAuth login.
// Tokens are 43-char base64url strings (same format as v0.4.0). KV stores ONLY
// { agent, createdAt, expiresAt } — never a GitHub token copy.

import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const AGT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function agentTokenHash(token) {
  return createHash('sha256').update(token).digest('base64url');
}

export function agentKvKey(tokenOrHash) {
  const hash = AGT_TOKEN_RE.test(tokenOrHash) ? agentTokenHash(tokenOrHash) : tokenOrHash;
  if (!/^[A-Za-z0-9_-]{43}$/.test(hash)) throw new Error('Invalid token or hash');
  return 'agt:' + hash;
}

export function buildAgentTokenRecord(agent, days = 90, nowMs = Date.now()) {
  if (!AGENT_SLUG_RE.test(agent)) {
    throw new Error('agent must be 1–24 lowercase letters, digits or hyphens');
  }
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error('days must be an integer between 1 and 365');
  }
  return { agent, createdAt: nowMs, expiresAt: nowMs + days * 86400000 };
}

function runWrangler(args, { dryRun = false } = {}) {
  const full = ['wrangler', ...args];
  if (dryRun) {
    console.log('DRY-RUN:', ['npx', ...full].map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' '));
    return { status: 0, stdout: '' };
  }
  const res = spawnSync('npx', full, {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error('wrangler command failed: ' + (res.stderr || res.stdout || '').trim().slice(0, 400));
  }
  return { status: 0, stdout: res.stdout || '' };
}

export function parseArgs(argv) {
  const cmd = argv[0];
  const opts = { cmd, config: 'wrangler.gateway.jsonc', binding: 'AGT_KV', dryRun: false, remote: true };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--local') opts.remote = false;
    else if (a === '--agent') opts.agent = argv[++i];
    else if (a === '--days') opts.days = Number(argv[++i]);
    else if (a === '--token') opts.token = argv[++i];
    else if (a === '--id') opts.hash = argv[++i];
    else if (a === '--config') opts.config = argv[++i];
    else throw new Error('Unknown option: ' + a);
  }
  return opts;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const scopeFlags = ['--config', opts.config, '--binding', opts.binding, ...(opts.remote ? ['--remote'] : ['--local'])];
    if (opts.cmd === 'mint') {
      const token = randomBytes(32).toString('base64url');
      const rec = buildAgentTokenRecord(opts.agent || '', opts.days ?? 90);
      const key = 'agt:' + agentTokenHash(token);
      runWrangler(['kv', 'key', 'put', ...scopeFlags, key, JSON.stringify(rec)], { dryRun: opts.dryRun });
      console.log('Agent:', rec.agent);
      console.log('Expires:', new Date(rec.expiresAt).toISOString());
      console.log('Token (shown ONCE — store it in the agent secret store, never in chat/logs):');
      console.log(token);
      console.log('Key id:', key);
    } else if (opts.cmd === 'revoke') {
      if (!opts.token && !opts.hash) throw new Error('revoke requires --token or --id');
      const key = agentKvKey(opts.token || opts.hash);
      runWrangler(['kv', 'key', 'delete', ...scopeFlags, key], { dryRun: opts.dryRun });
      console.log('Revoked key:', key);
    } else if (opts.cmd === 'list') {
      const r = runWrangler(['kv', 'key', 'list', ...scopeFlags, '--prefix', 'agt:'], { dryRun: opts.dryRun });
      if (!opts.dryRun) {
        const rows = JSON.parse(r.stdout || '[]');
        for (const row of rows) {
          console.log(row.name, '(metadata not stored in key listing; use `wrangler kv key get` to inspect expiry)');
        }
        console.log('Total agent token entries:', rows.length);
      }
    } else {
      console.error('Usage: node scripts/agt-token.mjs mint --agent <slug> [--days 90] [--config wrangler.gateway.jsonc] [--dry-run]');
      console.error('       node scripts/agt-token.mjs revoke (--token <43char> | --id <hash>)');
      console.error('       node scripts/agt-token.mjs list');
      process.exitCode = 2;
    }
  } catch (e) {
    console.error('Error:', e.message);
    process.exitCode = 1;
  }
}
