import {reportPath, reportLimit, marker} from './reports.mjs';
import {
  regularBlob, decodeGitBlob, reportCandidateIds, toCandidateItems, matchesQuery, plainObject,
} from './candidates.mjs';
import {listTreeDir} from './git-trees.mjs';

function upstreamError(status) {
  const e = new Error('Inbox upstream request failed');
  e.status = status || 502;
  return e;
}

// Per-request memoized Git tree fetcher (immutable SHAs within one operation).
export function makeGitTreeGetter(github, headers, config) {
  const cache = new Map();
  return tref => {
    if (!cache.has(tref)) {
      cache.set(tref, gitJson(github, headers, config, 'trees/' + tref));
    }
    return cache.get(tref);
  };
}

async function gitJson(github, headers, config, path) {
  const res = await github(config.api + '/git/' + path, {
    headers, redirect: 'manual', cache: 'no-store',
  });
  if (!res.ok) throw upstreamError(res.status);
  return res.json();
}

export async function readInboxReportEntries(github, headers, config, ref = config.branch, getTree) {
  const fetchTree = getTree || makeGitTreeGetter(github, headers, config);
  const entries = await listTreeDir(fetchTree, ref, 'inbox');
  return entries
    .filter(e => regularBlob(e) && reportPath.test(e.fullPath))
    .map(e => ({path: e.fullPath, sha: e.sha, size: e.size}));
}

export async function readInboxAliases(github, headers, config, ref = config.branch, getTree) {
  const fetchTree = getTree || makeGitTreeGetter(github, headers, config);
  const entries = await listTreeDir(fetchTree, ref, 'data');
  const aliasFile = entries.find(e => e.fullPath === 'data/aliases.json');
  if (!aliasFile) return {};
  if (!regularBlob(aliasFile)) throw upstreamError(502);
  const blob = await gitJson(github, headers, config, 'blobs/' + aliasFile.sha);
  let aliases;
  try {
    aliases = decodeGitBlob(aliasFile, blob, 1024 * 1024);
  } catch {
    throw upstreamError(502);
  }
  if (!plainObject(aliases)) throw upstreamError(502);
  return aliases;
}

async function readGitReportBlob(github, headers, config, file, aliases, sets) {
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > reportLimit) return null;
  const blob = await gitJson(github, headers, config, 'blobs/' + file.sha);
  let r;
  try {
    r = decodeGitBlob(file, blob, reportLimit);
  } catch {
    return null;
  }
  const withIds = await reportCandidateIds(r, file.path, aliases);
  if (!withIds) return null;
  return {report: r, items: toCandidateItems(r, withIds, sets)};
}

export function githubReportLoader({github, headers, config, aliases, sets}) {
  return async file => {
    const res = await readGitReportBlob(github, headers, config, file, aliases, sets);
    return res ? {items: res.items, date: res.report.date, task: res.report.task} : {skip: true};
  };
}

export async function findGitHubCandidateById(github, headers, config, ref, id, aliases, sets) {
  const m = marker.exec(id);
  if (!m) return null;
  const targetPath = 'inbox/' + m[1] + '-' + m[2] + '.json';
  const entries = await listTreeDir(makeGitTreeGetter(github, headers, config), ref, 'inbox');
  const file = entries.find(e => e.fullPath === targetPath);
  if (!file || !regularBlob(file)) return null;
  const mapped = {path: file.fullPath, sha: file.sha, size: file.size};
  const res = await readGitReportBlob(github, headers, config, mapped, aliases, sets);
  if (!res) return null;
  return res.items.find(it => it.id === id) || null;
}

export async function listInbox(github, headers, config, url, send, fail) {
  const denied = status => status === 401 ? fail(401, 'Session expired') : fail(502, 'Could not read the inbox');
  try {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const cursor = url.searchParams.get('cursor') || '';
    const limit = Number(url.searchParams.get('limit') ?? 8);
    if (!Number.isInteger(limit) || limit < 1 || limit > 12 || q.length > 80 || cursor && !reportPath.test(cursor)) {
      return fail(400, 'Invalid page');
    }
    const getTree = makeGitTreeGetter(github, headers, config);
    const files = (await readInboxReportEntries(github, headers, config, config.branch, getTree))
      .sort((a, b) => a.path > b.path ? -1 : a.path < b.path ? 1 : 0);
    const rest = cursor ? files.filter(f => f.path < cursor) : files;
    const selected = rest.slice(0, limit);
    const aliases = await readInboxAliases(github, headers, config, config.branch, getTree);
    const loader = githubReportLoader({
      github, headers, config, aliases, sets: {accepted: new Set(), dismissed: new Set()},
    });

    const reports = [];
    let skipped = 0;
    for (let i = 0; i < selected.length; i += 4) {
      const batch = await Promise.all(selected.slice(i, i + 4).map(file => loader(file)));
      for (const res of batch) {
        if (res.skip) {
          skipped++;
          continue;
        }
        const items = res.items
          .filter(it => !q || matchesQuery(it, q))
          .map(it => ({id: it.id, category: it.category, topic: it.topic, title: it.title, url: it.url, body: it.body}));
        if (q && !items.length) continue;
        reports.push({date: res.date, task: res.task, items});
      }
    }
    return send(200, {reports, skipped, total: files.length, nextCursor: rest.length > limit ? selected.at(-1).path : null});
  } catch (e) {
    return denied(e && e.status);
  }
}
