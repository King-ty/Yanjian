import { MAX_ARCHIVE } from '../../domain/backup-archive.ts';
import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';

const ONE_MESSAGE = 5 * 1024 * 1024;
const UNITS = 256 * 1024;
const saveTimeout = { timeoutMs: 5 * 60_000 };

// Split on code point boundaries. Only allocate a UTF-8 buffer for one part.
function* parts(text: string) {
  const encoder = new TextEncoder();
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + UNITS, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last < 0xdc00) end--;
    const piece = text.slice(offset, end);
    yield { piece, bytes: encoder.encode(piece).byteLength };
    offset = end;
  }
}

export async function exportMobileBackup(
  call: BridgeCallFn,
  filename: string,
  text: string,
  mimeType: string,
  uuid: () => string = () => crypto.randomUUID(),
) {
  if (text.length > MAX_ARCHIVE) throw new Error('Backup too large');
  let total = 0;
  for (const part of parts(text)) total += part.bytes;
  if (total > MAX_ARCHIVE) throw new Error('Backup too large');

  let transfer: string | undefined;
  try {
    if (total <= ONE_MESSAGE) {
      await call('exportText', { filename, content: text, mimeType }, saveTimeout);
      return;
    }
    // Omit both legacy fields. An older shell must never save an incomplete file.
    transfer = uuid();
    let offset = 0;
    for (const { piece, bytes } of parts(text)) {
      const ack = await call(
        'exportText',
        { phase: 'append', transfer, total, offset, piece },
        { timeoutMs: 40_000 },
      );
      offset += bytes;
      if ((ack as { received?: number } | null)?.received !== offset)
        throw Error('Backup transfer interrupted');
    }
    const result = await call(
      'exportText',
      { phase: 'save', transfer, total, exportName: filename },
      saveTimeout,
    );
    if ((result as { ok?: boolean } | null)?.ok !== true)
      throw Error('Backup export failed');
  } catch (error) {
    if (transfer) {
      // Native timeouts also discard abandoned parts if the page goes away.
      await call('exportText', { phase: 'abort', transfer }, { timeoutMs: 5000 }).catch(
        () => {},
      );
    }
    if (error instanceof MobileBridgeError && error.code === 'cancelled') return;
    throw error;
  }
}
