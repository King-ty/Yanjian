const DROP_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'spm',
  'ref_src',
  '_ga',
  '_gl',
]);

export function extractDoi(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  const s = url.trim();
  let candidate = '';
  try {
    const u = new URL(s);
    if (u.protocol.toLowerCase() === 'doi:') {
      candidate = s.replace(/^doi:\s*/i, '');
    } else if (
      u.hostname.toLowerCase() === 'doi.org' ||
      u.hostname.toLowerCase() === 'dx.doi.org'
    ) {
      candidate = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    } else {
      return '';
    }
  } catch {
    if (/^doi:\s*/i.test(s)) candidate = s.replace(/^doi:\s*/i, '');
    else return '';
  }
  const m = /10\.\d{4,9}\/[-._;()/:a-z0-9]+/i.exec(candidate);
  if (!m) return '';
  return m[0].toLowerCase().replace(/[.,;]+$/g, '');
}

function arxivCanonical(hostname: string, pathname: string): string {
  const h = hostname.replace(/^(?:www|export)\./, '');
  if (h !== 'arxiv.org') return '';
  const m =
    /^\/(?:abs|pdf|html)\/((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z]{2})?\/\d{7}))(?:v\d+)?(?:\.pdf)?\/?$/i.exec(
      pathname,
    );
  return m ? 'https://arxiv.org/abs/' + m[1].toLowerCase() : '';
}

export function canonicalizeUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return '';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  u.hash = '';
  u.username = '';
  u.password = '';
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const arx = arxivCanonical(host, u.pathname);
  if (arx) return arx;
  const params: Array<[string, string]> = [];
  for (const [k, v] of u.searchParams.entries()) {
    const kl = k.toLowerCase();
    if (kl.startsWith('utm_') || DROP_PARAMS.has(kl)) continue;
    params.push([k, v]);
  }
  params.sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0,
  );
  const q = params.length
    ? '?' +
      params
        .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
        .join('&')
    : '';
  const path = u.pathname.replace(/\/+$/, '');
  return 'https://' + host + path + q;
}

export function canonicalKeyFor({
  url = '',
  title = '',
}: { url?: unknown; title?: unknown } = {}): { key: string; strong: boolean } {
  const doi = extractDoi(url);
  if (doi) return { key: 'doi:' + doi, strong: true };
  const c = canonicalizeUrl(url);
  if (c) return { key: 'url:' + c, strong: true };
  const t =
    typeof title === 'string'
      ? title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
      : '';
  return { key: t ? 'title:' + t : '', strong: false };
}

export function buildRecordKeyIndex(
  entries: Array<{ id: string; url?: string; title?: string }> = [],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entries) {
    if (!e || !e.url) continue;
    const { key, strong } = canonicalKeyFor({ url: e.url, title: e.title });
    if (strong && key && !map.has(key)) map.set(key, e.id);
  }
  return map;
}

export interface DedupContext {
  entries?: Array<{ id: string; url?: string; title?: string }>;
  feedbackItems?: Array<{
    key?: string;
    id: string;
    reason?: string;
    url?: string;
    title?: string;
  }>;
  inboxItems?: Array<{
    id?: string;
    dedupKey?: string;
    status?: string;
    about?: string;
    reason?: string;
  }>;
}

export function checkCandidatesAgainst(
  inputItems: Array<{ url?: string; title?: string }>,
  { entries = [], feedbackItems = [], inboxItems = [] }: DedupContext = {},
) {
  const recordKeys = buildRecordKeyIndex(entries);
  const fbByKey = new Map<string, NonNullable<DedupContext['feedbackItems']>[number]>();
  for (const f of feedbackItems) {
    if (!f || !f.key) continue;
    if (!fbByKey.has(f.key)) fbByKey.set(f.key, f);
    const ck = canonicalKeyFor({ url: f.url || '', title: f.title || '' });
    if (ck.strong && !fbByKey.has(ck.key)) fbByKey.set(ck.key, f);
  }
  const inboxByKey = new Map<string, NonNullable<DedupContext['inboxItems']>[number]>();
  for (const it of inboxItems) {
    if (!it || !it.dedupKey) continue;
    if (!inboxByKey.has(it.dedupKey) || (!it.about && it.status === 'dismissed'))
      inboxByKey.set(it.dedupKey, it);
  }
  return inputItems.map((raw) => {
    const url = typeof raw.url === 'string' ? raw.url : '';
    const title = typeof raw.title === 'string' ? raw.title : '';
    const { key, strong } = canonicalKeyFor({ url, title });
    if (!strong) return { url, title, key, strong, status: 'new' };
    if (recordKeys.has(key))
      return {
        url,
        title,
        key,
        strong,
        status: 'accepted',
        existingId: recordKeys.get(key),
      };
    const decision = inboxByKey.get(key);
    if (decision?.status === 'dismissed' && !decision.about)
      return {
        url,
        title,
        key,
        strong,
        status: 'dismissed',
        existingId: decision.id,
        reason: decision.reason || '',
      };
    if (fbByKey.has(key)) {
      const f = fbByKey.get(key)!;
      return {
        url,
        title,
        key,
        strong,
        status: 'dismissed',
        existingId: f.id,
        reason: f.reason || '',
      };
    }
    if (inboxByKey.has(key)) {
      const it = inboxByKey.get(key)!;
      return {
        url,
        title,
        key,
        strong,
        status: 'inbox',
        existingId: it.id,
        itemStatus: it.status || 'pending',
      };
    }
    return { url, title, key, strong, status: 'new' };
  });
}
