// Canonical source identity for cross-day / cross-agent deduplication.
// Only strong keys (canonical URL or DOI) trigger strong deduplication.

const DROP_PARAMS = new Set(['fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'spm', 'ref_src', '_ga', '_gl']);

export function extractDoi(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  const s = url.trim();
  let candidate = '';
  try {
    const u = new URL(s);
    if (u.hostname.toLowerCase() === 'doi.org' || u.hostname.toLowerCase() === 'dx.doi.org') {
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

function arxivCanonical(hostname, pathname) {
  const h = hostname.replace(/^(?:www|export)\./, '');
  if (h !== 'arxiv.org') return '';
  const m = /^\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z]{2})?\/\d{7}))(?:v\d+)?(?:\.pdf)?$/i.exec(pathname);
  return m ? 'https://arxiv.org/abs/' + m[1].toLowerCase() : '';
}

export function canonicalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let u;
  try { u = new URL(raw.trim()); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  u.hash = '';
  u.username = '';
  u.password = '';
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const arx = arxivCanonical(host, u.pathname);
  if (arx) return arx;
  const params = [];
  for (const [k, v] of u.searchParams.entries()) {
    const kl = k.toLowerCase();
    if (kl.startsWith('utm_') || DROP_PARAMS.has(kl)) continue;
    params.push([k, v]);
  }
  params.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
  const q = params.length
    ? '?' + params.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&')
    : '';
  let path = u.pathname.replace(/\/+$/, '');
  if (path === '') path = '';
  return 'https://' + host + path + q;
}

export function canonicalKeyFor({url = '', title = ''} = {}) {
  const doi = extractDoi(url);
  if (doi) return {key: 'doi:' + doi, strong: true};
  const c = canonicalizeUrl(url);
  if (c) return {key: 'url:' + c, strong: true};
  const t = typeof title === 'string' ? title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() : '';
  return {key: t ? 'title:' + t : '', strong: false};
}

export function buildRecordKeyIndex(entries = []) {
  const map = new Map();
  for (const e of entries) {
    if (!e || !e.url) continue;
    const {key, strong} = canonicalKeyFor({url: e.url, title: e.title});
    if (strong && key && !map.has(key)) map.set(key, e.id);
  }
  return map;
}

// Pre-submission source check against formal library, dismissed feedback and inbox items.
// Only strong URL/DOI keys block; URL-less title keys are marked strong:false and never auto-blocked.
export function checkCandidatesAgainst(inputItems, {entries = [], feedbackItems = [], inboxItems = []} = {}) {
  const recordKeys = buildRecordKeyIndex(entries);
  const fbByKey = new Map();
  for (const f of feedbackItems) if (f.key && !fbByKey.has(f.key)) fbByKey.set(f.key, f);
  const inboxByKey = new Map();
  for (const it of inboxItems) {
    if (!it || !it.dedupKey) continue;
    if (!inboxByKey.has(it.dedupKey)) inboxByKey.set(it.dedupKey, it);
  }
  return inputItems.map(raw => {
    const url = typeof raw.url === 'string' ? raw.url : '';
    const title = typeof raw.title === 'string' ? raw.title : '';
    const {key, strong} = canonicalKeyFor({url, title});
    if (!strong) return {url, title, key, strong, status: 'new'};
    if (recordKeys.has(key)) return {url, title, key, strong, status: 'accepted', existingId: recordKeys.get(key)};
    if (fbByKey.has(key)) {
      const f = fbByKey.get(key);
      return {url, title, key, strong, status: 'dismissed', existingId: f.id, reason: f.reason || ''};
    }
    if (inboxByKey.has(key)) {
      const it = inboxByKey.get(key);
      return {url, title, key, strong, status: 'inbox', existingId: it.id, itemStatus: it.status || 'pending'};
    }
    return {url, title, key, strong, status: 'new'};
  });
}
