#!/usr/bin/env node
// Fail-closed source privacy scanner (runs BEFORE npm ci in CI and via `npm run privacy:check`).
// Never prints file contents that triggered a finding; only file paths and rule IDs.

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const RULES = [
  { id: 'github-classic-pat', re: /\bghp_[A-Za-z0-9]{30,}\b/ },
  { id: 'github-oauth-token', re: /\bgho_[A-Za-z0-9]{30,}\b/ },
  { id: 'github-user-token', re: /\bghu_[A-Za-z0-9]{30,}\b/ },
  { id: 'github-server-token', re: /\bghs_[A-Za-z0-9]{30,}\b/ },
  { id: 'github-fine-grained-pat', re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { id: 'private-key-pem', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { id: 'local-wrangler-prod-name', re: /"name"\s*:\s*"research-desk"/ },
  { id: 'local-wrangler-legacy-origin', re: /"DESK_ORIGIN"\s*:\s*"https:\/\/research-desk\.yanjian-lab\.workers\.dev"/ },
];

function listFiles(committedOnly) {
  const args = committedOnly
    ? ['ls-files', '-z']
    : ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

try {
  const committedOnly = process.argv.includes('--committed');
  for (const arg of process.argv.slice(2)) {
    if (arg !== '--committed') throw new Error('Usage: check-source-privacy.mjs [--committed]');
  }
  const files = listFiles(committedOnly);
  const findings = [];
  for (const rel of files) {
    const abs = path.join(root, rel);
    let st;
    try { st = statSync(abs); } catch { continue; }
    if (!st.isFile() || st.size > 5 * 1024 * 1024) continue;
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue; // skip binary
    const text = buf.toString('utf8');
    for (const rule of RULES) {
      if (rule.re.test(text)) findings.push({ file: rel, rule: rule.id });
    }
  }
  if (findings.length) {
    for (const f of findings) console.error(`Privacy pattern violation: ${f.file} [${f.rule}]`);
    process.exit(1);
  }
  console.log(`Source privacy check passed (${files.length} files).`);
} catch {
  console.error('Unable to run source privacy check safely (fail closed).');
  process.exit(1);
}
