// Generate every operation from verified checkout bytes. A saved path list
// is an audit record, never a source of paths to execute.
import { canonical } from '../lib/utils/canonical.ts';
import { reportLocation, reportLimit, validateReport } from '../lib/domain/reports.ts';
import { reportCandidateIds } from '../lib/domain/candidates.ts';
import { workspaceReportPaths, reportKey } from '../lib/domain/report-files.ts';
import { backupFromFiles } from '../lib/domain/backup.ts';
import { projectFeed } from '../lib/domain/projection.ts';
import { computeReviewStats } from '../lib/domain/stats.ts';
import { requireOk } from '../lib/domain/backup-archive.ts';
import { sha256 } from './checkout-files.mjs';

const digest = (value) => sha256(canonical(value));

export function planFor(files) {
  const reports = new Map(),
    issues = [],
    paths = [];
  for (const [p, text] of files) {
    if (!p.startsWith('inbox/')) continue;
    let parsed;
    const location = reportLocation(p);
    if (location && Buffer.byteLength(text) <= reportLimit) {
      try {
        parsed = JSON.parse(text);
      } catch {
        /* below */
      }
    }
    if (!location || !validateReport(parsed, p)) {
      issues.push({
        path: location ? p : undefined,
        reason: location ? 'invalid-report' : 'unknown-path',
      });
      continue;
    }
    reports.set(p, parsed);
  }
  for (const [from, report] of reports) {
    const { legacy, dated: to } = reportLocation(from);
    if (from !== legacy) continue;
    const target = reports.get(to);
    if (target && canonical(target) !== canonical(report)) {
      issues.push({ path: from, other: to, reason: 'different-content' });
      continue;
    }
    if (!target && files.has(to)) continue;
    paths.push({
      from,
      to,
      sourceHash: sha256(files.get(from)),
      priorHash: target ? sha256(files.get(to)) : null,
    });
  }
  const duplicates = paths.filter((p) => p.priorHash).length;
  const keys = new Set([...reports.keys()].map(reportKey));
  return {
    paths,
    issues,
    summary: {
      reports: keys.size,
      moves: paths.length - duplicates,
      duplicates,
      conflicts: issues.length,
    },
  };
}

export function ensureClean(plan) {
  requireOk(
    !plan.issues.length,
    'Inbox conflicts. Inspect a private preview before proceeding.',
  );
}

export async function audit(files, keys) {
  const { state } = await backupFromFiles(files);
  const reports = {},
    ids = [],
    known = new Set();
  const selected = {};
  for (const path of workspaceReportPaths(state.reports)) {
    const key = reportKey(path);
    if (keys && !keys.has(key)) continue;
    const report = state.reports[path];
    const rows = await reportCandidateIds(report, path, state.aliases);
    requireOk(rows, 'Invalid report identity or aliases.');
    known.add(key);
    reports[key] = report;
    selected[path] = report;
    for (const row of rows)
      ids.push([key, row.id, row.about ?? null, report.source ?? report.task]);
  }
  const subset = { ...state, reports: selected };
  const feed = await projectFeed(subset);
  const stats = await computeReviewStats(
    subset,
    null,
    new Date('2000-01-01T00:00:00Z'),
  );
  return {
    known,
    count: ids.length,
    digest: digest({
      reports,
      ids,
      feed,
      decisions: state.decisions,
      stats,
      aliases: state.aliases,
    }),
  };
}

export function assertPlannedState(files, paths) {
  // The only intermediate state has both verified copies present.
  for (const { from, to, sourceHash, priorHash } of paths) {
    const a = files.has(from) ? sha256(files.get(from)) : null;
    const b = files.has(to) ? sha256(files.get(to)) : null;
    requireOk(
      (a === null || a === sourceHash) &&
        (b === null || b === (priorHash ?? sourceHash)) &&
        (a || b) &&
        (!priorHash || b),
      'Planned report changed or missing. Nothing will be overwritten.',
    );
  }
}

export function verifyDelta(a, b, paths, backwards) {
  const expected = new Map(a);
  for (const { from, to, priorHash } of paths) {
    if (backwards) {
      if (!priorHash) expected.delete(to);
      expected.set(from, b.get(from));
    } else {
      expected.delete(from);
      expected.set(to, b.get(to));
    }
  }
  for (const [p, value] of expected)
    requireOk(b.has(p) && b.get(p) === value, 'Checkout changed during migration.');
  let arrivals = 0;
  for (const p of b.keys())
    if (!expected.has(p)) {
      requireOk(reportLocation(p), 'Unexpected non-report change.');
      arrivals++;
    }
  return arrivals;
}
