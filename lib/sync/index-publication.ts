import {
  INDEX_PATH,
  PART_BYTES,
  materializeIndex,
  needsParts,
  parseManifest,
  partPath,
  LibraryIndexError,
} from '../domain/index-format.ts';
import { EMPTY_TREE_SHA } from '../domain/git-trees.ts';
import type { FileChange, WorkspaceState } from '../domain/workspace.ts';
import type { GitHubTransport } from './github-transport.ts';
import { gitBlobSha } from './git-sha.ts';
import { serializeDerivedDeskText } from './remote-state.ts';
import { SyncError } from './errors.ts';

// Scope deletions to the active checked manifest. A missing or invalid
// manifest leaves any unreferenced files intact for explicit offline repair.
async function previousNames(transport: GitHubTransport, ref: string, sha: string) {
  const text = (await transport.readFilesAt(ref, [INDEX_PATH])).get(INDEX_PATH);
  if (!text || (await gitBlobSha(text)) !== sha)
    throw new SyncError('retry', '索引清单读取不完整，已停止提交');
  try {
    const m = await parseManifest(text);
    return new Set(
      [...m.sources, ...m.previews, ...m.terms].map((part) => partPath(part.hash)),
    );
  } catch (error) {
    if (!(error instanceof LibraryIndexError)) throw error;
    return new Set<string>();
  }
}

export async function expandIndexChanges(
  changes: FileChange[],
  transport: GitHubTransport,
  ref: string,
  directories: Record<string, string>,
  oldSha: string | undefined,
  remote: WorkspaceState,
) {
  const header = changes.find((c) => c.path === INDEX_PATH);
  if (!header?.content) return;
  const large = needsParts(header.content);
  // After a push, ancestor tree IDs may be unknown. Detect a transition
  // back to v1 using the verified base without reading any remote previews.
  if (
    !large &&
    !directories['data/index'] &&
    (directories.data ||
      !oldSha ||
      !needsParts(serializeDerivedDeskText(remote.records)))
  )
    return;
  const next = await materializeIndex(header.content);
  const { parts, headerBytes } =
    directories[''] === EMPTY_TREE_SHA
      ? { parts: new Map<string, string>(), headerBytes: undefined }
      : await transport.listIndexParts(ref, directories.data);
  for (const [path, content] of next) {
    if (path === INDEX_PATH) header.content = content;
    else if (!parts.has(path) || parts.get(path) !== (await gitBlobSha(content))) {
      changes.push({ path, content });
    }
  }
  if (parts.size && oldSha && headerBytes !== undefined && headerBytes <= PART_BYTES) {
    for (const path of await previousNames(transport, ref, oldSha)) {
      if (parts.has(path) && !next.has(path)) changes.push({ path, content: null });
    }
  }
}
