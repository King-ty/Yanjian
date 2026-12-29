import { SyncError } from './errors.ts';
import { computeRetryAt, type RateWindow } from './http-client.ts';
import { blobQuery, MAX_BLOBS } from './blob-query.ts';
import type { InitialReader } from './initial-download.ts';

type Payload = {
  data?: {
    repository?: Record<
      string,
      {
        oid?: string;
        isTruncated?: boolean;
        byteSize?: number;
        text?: string | null;
      } | null
    >;
  };
  errors?: Array<{ type?: string; message?: string; extensions?: { code?: string } }>;
};

export function graphReader(
  ownerRepo: string,
  post: (body: string) => Promise<Response>,
  gate?: RateWindow,
): InitialReader {
  const [owner, name] = ownerRepo.split('/');
  return async ({ entries, stage }) => {
    const rows = [...entries];
    let size = 32;
    const encoder = new TextEncoder();
    for (let at = 0; at < rows.length;) {
      const chunk = rows.slice(at, at + size);
      const variables = {
        owner,
        name,
        ...Object.fromEntries(chunk.map(([, oid], i) => ['oid' + i, oid])),
      };
      let response: Response, payload: Payload;
      try {
        response = await post(
          JSON.stringify({
            operationName: 'ReadBlobs',
            query: blobQuery(chunk.length),
            variables,
          }),
        );
        payload = (await response.json()) as Payload;
      } catch (error) {
        // Never turn throttling or lost authorization into a burst of REST reads.
        if (error instanceof SyncError) {
          if (
            error.kind === 'unauthorized' ||
            error.status === 403 ||
            error.status === 429 ||
            error.retryAt
          )
            throw error;
          if (error.status === 413 && size > 4) {
            size = Math.floor(size / 2);
            continue;
          }
        }
        return;
      }
      const files = new Map<string, string>();
      let bytes = 0;
      for (const [i, [path, sha]] of chunk.entries()) {
        const value = payload?.data?.repository?.['b' + i];
        if (
          !value ||
          value.oid !== sha ||
          value.isTruncated !== false ||
          typeof value.text !== 'string'
        )
          continue;
        const length = encoder.encode(value.text).length;
        if (value.byteSize !== length) continue;
        bytes += length;
        files.set(path, value.text);
      }
      const errors = Array.isArray(payload?.errors) ? payload.errors : [];
      const limited =
        response.headers.get('x-ratelimit-remaining') === '0' ||
        response.headers.has('retry-after') ||
        errors.some(
          (e) =>
            e?.type === 'RATE_LIMITED' ||
            e?.extensions?.code === 'RATE_LIMITED' ||
            /rate limit/i.test(e?.message || ''),
        );
      const deadline = limited ? computeRetryAt(response) : 0;
      if (limited) gate?.defer(deadline);
      // Preserve every valid object even if another alias in this response failed.
      const accepted = files.size ? await stage(files) : 0;
      if (limited)
        throw new SyncError('retry', 'GitHub API 限流，请稍后重试', {
          status: 429,
          retryAt: deadline,
        });
      if (!accepted) return;
      at += chunk.length;
      // Target roughly one MiB of UTF-8 per subsequent response. A damaged
      // response shrinks the next batch. Missing paths use the pinned REST path.
      size =
        accepted !== chunk.length
          ? Math.max(4, Math.floor(size / 2))
          : Math.max(
              1,
              Math.min(
                MAX_BLOBS,
                size * 2,
                Math.floor((1048576 * accepted) / Math.max(1, bytes)),
              ),
            );
    }
  };
}
