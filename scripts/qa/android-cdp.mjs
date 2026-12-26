#!/usr/bin/env node
// Minimal zero-dependency CDP client for Android WebView on a dedicated QA emulator.
// Only connects to explicit emulator serials (never physical devices).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function getAdbPath() {
  const sdk = process.env.ANDROID_HOME || path.join(process.env.HOME || '', 'Library/Android/sdk');
  return path.join(sdk, 'platform-tools/adb');
}

export function adb(serial, args, opts = {}) {
  if (!/^emulator-\d+$/.test(serial)) throw new Error('QA adb only allows emulator-<port> serials, got ' + serial);
  return execFileSync(getAdbPath(), ['-s', serial, ...args], { encoding: opts.buffer ? undefined : 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: opts.timeoutMs || 60000 });
}

export async function connectWebView(serial, localPort = 19322) {
  // Resolve pid first and set exact abstract socket.
  const pid = adb(serial, ['shell', 'pidof', 'app.yanjian.mobile']).trim();
  if (!pid) throw new Error('App process not running on ' + serial);
  try { execFileSync(getAdbPath(), ['-s', serial, 'forward', '--remove', `tcp:${localPort}`], { stdio: 'ignore' }); } catch (_) {}
  adb(serial, ['forward', `tcp:${localPort}`, `localabstract:webview_devtools_remote_${pid}`]);
  const res = await fetch(`http://127.0.0.1:${localPort}/json/list`);
  const targets = await res.json();
  const page = targets.find((t) => t.type === 'page' && typeof t.url === 'string' && t.url.includes('yanjian.local')) || targets.find((t) => t.type === 'page');
  if (!page) throw new Error('No WebView page target found');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = (e) => reject(new Error('CDP ws error')); });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails.text + ' ' + JSON.stringify(msg.params.exceptionDetails.exception?.description || '').slice(0, 300));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  return {
    url: page.url,
    wsUrl: page.webSocketDebuggerUrl,
    exceptions,
    async evaluate(expression, timeoutMs = 30000) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: timeoutMs });
      if (r.exceptionDetails) throw new Error('Eval exception: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    close() { try { ws.close(); } catch (_) {} },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const serial = process.argv[2] || 'emulator-5562';
  connectWebView(serial).then(async (c) => {
    const info = await c.evaluate('({ href: location.href, title: document.title, body: document.body ? document.body.innerText.slice(0, 600) : null, ls: Object.keys(localStorage) })');
    console.log(JSON.stringify({ targetUrl: c.url, info, exceptions: c.exceptions }, null, 2));
    c.close();
  }).catch((e) => { console.error('cdp error:', e.message); process.exit(1); });
}
