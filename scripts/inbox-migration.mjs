// Offline only. Never run on startup or through an Agent endpoint.
import * as fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { verifyArchive, requireOk, MAX_ARCHIVE } from '../lib/domain/backup-archive.ts';
import { reportKey } from '../lib/domain/report-files.ts';
import { reportLimit } from '../lib/domain/reports.ts';
import { canonical } from '../lib/utils/canonical.ts';
import {
  sha256,
  stat,
  within,
  safeDirectory,
  readRegular,
  snapshot,
} from './checkout-files.mjs';
import {
  planFor,
  ensureClean,
  audit,
  assertPlannedState,
  verifyDelta,
} from './migration-plan.mjs';

const writeNew = (path, data) =>
  fs.writeFileSync(path, data, { flag: 'wx', mode: 0o600, flush: true });
const readJSON = (path) => JSON.parse(readRegular(path, MAX_ARCHIVE).toString('utf8'));
const getFiles = (root) => verifyArchive(snapshot(root, true));
function directoryId(root) {
  safeDirectory(root);
  const { dev, ino } = fs.statSync(root, { bigint: true });
  return sha256(String(dev) + '/' + String(ino));
}
function manifest(root, archive, paths) {
  return { version: 1, checkout: directoryId(root), backup: archive.sha256, paths };
}
function parent(root, rel, create = false) {
  let dir = root;
  for (const segment of rel.split('/').slice(0, -1)) {
    dir = join(dir, segment);
    if (create && !stat(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    requireOk(stat(dir)?.isDirectory(), 'Expected an ordinary directory.');
  }
  return join(root, rel);
}
function checkDestinations(root, paths) {
  for (const { from, to } of paths)
    for (const rel of [from, to]) {
      const pieces = rel.split('/');
      let dir = root;
      for (const part of pieces.slice(0, -1)) {
        dir = join(dir, part);
        const entry = stat(dir);
        if (!entry) break;
        requireOk(entry.isDirectory(), 'Destination directory is blocked.');
      }
      const entry = stat(join(root, rel));
      requireOk(
        !entry || (entry.isFile() && entry.nlink === 1),
        'Unexpected destination type.',
      );
    }
}

function checkedFile(root, rel, expected) {
  const p = parent(root, rel);
  requireOk(
    sha256(readRegular(p, reportLimit)) === expected,
    'Report changed during migration.',
  );
  return p;
}
function safePair(root, dir) {
  requireOk(
    !within(root, dir) && !within(dir, root),
    'Keep recovery data outside the checkout.',
  );
  safeDirectory(dirname(dir));
  requireOk(
    fs.statSync(root).dev === fs.statSync(dirname(dir)).dev,
    'Use the same local volume for recovery.',
  );
}
async function prepare(root, dir) {
  const bundle = snapshot(root, true);
  const files = await verifyArchive(bundle);
  const plan = planFor(files);
  ensureClean(plan);
  await audit(files);
  checkDestinations(root, plan.paths);
  if (!plan.paths.length) return;
  const raw = JSON.stringify(bundle) + '\n';
  requireOk(Buffer.byteLength(raw) <= MAX_ARCHIVE, 'Recovery backup too large.');
  fs.mkdirSync(dir, { mode: 0o700 });
  writeNew(join(dir, 'backup.json'), raw);
  writeNew(
    join(dir, 'manifest.json'),
    JSON.stringify(manifest(root, bundle, plan.paths), null, 2) + '\n',
  );
  requireOk(
    snapshot(root, false).sha256 === bundle.sha256,
    'Checkout changed while preparing recovery. Retry with a fresh backup.',
  );
}

// A crash between link and unlink can leave our staging name linked to
// the completed target. Remove that name only, after proving ownership.
function releaseStaging(root, dir, plan) {
  const tmp = join(dir, '.pending');
  const temp = stat(tmp);
  if (!temp) return;
  requireOk(
    temp.isFile() && temp.size <= reportLimit,
    'Unexpected recovery staging object.',
  );
  if (temp.nlink === 2) {
    const twin = plan.paths.some(({ from, to }) =>
      [from, to].some((rel) => {
        let p;
        try {
          p = parent(root, rel);
        } catch {
          return false;
        }
        const other = stat(p);
        return other?.isFile() && other.ino === temp.ino && other.dev === temp.dev;
      }),
    );
    requireOk(twin, 'Unexpected recovery link.');
  } else {
    const hash = sha256(readRegular(tmp, reportLimit));
    requireOk(
      plan.paths.some((row) => row.sourceHash === hash),
      'Unexpected staging file.',
    );
  }
  fs.unlinkSync(tmp);
}
async function loadPair(root, dir, repair) {
  safeDirectory(dir);
  const header = readJSON(join(dir, 'manifest.json'));
  const bundle = readJSON(join(dir, 'backup.json'));
  const files = await verifyArchive(bundle);
  const plan = planFor(files);
  ensureClean(plan);
  requireOk(
    canonical(header) === canonical(manifest(root, bundle, plan.paths)),
    'Backup, checkout or path list mismatch.',
  );
  await audit(files);
  if (repair) releaseStaging(root, dir, plan);
  return { files, plan };
}

function install(root, dir, rel, text, hash, hook, index) {
  const path = parent(root, rel, true);
  if (!stat(path)) {
    const tmp = join(dir, '.pending');
    writeNew(tmp, text);
    requireOk(sha256(readRegular(tmp, reportLimit)) === hash, 'Staged copy mismatch.');
    // link refuses to replace a concurrent delivery. Keep the original
    // until the separately written copy is installed and read back.
    fs.linkSync(tmp, path);
    hook?.({ phase: 'copied', index });
    fs.unlinkSync(tmp);
  }
  checkedFile(root, rel, hash);
}
function move(root, dir, entry, files, backwards, hook, index) {
  const { from, to, sourceHash, priorHash } = entry;
  const put = backwards ? from : to;
  const drop = backwards ? to : from;
  const keepBoth = backwards && priorHash;
  const putHash = backwards ? sourceHash : (priorHash ?? sourceHash);
  const dropHash = backwards ? (priorHash ?? sourceHash) : sourceHash;
  const body = files.get(backwards || !priorHash ? from : to);
  checkedFile(root, drop, dropHash);
  install(root, dir, put, body, putHash, hook, index);
  hook?.({ phase: 'published', index });
  checkedFile(root, put, putHash);
  const original = checkedFile(root, drop, dropHash);
  if (!keepBoth) fs.unlinkSync(original);
}
function finished(files, entry, backwards) {
  return backwards
    ? files.has(entry.from) && files.has(entry.to) === !!entry.priorHash
    : !files.has(entry.from) && files.has(entry.to);
}

export async function runMigration({
  action,
  root,
  recovery,
  hook,
  showPaths = false,
}) {
  requireOk(
    ['preview', 'apply', 'resume', 'verify', 'rollback'].includes(action),
    'Invalid migration action.',
  );
  root = resolve(root);
  safeDirectory(root);
  if (action === 'preview') {
    const files = await getFiles(root);
    const { summary, paths, issues } = planFor(files);
    if (!issues.length) checkDestinations(root, paths);
    const proof = issues.length ? null : await audit(files);
    return {
      action,
      ...summary,
      candidates: proof?.count,
      ...(showPaths ? { paths, issues } : {}),
    };
  }
  requireOk(recovery, 'Missing recovery directory.');
  const dir = resolve(recovery);
  safePair(root, dir);
  if (action === 'apply' && !stat(dir)) {
    await prepare(root, dir);
    if (!stat(dir)) return { action, changed: 0, notificationDelta: 0 };
  }
  const backwards = action === 'rollback';
  const { files, plan } = await loadPair(root, dir, action !== 'verify');
  const start = await getFiles(root);
  ensureClean(planFor(start));
  assertPlannedState(start, plan.paths);
  checkDestinations(root, plan.paths);
  const before = await audit(start);
  let changed = 0;
  for (const [index, entry] of plan.paths.entries()) {
    if (finished(start, entry, backwards)) continue;
    requireOk(action !== 'verify', 'Migration is incomplete. Resume or roll back.');
    move(root, dir, entry, files, backwards, hook, index);
    changed++;
  }
  const end = await getFiles(root);
  ensureClean(planFor(end));
  assertPlannedState(end, plan.paths);
  requireOk(
    plan.paths.every((row) => finished(end, row, backwards)),
    'Migration is incomplete.',
  );
  const arrivals = verifyDelta(start, end, plan.paths, backwards);
  const after = await audit(end, before.known);
  requireOk(
    before.digest === after.digest,
    'Review, report or discussion identity changed.',
  );
  const moved = new Set(plan.paths.map((row) => (backwards ? row.from : row.to)));
  const newPaths = [...end.keys()].filter(
    (p) => p.startsWith('inbox/') && !start.has(p),
  );
  const arrivalsKeys = new Set(
    newPaths
      .filter((p) => !moved.has(p))
      .map(reportKey)
      .filter((key) => !before.known.has(key)),
  );
  const notificationDelta = newPaths.filter(
    (p) => moved.has(p) && !before.known.has(reportKey(p)),
  ).length;
  requireOk(
    notificationDelta === 0 && after.known.size === before.known.size,
    'Notification baseline mismatch.',
  );
  return {
    action,
    changed,
    arrivals,
    newReports: arrivalsKeys.size,
    candidates: after.count,
    before: before.digest,
    after: after.digest,
    notificationDelta,
  };
}
