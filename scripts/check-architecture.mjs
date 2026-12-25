#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const violations = [];
const MAX_LINES = 550;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function isRefTo(node, name) {
  if (!ts.isIdentifier(node) || node.text !== name) return false;
  const p = node.parent;
  if (!p) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if ((ts.isPropertySignature(p) || ts.isPropertyDeclaration(p)) && p.name === node) return false;
  if (ts.isBindingElement(p) && p.propertyName === node) return false;
  return true;
}

function scriptKind(file) {
  return file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

const files = [
  ...walk(path.join(root, 'lib')),
  ...walk(path.join(root, 'gateway')),
  ...walk(path.join(root, 'components')),
  ...walk(path.join(root, 'hooks')),
];

for (const file of files) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/).length;
  if (lines > MAX_LINES) {
    violations.push(`${rel}: ${lines} lines exceeds budget of ${MAX_LINES} (split module by responsibility)`);
  }

  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const isDomain = rel.startsWith('lib/domain/');
  const isApp = rel.startsWith('lib/app/');
  const isComponent = rel.startsWith('components/');
  const isHook = rel.startsWith('hooks/') && rel !== 'hooks/use-hash-route.ts';

  const visit = (node) => {
    let spec = null;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) spec = node.moduleSpecifier.text;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) spec = arg.text;
    }

    if (spec !== null) {
      const resolved = spec.startsWith('.')
        ? path.resolve(path.dirname(file), spec)
        : spec.startsWith('@/')
          ? path.join(root, spec.slice(2))
          : null;
      const intoLegacy =
        spec.startsWith('legacy/') ||
        /(^|\/)src\/[a-z-]+\.mjs$/.test(spec) && !spec.startsWith('obsidian-plugin') ||
        (resolved !== null && resolved.startsWith(path.join(root, 'legacy') + path.sep));
      if (intoLegacy) {
        violations.push(`${rel}: forbidden dependency on legacy code ('${spec}')`);
      }
      if (isDomain) {
        if (
          /^node:/.test(spec) ||
          /(^|\/)(platform|sync|app|components|hooks|web|gateway|obsidian-plugin)(\/|$)/.test(spec)
        ) {
          violations.push(`${rel}: lib/domain must stay pure, forbidden import '${spec}'`);
        }
      }
      if (isApp) {
        if (/(platform\/(index|web-store|browser-credentials)\.ts)$/.test(spec)) {
          violations.push(`${rel}: lib/app must depend on platform ports, not browser adapters ('${spec}')`);
        }
      }
    }

    if (ts.isMetaProperty(node) && (isDomain || isApp)) {
      violations.push(`${rel}: import.meta is not allowed in ${isDomain ? 'lib/domain' : 'lib/app'}`);
    }

    if (ts.isIdentifier(node)) {
      const ban = (name) => {
        if (isRefTo(node, name)) violations.push(`${rel}: forbidden global '${name}' in ${isDomain ? 'lib/domain' : isApp ? 'lib/app' : isComponent ? 'components' : 'hooks'}`);
      };
      if (isDomain) {
        for (const g of ['window', 'document', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch']) ban(g);
      } else if (isApp) {
        for (const g of ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'indexedDB', 'location']) ban(g);
      } else if (isComponent || isHook) {
        for (const g of ['window', 'document', 'localStorage']) ban(g);
      }
    }

    if (isComponent && ts.isPropertyAccessExpression(node) && node.name.text === 'store') {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'controller') {
        violations.push(`${rel}: components must not reach controller.store; call facade actions instead`);
      }
    }

    if (ts.isStringLiteralLike(node) && node.text.includes('recursive=1')) {
      violations.push(`${rel}: recursive=1 full-tree call is forbidden; use listTreeDir`);
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);
}

// agents/ active JS code must not reach legacy/src
for (const name of fs.readdirSync(path.join(root, 'agents'))) {
  if (!name.endsWith('.mjs')) continue;
  const text = fs.readFileSync(path.join(root, 'agents', name), 'utf8');
  const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const s = node.moduleSpecifier.text;
      if (s.includes('/src/') && s.includes('legacy') || s.startsWith('../src/')) {
        violations.push(`agents/${name}: active CLI/service must import lib/domain/*.ts directly, not legacy src ('${s}')`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

if (violations.length) {
  console.error('Architecture gate FAILED (' + violations.length + ' violations):');
  for (const v of violations) console.error('  - ' + v);
  process.exit(1);
}
console.log(`Architecture gate passed (${files.length} TS/TSX modules checked, budget <= ${MAX_LINES} lines).`);
