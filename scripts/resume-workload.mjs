import { createIndexedDbStore } from '../lib/platform/web-store.ts';
import { SyncEngine } from '../lib/sync/engine.ts';
import { SyncError } from '../lib/sync/errors.ts';
import { INDEX_PATH, verifyIndexParts } from '../lib/domain/index-format.ts';
import { openDiscussionIndex } from '../lib/domain/discussion-index.ts';
import { newestFirst } from '../lib/domain/question-relations.ts';

// Only transport is synthetic. Use the real browser database and sync engine,
// including verification of every blob SHA on read and before reuse.
export async function run(mode, resume) {
  const store = createIndexedDbStore({ dbName: 'yj-resume-' + mode });
  await store.open();
  if (!resume) await store.transact((tx) => tx.setInterests('Local draft'));
  const prior = store.getSnapshot();
  const repo = resume ? 'after' : 'before';
  const head = (resume ? 'b' : 'a').repeat(40);
  const shas = new Map(await (await fetch('/' + repo)).json());
  const calls = [];
  const seen = new Set();
  let received = 0;
  let listings = 0;
  let committed;
  let firstBatch = -1;
  const started = performance.now();
  const transport = {
    ownerRepo: 'example-owner/resume',
    getBranchHead: async () => head,
    getRepoMeta: async () => ({
      id: 99,
      private: true,
      full_name: 'example-owner/resume',
    }),
    listTrackedPaths: async () => shas,
    async listIndexParts(ref) {
      // The fixture starts with only Markdown and immutable inbox reports.
      if (ref !== head || !resume) throw Error('unexpected index lookup');
      listings++;
      return { parts: new Map() };
    },
    async readFilesAt(ref, paths) {
      if (ref !== head) throw Error('unpinned read');
      if (!resume && received === 4800) {
        if (mode === 'exit') {
          document.body.dataset.phase = 'durable';
          return new Promise(() => {});
        }
        throw new SyncError('retry', mode, { status: mode === 'limit' ? 429 : 0 });
      }
      if (firstBatch < 0) firstBatch = received;
      const response = await fetch('/batch/' + repo, {
        method: 'POST',
        body: JSON.stringify(paths),
      });
      if (!response.ok) throw Error('test fixture unavailable');
      const rows = await response.json();
      for (const [p] of rows) {
        if (seen.has(p)) throw Error('duplicate download');
        seen.add(p);
      }
      calls.push(...paths);
      return new Map(rows);
    },
    async commitFiles({ expectedHeadOid, changes }) {
      if (expectedHeadOid !== head || !resume || committed) throw Error('bad CAS');
      committed = new Map(changes.map(({ path, content }) => [path, content]));
      if (
        changes.length !== committed.size ||
        changes.some((c) => c.path.startsWith('inbox/'))
      )
        throw Error('unexpected publication');
      return { commitSha: 'c'.repeat(40) };
    },
  };
  const engine = new SyncEngine({
    store,
    expectedRepoId: 99,
    getTransport: () => transport,
    lock: { run: (fn) => fn() },
    onProgress(p) {
      if (p.phase === 'downloading') received = p.done;
    },
  });
  try {
    await engine.sync();
    if (!resume) throw Error('interruption skipped');
  } catch (e) {
    if (resume || e.message !== mode || e.status !== (mode === 'limit' ? 429 : 0))
      throw e;
    if (store.getSnapshot() !== prior) throw Error('partially promoted checkpoint');
  }
  const s = store.getSnapshot();
  if (s.state.interests !== 'Local draft') throw Error('lost existing edits');
  const cached = (await store.downloads.read([...shas.keys()])).size;
  const ms = Math.round(performance.now() - started);
  let discussionReports = 0;
  if (resume) {
    if (!committed || listings !== 1) throw Error('missing index publication');
    const read = async (path) => committed.get(path) ?? null;
    const entries = Object.values(s.state.records).sort(newestFirst);
    await verifyIndexParts(committed.get(INDEX_PATH), { version: 1, entries }, read);
    const catalog = await openDiscussionIndex(read);
    for (const [path, row] of catalog.reports) {
      if (shas.get(path) !== row.sha) throw Error('discussion indexed stale content');
    }
    discussionReports = catalog.reports.size;
  }
  const result = {
    mode,
    commits: committed ? 1 : 0,
    indexParts: committed
      ? [...committed.keys()].filter((p) => p.startsWith('data/index/')).length
      : 0,
    discussionReports,
    resume,
    changed: !!s.state.records.R000001?.body.includes('updated before resume'),
    added: !!s.state.records.RECENT,
    removed: !s.state.records.R000002,
    read: received,
    reused: firstBatch,
    requested: calls.length,
    cached,
    records: Object.keys(s.state.records).length,
    reports: Object.keys(s.state.reports).length,
    ms,
  };
  store.close();
  return result;
}
