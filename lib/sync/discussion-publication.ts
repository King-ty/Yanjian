import {
  buildDiscussionIndex,
  discussionParts,
  DiscussionIndexError,
  DISCUSSIONS_PATH,
} from '../domain/discussion-index.ts';
import type { FileChange, WorkspaceState } from '../domain/workspace.ts';
import type { GitHubTransport } from './github-transport.ts';
import { gitBlobSha } from './git-sha.ts';

// Never replace an unrecognized file or delete paths just because they share
// a directory. Only verified prior manifest entries belong to this projection.
export async function publishDiscussions(
  changes: FileChange[],
  transport: GitHubTransport,
  ref: string,
  directories: Record<string, string>,
  paths: ReadonlyMap<string, string>,
  remote: WorkspaceState,
) {
  const parts = await buildDiscussionIndex(remote.reports, paths, directories);
  const old = paths.get(DISCUSSIONS_PATH);
  for (const [path, content] of parts) {
    const prev = paths.get(path);
    if (!prev || prev !== (await gitBlobSha(content))) changes.push({ path, content });
  }
  if (!old || !changes.some((c) => c.path === DISCUSSIONS_PATH)) return;
  const header = (await transport.readFilesAt(ref, [DISCUSSIONS_PATH])).get(
    DISCUSSIONS_PATH,
  );
  if (!header || (await gitBlobSha(header)) !== old) throw new DiscussionIndexError();
  for (const path of await discussionParts(header)) {
    if (paths.has(path) && !parts.has(path)) changes.push({ path, content: null });
  }
}
