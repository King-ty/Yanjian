import {
  recordFileRe,
  type FileChange,
  type WorkspaceState,
} from '../domain/workspace.ts';
import type { LocalStore, SyncMeta } from '../platform/types.ts';
import { sha256Base64Url } from '../utils/encoding.ts';
import { downloadChecked } from './downloads.ts';
import { gitBlobSha } from './git-sha.ts';
import type { GitHubTransport } from './github-transport.ts';
import { assembleRemoteState, isSmallCachedPath } from './remote-state.ts';

// Only mutable, merged files belong in the proof. Immutable deliveries refresh
// independently and the generated indexes never participate in a three-way merge.
function mutable(path: string) {
  return isSmallCachedPath(path) || recordFileRe.test(path);
}

function digest(scope: string, shas: Map<string, string>) {
  const entries = [...shas]
    .filter(([path]) => mutable(path))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return sha256Base64Url(JSON.stringify([scope, entries]));
}

export async function pendingCommit(
  scope: string,
  opId: string,
  remote: Map<string, string>,
  changes: FileChange[],
) {
  const expected = new Map(remote);
  for (const { path, content } of changes) {
    if (!mutable(path)) continue;
    if (content === null) expected.delete(path);
    else expected.set(path, await gitBlobSha(content));
  }
  return { opId, digest: await digest(scope, expected) };
}

type Confirmed = NonNullable<SyncMeta['pendingCommit']> & { sha: string };

export async function verifyCommits(
  store: LocalStore,
  transport: GitHubTransport,
  ref: string,
) {
  const { unverifiedOps: ops, pendingCommit: pending } = store.getSnapshot().meta;
  if (!ops.length) return;
  // A newer ambiguous push supersedes earlier attempts. Preserve its proof until
  // setting the new base succeeds, including across failed reads and restarts.
  const needed = pending && ops.includes(pending.opId) ? pending : undefined;
  const ordered = needed
    ? [needed.opId, ...ops.filter((op) => op !== needed.opId)]
    : ops;
  const next: string[] = [];
  let confirmed: Confirmed | undefined;
  for (const op of ordered.slice(0, 5)) {
    const sha = await transport.findCommitByOpId(ref, op);
    if (!sha || op === needed?.opId) next.push(op);
    if (sha && needed && op === needed.opId) confirmed = { ...needed, sha };
  }
  if (next.length !== ops.length)
    await store.transact((tx) => tx.updateMeta({ unverifiedOps: next }));
  return confirmed;
}

// Checking only the message would let an unrelated commit carrying a copied
// operation ID become the merge base. Verify the scoped file identities too.
export async function recoveredBase(
  proof: Confirmed,
  scope: string,
  transport: GitHubTransport,
  head: string,
  directories: Record<string, string>,
  remote: Map<string, string>,
  texts: Map<string, string>,
  state: WorkspaceState,
) {
  if ((await digest(scope, remote)) === proof.digest) return state;
  if (proof.sha === head) return;
  // A later writer has changed mutable files. Rebuild the accepted revision
  // from the current one, reading only changed mutable blobs from its pinned SHA.
  const files = Object.fromEntries(remote);
  const tree = await transport.listTrackedPaths(proof.sha, {
    previous: { directories, files },
  });
  if ((await digest(scope, tree)) !== proof.digest) return;
  const shas = new Map([...tree].filter(([path]) => mutable(path)));
  const paths = [...shas]
    .filter(([path, sha]) => sha !== remote.get(path))
    .map(([path]) => path);
  const changed = await downloadChecked({
    scope,
    transport,
    head: proof.sha,
    paths,
    shas,
    progress: () => {},
  });
  const base = await assembleRemoteState(
    { headOid: head, state, fileShas: files, fileTexts: Object.fromEntries(texts) },
    shas,
    changed,
  );
  return base.state;
}
