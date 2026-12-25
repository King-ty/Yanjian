#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist-web');
const prefix = fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('src="/Yanjian/') ? '/Yanjian' : '';

function fail(msg) {
  console.error('smoke-web FAILED: ' + msg);
  process.exit(1);
}

if (!fs.existsSync(dist)) fail('dist-web does not exist; run npm run build first');
if (!fs.existsSync(path.join(dist, '.nojekyll'))) fail('missing .nojekyll in dist-web');
if (!fs.existsSync(path.join(dist, 'sw.js'))) fail('missing sw.js (offline shell worker) in dist-web');
if (!fs.existsSync(path.join(dist, 'auth/callback/index.html'))) {
  fail('missing dist-web/auth/callback/index.html (OAuth static callback page)');
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1');
  if (prefix && u.pathname !== prefix && !u.pathname.startsWith(prefix + '/')) {
    res.writeHead(404);
    res.end('outside project base');
    return;
  }
  const rel = decodeURIComponent(u.pathname.slice(prefix.length)) || '/';
  const baseFile = path.join(dist, rel);
  const candidates = rel.endsWith('/')
    ? [path.join(baseFile, 'index.html')]
    : [baseFile, path.join(baseFile, 'index.html'), baseFile + '.html'];
  const file = candidates.find((p) => p.startsWith(dist) && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!file) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, {
    'content-type': mime[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  res.end(fs.readFileSync(file));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}${prefix}`;

try {
  const res = await fetch(base + '/');
  if (res.status !== 200) fail(`index returned ${res.status}`);
  const html = await res.text();

  const cspMatch = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(html);
  if (!cspMatch) fail('index.html missing meta Content-Security-Policy');
  const csp = cspMatch[1];
  const directives = Object.fromEntries(
    csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
      const [k, ...rest] = d.split(/\s+/);
      return [k, rest.join(' ')];
    }),
  );
  if (!directives['script-src'] || directives['script-src'].includes("'unsafe-inline'") || directives['script-src'].includes("'unsafe-eval'")) {
    fail('script-src too permissive: ' + directives['script-src']);
  }
  for (const origin of ['https://api.github.com', 'https://api.zotero.org']) {
    if (!directives['connect-src']?.includes(origin)) fail('connect-src missing ' + origin);
  }

  const inlineScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc=/.test(m[1]) && m[2].trim().length > 0);
  if (inlineScripts.length) fail('found inline <script> blocks in built HTML');

  const scriptSrcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  if (!scriptSrcs.length) fail('no external script tags found');
  for (const src of scriptSrcs) {
    const assetUrl = src.startsWith('./') ? base + src.slice(1) : src.startsWith('/') ? `http://127.0.0.1:${port}${src}` : base + '/' + src;
    const r = await fetch(assetUrl);
    if (r.status !== 200) fail(`asset ${src} returned ${r.status}`);
  }

  const mainAsset = path.join(dist, scriptSrcs[0].replace(/^\.\//, '').replace(/^\/Yanjian\//, ''));
  const gzSize = zlib.gzipSync(fs.readFileSync(mainAsset)).length;
  if (gzSize > 160 * 1024) fail(`main bundle gzip ${gzSize} exceeds 160KB budget`);

  for (const cbPath of ['/auth/callback', '/auth/callback/', '/auth/callback/index.html']) {
    const r = await fetch(base + cbPath);
    if (r.status !== 200) fail(`${cbPath} returned ${r.status} (should serve static callback HTML)`);
    const cbHtml = await r.text();
    if (!cbHtml.includes('Content-Security-Policy')) fail(`${cbPath} missing CSP meta`);
  }

  // Scan all built text assets for obvious embedded credentials.
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
  for (const f of walk(dist)) {
    if (!/\.(js|css|html)$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    if (/ghp_[A-Za-z0-9]{20,}/.test(text) || /github_pat_[A-Za-z0-9_]{20,}/.test(text)) {
      fail('possible hardcoded GitHub token pattern in built asset ' + path.basename(f));
    }
  }

  const swText = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  if (!swText.includes('url.origin !== self.location.origin')) fail('sw.js must skip cross-origin requests');
  console.log('smoke-web passed: Pages subpath ' + (prefix || '/') + ', CSP strict, external scripts ' + scriptSrcs.length + ', main gzip ' + (gzSize / 1024).toFixed(1) + ' KB, callback routes OK, sw.js + .nojekyll present');
} finally {
  server.close();
}
