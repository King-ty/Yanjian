#!/usr/bin/env node
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginDir = path.join(root, 'obsidian-plugin');
const outDir = path.join(root, 'dist-obsidian');

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(pluginDir, 'src/main.ts')],
  bundle: true,
  outfile: path.join(outDir, 'main.js'),
  external: ['obsidian', 'electron', '@electron/remote'],
  format: 'cjs',
  target: 'es2020',
  minify: true,
  sourcemap: false,
});

fs.copyFileSync(path.join(pluginDir, 'manifest.json'), path.join(outDir, 'manifest.json'));
fs.rmSync(path.join(pluginDir, 'main.js'), { force: true });

const sizeKb = (fs.statSync(path.join(outDir, 'main.js')).size / 1024).toFixed(1);
console.log(`Obsidian plugin built: dist-obsidian/main.js (${sizeKb} KB) + dist-obsidian/manifest.json`);
