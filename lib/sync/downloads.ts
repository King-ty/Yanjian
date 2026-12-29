import type { DownloadStore, DownloadRow } from '../platform/types.ts';
import type { GitHubTransport } from './github-transport.ts';
import { gitBlobSha } from './git-sha.ts';
import { SyncError } from './errors.ts';

// Each retry lists the current remote commit first. Discard rows from another
// repo/branch, a changed blob or damaged storage. Never use a completed count
// as a cursor because a path may be inserted before it.
export async function downloadChecked(args: {
  cache?: DownloadStore;
  initial?: boolean;
  scope: string;
  transport: GitHubTransport;
  head: string;
  paths: string[];
  shas: ReadonlyMap<string, string>;
  progress: (n: number) => void;
}) {
  const { cache, scope, transport, paths, shas, head, progress } = args;
  const files = new Map<string, string>();
  progress(0);
  if (cache) {
    for (let i = 0; i < paths.length; i += 128) {
      const segment = paths.slice(i, i + 128);
      const known = await cache.read(segment);
      await Promise.all(
        segment.map(async (path) => {
          const row = known.get(path);
          if (
            row?.scope === scope &&
            row.sha === shas.get(path) &&
            typeof row.text === 'string' &&
            (await gitBlobSha(row.text)) === row.sha
          )
            files.set(path, row.text);
        }),
      );
    }
    if (files.size) progress(files.size);
  }
  const missing = () => paths.filter((path) => !files.has(path));
  const entries = new Map(
    args.initial && transport.readInitial
      ? missing().map((path) => [path, shas.get(path)!] as const)
      : [],
  );
  if (args.initial && transport.readInitial && entries.size) {
    await transport.readInitial({
      head,
      entries,
      resuming: files.size > 0,
      async stage(texts) {
        const verified = new Map<string, DownloadRow>();
        await Promise.all(
          [...texts].map(async ([path, text]) => {
            const sha = entries.get(path);
            if (sha && !files.has(path) && (await gitBlobSha(text)) === sha)
              verified.set(path, { scope, sha, text });
          }),
        );
        if (!verified.size) return 0;
        if (cache) await cache.save(verified);
        for (const [path, row] of verified) files.set(path, row.text);
        progress(files.size);
        return verified.size;
      },
    });
  }
  const need = missing();
  for (let i = 0; i < need.length; i += 20) {
    const part = need.slice(i, i + 20);
    const data = await transport.readFilesAt(head, part);
    const verified = new Map<string, DownloadRow>();
    await Promise.all(
      part.map(async (path) => {
        const text = data.get(path);
        const sha = shas.get(path);
        if (typeof text !== 'string')
          throw new SyncError('retry', '同步文件缺失，已停止写入 · ' + path);
        if (!sha || (await gitBlobSha(text)) !== sha)
          throw new SyncError('retry', '同步文件校验失败 · ' + path);
        verified.set(path, { scope, sha, text });
      }),
    );
    if (cache) await cache.save(verified);
    for (const [p, row] of verified) files.set(p, row.text);
    progress(files.size);
  }
  return files;
}
