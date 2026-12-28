#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&');
}

export function extractPrivacyText(html) {
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const body = bodyMatch ? bodyMatch[1] : html;
  const blocks = [];
  const re = /<(h1|h2|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(body))) {
    const tag = m[1].toLowerCase();
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (text) blocks.push({ tag, text: tag === 'li' ? '• ' + text : text });
  }
  const out = [];
  for (const b of blocks) {
    if (b.tag === 'li' && out.length && out[out.length - 1].startsWith('\u0001')) {
      out[out.length - 1] += '\n' + b.text;
    } else {
      out.push(b.tag === 'li' ? '\u0001' + b.text : b.text);
    }
  }
  return out.map((x) => x.replace(/^\u0001/, '')).join('\n\n').trim() + '\n';
}

export function readPrivacyHtmlText(htmlPath = path.join(root, 'web/public/privacy.html')) {
  return extractPrivacyText(fs.readFileSync(htmlPath, 'utf8'));
}

export function writeHarmonyPrivacyText(webDestDir, htmlPath) {
  const text = readPrivacyHtmlText(htmlPath);
  if (text.length < 500 || !text.includes('隐私政策')) {
    throw new Error('Extracted privacy policy text is unexpectedly short');
  }
  const rawfileDir = path.dirname(path.resolve(webDestDir));
  fs.mkdirSync(rawfileDir, { recursive: true });
  const target = path.join(rawfileDir, 'privacy.txt');
  fs.writeFileSync(target, text, 'utf8');
  return target;
}
