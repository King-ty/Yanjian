#!/usr/bin/env node
// Zero-new-dependency V8 coverage merger + threshold gate for Node native TS + esbuild TSX.
// Runs the full node:test suite (unit + component) under NODE_V8_COVERAGE,
// merges V8 ranges across all processes (innermost-range semantics, max count on ties),
// maps TSX lines via esbuild source maps, and enforces line/function thresholds.

import fs from 'node:fs';
import { failureLines } from './tap-failures.mjs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { transformModuleFile } from '../tests/helpers/transform-ts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const minLines = Number(argVal('lines', process.env.COV_MIN_LINES || '95'));
const minFuncs = Number(argVal('functions', process.env.COV_MIN_FUNCS || '95'));
const reuseDir = argVal('from-dir', '');
const onlyFilter = argVal('only', ''); // optional comma-separated path prefixes to report (for quick gap analysis)

let tests;
const covDir = reuseDir || fs.mkdtempSync(path.join(os.tmpdir(), 'yj-v8cov-'));

if (!reuseDir) {
  const testFiles = [];
  for (const sub of ['tests/unit', 'tests/component']) {
    const dir = path.join(root, sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.endsWith('.test.mjs')) testFiles.push(`${sub}/${name}`);
    }
  }
  console.log(`Running ${testFiles.length} test files under coverage...`);
  const r = spawnSync(
    process.execPath,
    [
      '--import', './tests/helpers/register-tsx.mjs',
      '--test',
      '--test-timeout=30000',
      '--disable-warning=ExperimentalWarning',
      '--test-reporter=tap',
      ...testFiles,
    ],
    {
      cwd: root,
      env: { ...process.env, NODE_V8_COVERAGE: covDir },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const out = (r.stdout || '') + (r.stderr || '');
  const passMatch = /^# pass (\d+)$/m.exec(out);
  const failMatch = /^# fail (\d+)$/m.exec(out);
  tests = {
    pass: Number(passMatch?.[1]),
    fail: Number(failMatch?.[1]),
    skipped: Number(/^# skipped (\d+)$/m.exec(out)?.[1]),
  };
  console.log(`Tests exit=${r.status}, pass=${passMatch?.[1] ?? '?'}, fail=${failMatch?.[1] ?? '?'}`);
  if (r.status !== 0) {
    // Do not leave the previous successful coverage totals beside a failed run.
    fs.mkdirSync(path.join(root, 'coverage'), { recursive: true });
    fs.writeFileSync(path.join(root, 'coverage/summary.json'), JSON.stringify({ tests }) + '\n');
    fs.rmSync(covDir, { recursive: true, force: true });
    for (const line of failureLines(out, testFiles)) console.error(line);
    process.exit(r.status || 1);
  }
}

// 1. Merge V8 coverage JSON by script URL.
const byUrl = new Map(); // url -> Array<scriptCov>
for (const f of fs.readdirSync(covDir)) {
  if (!f.startsWith('coverage-') || !f.endsWith('.json')) continue;
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(covDir, f), 'utf8')); } catch { continue; }
  for (const s of data.result || []) {
    if (!s.url || !s.url.startsWith('file://')) continue;
    const clean = s.url.split('?')[0];
    if (!byUrl.has(clean)) byUrl.set(clean, []);
    byUrl.get(clean).push(s);
  }
}

// 2. VLQ source map line mapping.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_IDX = new Map([...B64].map((c, i) => [c, i]));
function decodeSeg(seg) {
  const nums = [];
  let i = 0;
  while (i < seg.length) {
    let value = 0, shift = 0, cont = true;
    while (cont && i < seg.length) {
      const d = B64_IDX.get(seg[i++]);
      if (d === undefined) throw new Error('Bad base64 VLQ');
      cont = (d & 32) !== 0;
      value += (d & 31) * 2 ** shift;
      shift += 5;
    }
    const neg = value % 2 === 1;
    const mag = Math.floor(value / 2);
    nums.push(neg ? -mag : mag);
  }
  return nums;
}

