import { bytesToBase64, base64UrlToBytes } from '../utils/encoding.ts';

export const FORMAT = 'yanjian-data-v1';
export const MAX_ARCHIVE = 128 * 1024 * 1024;
export const MAX_FILES = 50_000;
export const FILES = ['interests.md', 'README.md', 'config/tasks.json'];
export const DIRS = ['data', 'records', 'inbox', '.checks'];

export interface ArchiveEntry {
  path: string;
  size: number;
  sha256: string;
  content: string;
}
export interface Archive {
  format: typeof FORMAT;
  files: ArchiveEntry[];
  sha256: string;
}
export function requireOk(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}
export function allowed(file: unknown): file is string {
  if (typeof file !== 'string' || file.length > 1024) return false;
  if (FILES.includes(file)) return true;
  const [folder, ...parts] = file.split('/');
  if (!DIRS.includes(folder) || !parts.length || parts.length > 32) return false;
  if (
    parts.some(
      (part) =>
        !part ||
        part.startsWith('.') ||
        /[. ]$/.test(part) ||
        /[\\:*?"<>|\x00-\x1f\x7f]/.test(part) ||
        /^(?:node_modules|aux|con|prn|nul|lpt\d|com\d)(?:\.|$)/i.test(part) ||
        /^(?:credentials?|private[-_]?key|api[-_]?key|secrets?|session[-_]?key|token|password|oauth|auth|env)(?:\.|$)/i.test(
          part,
        ),
    )
  )
    return false;
  if (folder === '.checks') return parts.length === 1 && file.endsWith('.json');
  if (folder === 'inbox') return file.endsWith('.json');
  return /\.(json|jsonl|md)$/.test(file);
}
export function validateNames(files: readonly { path: string }[]) {
  const names = new Set<string>();
  for (const { path: file } of files) {
    requireOk(allowed(file), 'Disallowed, absolute or unsafe path.');
    const key = file.normalize('NFC').toLowerCase();
    requireOk(!names.has(key), 'Duplicate or case-conflicting path.');
    names.add(key);
  }
  for (const name of names) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      requireOk(
        !names.has(parts.slice(0, i).join('/')),
        'Path conflicts with another file.',
      );
    }
  }
  requireOk(
    files.some((f) => f.path === 'data/desk.json'),
    'Missing data/desk.json.',
  );
}

export function manifestText(
  files: readonly Pick<ArchiveEntry, 'path' | 'size' | 'sha256'>[],
) {
  return JSON.stringify([FORMAT, ...files.map((f) => [f.path, f.size, f.sha256])]);
}
export function rejectCredentials(text: string) {
  requireOk(
    !/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"(?:client_secret|access_token|refresh_token|private_key|session_key|github_token|api_?key|zotero_?key|token|password)"\s*:\s*"[^"]+"/i.test(
      text,
    ),
    'Possible private credential in data. Inspect locally before backing up.',
  );
}

async function checksum(data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const sha = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(sha), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
}

export async function createArchive(
  rows: ReadonlyMap<string, string>,
): Promise<Archive> {
  requireOk(rows.size <= MAX_FILES, 'Too many files for a single backup.');
  const files: ArchiveEntry[] = [];
  let total = 0;
  for (const path of [...rows.keys()].sort()) {
    const text = rows.get(path)!;
    rejectCredentials(text);
    const data = new TextEncoder().encode(text);
    total += data.length;
    requireOk(total <= MAX_ARCHIVE / 2, 'Backup is too large.');
    files.push({
      path,
      size: data.length,
      sha256: await checksum(data),
      content: bytesToBase64(data),
    });
  }
  validateNames(files);
  return { format: FORMAT, files, sha256: await checksum(manifestText(files)) };
}

export async function verifyArchive(raw: unknown) {
  const archive = raw as Archive;
  requireOk(
    archive?.format === FORMAT &&
      Array.isArray(archive.files) &&
      archive.files.length <= MAX_FILES,
    'Invalid backup format.',
  );
  validateNames(archive.files);
  const files = new Map<string, string>();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let total = 0;
  for (const row of archive.files) {
    requireOk(
      typeof row.content === 'string' && row.content.length <= MAX_ARCHIVE,
      'Missing file contents.',
    );
    const data = base64UrlToBytes(row.content);
    total += data.byteLength;
    requireOk(
      total <= MAX_ARCHIVE / 2 &&
        row.content === bytesToBase64(data) &&
        row.size === data.byteLength &&
        row.sha256 === (await checksum(data)),
      'File size, encoding or checksum mismatch.',
    );
    const text = decoder.decode(data);
    rejectCredentials(text);
    files.set(row.path, text);
  }
  requireOk(
    (await checksum(manifestText(archive.files))) === archive.sha256,
    'Manifest checksum mismatch.',
  );
  return files;
}
