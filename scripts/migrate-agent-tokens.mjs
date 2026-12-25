#!/usr/bin/env node
// Offline cutover helper: migrate legacy DO `agt:` Agent Token metadata into a Workers KV namespace
// without changing any existing plaintext Agent Token.
// Input is ONLY the JSON returned by legacy `GET /api/v1/agent-tokens` (hash IDs + slug + timestamps,
// never plaintext tokens). Conversion is strict and whitelisted: agent, createdAt, expiresAt only.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function convertLegacyAgentTokens(input, nowMs = Date.now()) {
  const rows = Array.isArray(input) ? input : Array.isArray(input?.tokens) ? input.tokens : null;
  if (!rows) throw new Error('Input must be a tokens array or { tokens: [...] } from legacy GET /api/v1/agent-tokens');

  const entries = [];
  const seenIds = new Set();
  let skippedExpired = 0;

  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('Invalid token row shape (expected object)');
    }
    const id = row.id;
    const agent = row.agent;
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      throw new Error('Invalid token id (expected 43-char base64url hash); refusing partial migration');
    }
    if (typeof agent !== 'string' || !SLUG_RE.test(agent)) {
      throw new Error('Invalid agent slug on token id ' + id.slice(0, 8) + '...');
    }
    if (seenIds.has(id)) throw new Error('Duplicate token id in input: ' + id.slice(0, 8) + '...');
    seenIds.add(id);

    const createdAt = Number.isSafeInteger(row.createdAt) && row.createdAt >= 0 ? row.createdAt : 0;
    let expiresAt = 0;
    if (row.expiresAt !== null && row.expiresAt !== undefined) {
      const ms = typeof row.expiresAt === 'number' ? row.expiresAt : Date.parse(String(row.expiresAt));
      if (!Number.isFinite(ms) || ms < 0) throw new Error('Unparseable expiresAt on token id ' + id.slice(0, 8) + '...');
      if (ms !== 0 && ms <= nowMs) {
        skippedExpired++;
        continue;
      }
      expiresAt = ms;
    }

    const valueObj = { agent, createdAt, expiresAt };
    const value = JSON.stringify(valueObj);
    if (value.includes('githubToken')) throw new Error('Internal safety bug: githubToken leaked into KV value');
    entries.push({ key: 'agt:' + id, value });
  }

  return { entries, count: entries.length, skippedExpired };
}

function runWrangler(args, opts = {}) {
  const r = spawnSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    timeout: opts.timeoutMs || 120000,
    env: { ...process.env, CI: 'true', NO_COLOR: '1' },
    maxBuffer: 20 * 1024 * 1024,
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

async function main() {
  const args = process.argv.slice(2);
  const inputPath = args[0] && !args[0].startsWith('--') ? args[0] : '';
  const opt = (name) => {
    const i = args.indexOf(name);
    return i !== -1 ? args[i + 1] : '';
  };
  const kvId = opt('--namespace-id');
  const apply = args.includes('--apply');
  if (!inputPath || !kvId || !/^[0-9a-f]{32}$/.test(kvId)) {
    console.error('Usage: node scripts/migrate-agent-tokens.mjs <legacy-tokens.json> --namespace-id <32-hex-KV-ID> [--apply]');
    console.error('Without --apply runs validation/dry-run only. Never pass --local (we always target remote KV).');
    process.exit(2);
  }

  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const plan = convertLegacyAgentTokens(raw);
  console.log(JSON.stringify({ dryRun: !apply, namespaceId: kvId, migrateCount: plan.count, skippedExpired: plan.skippedExpired }));

  if (!apply || plan.entries.length === 0) return;

  const tmpFile = path.join(os.tmpdir(), `yanjian-agt-bulk-${process.pid}-${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(plan.entries), { mode: 0o600 });
    // Wrangler kv bulk put targets REMOTE KV unless --local is explicitly passed. Never pass --local.
    const put = runWrangler(['kv', 'bulk', 'put', tmpFile, '--namespace-id', kvId]);
    if (put.code !== 0) throw new Error('wrangler kv bulk put failed: ' + put.out.slice(0, 500));
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }

  // Verify every migrated key via explicit --remote get and deep-equal value.
  let verified = 0;
  for (const entry of plan.entries) {
    const g = runWrangler(['kv', 'key', 'get', entry.key, '--namespace-id', kvId, '--remote']);
    if (g.code !== 0) throw new Error('remote KV get verification failed for ' + entry.key.slice(0, 12));
    const expected = JSON.parse(entry.value);
    const actual = JSON.parse(g.out);
    if (actual?.agent !== expected.agent || actual?.createdAt !== expected.createdAt || actual?.expiresAt !== expected.expiresAt) {
      throw new Error('remote KV value mismatch for ' + entry.key.slice(0, 12));
    }
    verified++;
  }
  console.log(JSON.stringify({ remoteVerified: verified }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error('MIGRATION FAILED:', e.message);
    process.exit(1);
  });
}