function buildLineMappings(mapJson) {
  const data = JSON.parse(mapJson);
  const lines = data.mappings.split(';');
  const result = new Map();
  let origLine = 0;
  for (let l = 0; l < lines.length; l++) {
    let genCol = 0;
    const outSegs = [];
    for (const raw of lines[l].split(',')) {
      if (!raw) continue;
      const n = decodeSeg(raw);
      genCol += n[0];
      if (n.length >= 4) {
        origLine += n[2];
        outSegs.push({ genCol, origLine: origLine + 1 });
      }
    }
    if (outSegs.length) result.set(l + 1, outSegs);
  }
  return result;
}

function astStatementLines(sourceText, isTsx, filePath) {
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = new Set();
  const funcs = new Set();
  const isRuntimeStmt = (n) =>
    ts.isVariableStatement(n) || ts.isExpressionStatement(n) || ts.isIfStatement(n) ||
    ts.isDoStatement(n) || ts.isWhileStatement(n) || ts.isForStatement(n) || ts.isForInStatement(n) ||
    ts.isForOfStatement(n) || ts.isContinueStatement(n) || ts.isBreakStatement(n) || ts.isReturnStatement(n) ||
    ts.isWithStatement(n) || ts.isSwitchStatement(n) || ts.isLabeledStatement(n) || ts.isThrowStatement(n) ||
    ts.isTryStatement(n) || ts.isDebuggerStatement(n) || ts.isExportAssignment(n);
  const visit = (node) => {
    if (isRuntimeStmt(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
      lines.add(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    if (ts.isFunctionLike(node)) {
      funcs.add(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { lines, funcCount: funcs.size };
}

// 3. Determine included source files on disk (active code only).
function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const includedAbs = [
  ...walkFiles(path.join(root, 'lib')),
  ...walkFiles(path.join(root, 'gateway')),
  ...walkFiles(path.join(root, 'components')),
  ...walkFiles(path.join(root, 'hooks')),
  path.join(root, 'obsidian-plugin/src/github-store.ts'),
].filter((p) => fs.existsSync(p)).sort();

const fileStats = [];
for (const abs of includedAbs) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (onlyFilter && !onlyFilter.split(',').some((p) => rel.startsWith(p))) continue;
  const isTsx = abs.endsWith('.tsx');
  const origText = fs.readFileSync(abs, 'utf8');
  const ast = astStatementLines(origText, isTsx, abs);
  const cleanUrl = pathToFileURL(abs).href;
  const records = byUrl.get(cleanUrl) || [];

  const execLines = new Set(records.length ? [] : ast.lines);
  const coveredLines = new Set();
  const fnMap = new Map(); // startOffset -> max entry count

  if (records.length) {
    // Reproduce exact generated code compiled by V8 (via shared transformModuleFile).
    // Note transformModuleFile is async; handled in async wrapper below.
  }

  fileStats.push({ abs, rel, isTsx, origText, execLines, coveredLines, fnMap, records, ast });
}

// Async main to allow transformModuleFile.
let totalLines = 0, hitLines = 0, totalFuncs = 0, hitFuncs = 0;
for (const st of fileStats) {
  if (st.records.length) {
    const cleanUrl = pathToFileURL(st.abs).href;
    const { code, mapJson } = await transformModuleFile(st.abs, cleanUrl);
    const origLineTexts = st.origText.split(/\r?\n/);
    const mappings = mapJson ? buildLineMappings(mapJson) : null;

    // Compute coverage PER ScriptCoverage record first, then union line hits and max function entry counts.
    // Never merge raw ranges across records into a hybrid range tree: V8 sometimes emits block subranges in
    // one process and only the root function range in another (tiering/lazy compilation). Merging those raw
    // ranges by "start:end" leaves stale 0-count inner ranges from an unexecuted block in process A shadowing
    // lines that actually executed in process B. Evaluating each record's own range tree and unioning line
    // results (the same model as v8-to-istanbul + istanbul merge) avoids that false-negative artifact.
    const anchorSourceRanges = []; // union of all records' ranges used ONLY as candidate anchor offsets
    const recRangeLists = []; // per-record range lists actually queried via innermostAt

    for (const rec of st.records) {
      const recRanges = [];
      for (const fn of rec.functions) {
        const key = fn.ranges[0].startOffset;
        const prev = st.fnMap.get(key) || 0;
        if (fn.ranges[0].count > prev) st.fnMap.set(key, fn.ranges[0].count);
        for (const r of fn.ranges) {
          const item = { start: r.startOffset, end: r.endOffset, count: r.count };
          recRanges.push(item);
          anchorSourceRanges.push(item);
        }
      }
      recRangeLists.push(recRanges);
    }

    const innermostAt = (ranges, offset) => {
      let best = null;
      for (const r of ranges) {
        if (r.start <= offset && offset < r.end) {
          const w = r.end - r.start;
          if (!best || w < best.w || (w === best.w && r.count > best.count)) best = { w, count: r.count };
        }
      }
      return best ? best.count : null;
    };

    // Collect generated anchor offsets per original line (never interpolate across original lines).
    const anchorsByOrig = new Map(); // origLine1 -> Set<genOffset>
    const addAnchor = (origL, genOff) => {
      if (origL === null || origL === undefined || genOff < 0 || genOff >= code.length) return;
      if (!anchorsByOrig.has(origL)) anchorsByOrig.set(origL, new Set());
      anchorsByOrig.get(origL).add(genOff);
    };

    const lineStarts = [0];
    for (let i = 0; i < code.length; i++) if (code[i] === "\n") lineStarts.push(i + 1);

    if (!mappings) {
      // .ts files: generated line N == original line N (strip mode preserves line offsets).
      for (let gl = 1; gl <= lineStarts.length; gl++) {
        const lStart = lineStarts[gl - 1];
        const lEnd = gl < lineStarts.length ? lineStarts[gl] - 1 : code.length;
        let firstChar = lStart;
        while (firstChar < lEnd && (code[firstChar] === " " || code[firstChar] === "\t")) firstChar++;
        if (firstChar >= lEnd) continue;
        addAnchor(gl, firstChar);
        for (const r of anchorSourceRanges) {
          if (r.start >= lStart && r.start < lEnd) addAnchor(gl, r.start);
          if (r.end > lStart && r.end < lEnd) addAnchor(gl, r.end);
        }
      }
    } else {
      // .tsx files: use exact source-map segments; sample offsets strictly inside each segment span.
      const genLines = [...mappings.keys()].sort((x, y) => x - y);
      for (const gl of genLines) {
        const segs = mappings.get(gl);
        const lineStart = lineStarts[gl - 1];
        const lineEnd = gl < lineStarts.length ? lineStarts[gl] - 1 : code.length;
        for (let k = 0; k < segs.length; k++) {
          const segStart = lineStart + segs[k].genCol;
          const segEnd = k + 1 < segs.length ? lineStart + segs[k + 1].genCol : lineEnd;
          const origL = segs[k].origLine;
          addAnchor(origL, segStart);
          if (segEnd > segStart + 1) addAnchor(origL, segStart + 1);
        }
      }
    }

    for (const recRanges of recRangeLists) {
      for (const [origL, offSet] of anchorsByOrig) {
        if (st.coveredLines.has(origL)) continue; // already proven hit in an earlier record (union semantics)
        let executable = false;
        let hit = false;
        for (const off of offSet) {
          const c = innermostAt(recRanges, off);
          if (c !== null) {
            executable = true;
            if (c > 0) hit = true;
          }
        }
        if (!executable) continue;
        st.execLines.add(origL);
        if (hit) st.coveredLines.add(origL);
      }
    }
  }

  // Restrict coveredLines to executable lines.
  let fl = 0, hl = 0;
  const uncovered = [];
  for (const l of st.execLines) {
    fl++;
    if (st.coveredLines.has(l)) hl++;
    else uncovered.push(l);
  }
  let ff = 0, hf = 0;
  if (st.records.length) {
    ff = st.fnMap.size;
    for (const v of st.fnMap.values()) if (v > 0) hf++;
  } else {
    ff = st.ast.funcCount;
    hf = 0;
  }

  totalLines += fl; hitLines += hl;
  totalFuncs += ff; hitFuncs += hf;
  st.fl = fl; st.hl = hl; st.ff = ff; st.hf = hf; st.uncovered = uncovered;
}

function pct(a, b) { return b === 0 ? 100 : (100 * a) / b; }
function compactLines(lines) {
  if (!lines.length) return '';
  const out = [];
  let s = lines[0], p = lines[0];
  for (let i = 1; i <= lines.length; i++) {
    const cur = lines[i];
    if (cur === p + 1) { p = cur; continue; }
    out.push(s === p ? String(s) : `${s}-${p}`);
    s = p = cur;
  }
  return out.join(',');
}

console.log('\nCoverage by module area:');
const groups = [
  ['lib/domain', (r) => r.startsWith('lib/domain/')],
  ['lib/app', (r) => r.startsWith('lib/app/')],
  ['lib/platform', (r) => r.startsWith('lib/platform/')],
  ['lib/sync', (r) => r.startsWith('lib/sync/')],
  ['lib other', (r) => r.startsWith('lib/') && !/^lib\/(domain|app|platform|sync)\//.test(r)],
  ['gateway', (r) => r.startsWith('gateway/')],
  ['components', (r) => r.startsWith('components/')],
  ['hooks', (r) => r.startsWith('hooks/')],
  ['plugin store', (r) => r.startsWith('obsidian-plugin/')],
];
for (const [name, match] of groups) {
  const sub = fileStats.filter((s) => match(s.rel));
  const tl = sub.reduce((a, s) => a + s.fl, 0), hl = sub.reduce((a, s) => a + s.hl, 0);
  const tf = sub.reduce((a, s) => a + s.ff, 0), hf = sub.reduce((a, s) => a + s.hf, 0);
  console.log(`  ${name.padEnd(14)} files=${String(sub.length).padStart(3)}  lines ${pct(hl, tl).toFixed(2).padStart(6)}% (${hl}/${tl})  funcs ${pct(hf, tf).toFixed(2).padStart(6)}%`);
}

const sortedLow = [...fileStats].sort((a, b) => pct(a.hl, a.fl) - pct(b.hl, b.fl));
console.log('\nLowest 25 covered files:');
for (const s of sortedLow.slice(0, 25)) {
  console.log(`  ${pct(s.hl, s.fl).toFixed(1).padStart(5)}% lines  ${pct(s.hf, s.ff).toFixed(1).padStart(5)}% funcs  ${s.rel}  uncovered: ${compactLines(s.uncovered.slice(0, 40))}`);
}

const linePct = pct(hitLines, totalLines);
const funcPct = pct(hitFuncs, totalFuncs);
console.log(`\nTOTAL: lines ${linePct.toFixed(2)}% (${hitLines}/${totalLines}), functions ${funcPct.toFixed(2)}% (${hitFuncs}/${totalFuncs})`);
console.log(`Thresholds: lines >= ${minLines}%, functions >= ${minFuncs}%`);

fs.mkdirSync(path.join(root, 'coverage'), { recursive: true });
fs.writeFileSync(
  path.join(root, 'coverage/summary.json'),
  JSON.stringify({
    tests, linePct, funcPct, totalLines, hitLines, totalFuncs, hitFuncs,
    files: fileStats.map((s) => ({ file: s.rel, linePct: pct(s.hl, s.fl), lines: s.fl, coveredLines: s.hl, funcPct: pct(s.hf, s.ff), uncoveredLines: s.uncovered })),
  }, null, 2) + '\n',
);
if (!reuseDir) fs.rmSync(covDir, { recursive: true, force: true });

let failed = false;
if (linePct + 1e-9 < minLines) { console.error(`FAIL: line coverage ${linePct.toFixed(2)}% < ${minLines}%`); failed = true; }
if (funcPct + 1e-9 < minFuncs) { console.error(`FAIL: function coverage ${funcPct.toFixed(2)}% < ${minFuncs}%`); failed = true; }
if (failed) process.exit(1);
console.log('Coverage gate PASSED.');
