import type { InitialReader } from './initial-download.ts';
import { computeRetryAt, type RateWindow } from './http-client.ts';
import { SyncError } from './errors.ts';
import { selectShallowBlobs } from './shallow-pack.ts';

export type PackSummary = { bytes: number; staged: number; requested: number };
export type ShallowOptions = {
  ownerRepo: string;
  token: string;
  fetchImpl: typeof fetch;
  rateWindow: RateWindow;
};
function line(value: string) {
  return (value.length + 4).toString(16).padStart(4, '0') + value;
}
export function createShallowReader(
  { ownerRepo, token, fetchImpl, rateWindow }: ShallowOptions,
  report?: (status: PackSummary) => void,
): InitialReader {
  return async ({ head, entries, stage, resuming }) => {
    // After an interruption only missing paths should be transferred.
    if (
      resuming ||
      !entries.size ||
      !token ||
      !/^[a-f0-9]{40}$/.test(head) ||
      !/^[-\w.]+\/[-\w.]+$/.test(ownerRepo) ||
      ownerRepo.split('/').some((part) => /^\.+$/.test(part))
    )
      return;
    const retryAt = rateWindow.until();
    if (retryAt > Date.now())
      throw new SyncError('retry', 'GitHub API 限流，请稍后重试', {
        status: 429,
        retryAt,
      });
    let bytes = 0,
      staged = 0;
    const publish = () => report?.({ bytes, staged, requested: entries.size });
    let selected: Map<string, string>;
    try {
      // Smart HTTP upload-pack reads only. No tags or writable remotes, no
      // checkout, credentials in a header, and one depth-limited commit.
      const res = await fetchImpl(
        'https://github.com/' + ownerRepo + '.git/git-upload-pack',
        {
          method: 'POST',
          redirect: 'error',
          headers: {
            Accept: 'application/x-git-upload-pack-result',
            'Content-Type': 'application/x-git-upload-pack-request',
            Authorization: 'Basic ' + btoa('x-access-token:' + token),
          },
          body:
            line('want ' + head + ' ofs-delta no-progress shallow\n') +
            line('deepen 1\n') +
            '0000' +
            line('done\n'),
        },
      );
      if (
        res.status === 429 ||
        res.headers.has('retry-after') ||
        res.headers.get('x-ratelimit-remaining') === '0'
      ) {
        const retryAt = computeRetryAt(res);
        rateWindow.defer(retryAt);
        throw new SyncError('retry', 'GitHub API 限流，请稍后重试', {
          status: 429,
          retryAt,
        });
      }
      if (
        !res.ok ||
        !res.headers
          .get('content-type')
          ?.startsWith('application/x-git-upload-pack-result')
      ) {
        publish();
        return;
      }
      const data = await res.arrayBuffer();
      bytes = data.byteLength;
      selected = await selectShallowBlobs(data, head, entries);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      publish();
      return;
    }
    // Storage failures propagate. They must never trigger a second download.
    const files = [...selected];
    for (let at = 0; at < files.length; at += 96) {
      staged += await stage(new Map(files.slice(at, at + 96)));
      publish();
    }
    if (!files.length) publish();
  };
}
