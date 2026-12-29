#!/usr/bin/env node
// Zero-dependency iOS QA simulator helper via LoopbackServer QA-only endpoint (compiled out of default builds).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function getXcodeEnv() {
  return { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer' };
}

export function simctl(udid, args, opts = {}) {
  if (!/^[0-9A-Fa-f-]{36}$/.test(udid)) throw new Error('UDID must be an explicit 36-char simulator UDID');
  return execFileSync('xcrun', ['simctl', ...args.slice(0, 1), udid, ...args.slice(1)], {
    env: getXcodeEnv(),
    encoding: opts.buffer ? 'buffer' : 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: opts.timeoutMs || 60000,
  });
}

export function simctlSpawn(udid, args, opts = {}) {
  if (!/^[0-9A-Fa-f-]{36}$/.test(udid)) throw new Error('UDID must be an explicit 36-char simulator UDID');
  return execFileSync('xcrun', ['simctl', 'spawn', udid, ...args], {
    env: getXcodeEnv(),
    encoding: opts.buffer ? 'buffer' : 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: opts.timeoutMs || 60000,
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function evalIos(udid, innerBody, timeoutMs = 35000) {
  if (!/^[0-9A-Fa-f-]{36}$/.test(udid)) throw new Error('UDID must be explicit 36-char simulator UDID');
  const script = innerBody;
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('http://127.0.0.1:48217/__qa_eval__', { method: 'POST', headers: { 'X-Yanjian-Qa-Expr': b64 }, signal: ctrl.signal });
    // The loopback server can listen before the page evaluator is ready.
    // An error object must never satisfy a truthy readiness check.
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new Error('iOS QA endpoint returned HTTP ' + r.status);
    }
    const parsed = JSON.parse(await r.text());
    if (parsed && typeof parsed === 'object' && '__qaError' in parsed) {
      throw new Error('iOS JS eval failed: ' + JSON.stringify(parsed.__qaError));
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export function bridgeEvalJs(command, args = {}) {
  return `await new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const to = setTimeout(() => { window.removeEventListener('yanjian-native-result', h); reject(new Error('bridge timeout')); }, 25000);
    const h = (e) => {
      const d = e.detail;
      if (d && d.id === id) {
        clearTimeout(to);
        window.removeEventListener('yanjian-native-result', h);
        if (d.ok) resolve(d.data); else resolve({ __bridgeError: true, code: d.code, message: d.message });
      }
    };
    window.addEventListener('yanjian-native-result', h);
    window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: ${JSON.stringify(command)}, args: ${JSON.stringify(args)} }));
  })`;
}

export function screenshot(udid, outPath) {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const full = path.isAbsolute(outPath) ? outPath : path.join(root, outPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  execFileSync('xcrun', ['simctl', 'io', udid, 'screenshot', full], { env: getXcodeEnv(), encoding: 'utf8', stdio: 'pipe' });
  return full;
}

export function bridgeLogs(udid, lastMin = 5) {
  return simctlSpawn(udid, ['log', 'show', '--last', `${lastMin}m`, '--predicate', 'process == "YanjianMobile"', '--style', 'compact']);
}
