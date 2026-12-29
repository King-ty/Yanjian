import { common } from '@kit.AbilityKit';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

async function copyParts(source: fs.File, target: fs.File, total: number): Promise<void> {
  fs.lseek(source.fd, 0);
  const buffer = new ArrayBuffer(256 * 1024);
  let bytes = 0;
  while (bytes < total) {
    const count = await fs.read(source.fd, buffer);
    if (count <= 0 || bytes + count > total) throw new Error('storage_unavailable');
    const written = await fs.write(target.fd, buffer, { length: count });
    if (written !== count) throw new Error('storage_unavailable');
    bytes += count;
  }
}

// The selected URI is an ephemeral grant. Keep it entirely inside the host.
export async function saveBackup(context: common.UIAbilityContext, name: string,
  content: string, active: () => boolean, source?: fs.File, total: number = 0): Promise<void> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,74}\.json$/.test(name) || (!source && !content) ||
    content.length > 5 * 1024 * 1024 || !active()) throw new Error('invalid_args');
  // A staged file already contains the UTF-8 bytes. On Harmony an empty
  // placeholder can yield no byte array from TextEncoder.encodeInto().
  let data: Uint8Array | undefined;
  if (!source) {
    data = new util.TextEncoder().encodeInto(content);
    if (!data || !data.byteLength || data.byteLength > 5 * 1024 * 1024) throw new Error('invalid_args');
  }
  const options = new picker.DocumentSaveOptions();
  options.newFileNames = [name];
  let uris: string[];
  try {
    uris = await new picker.DocumentViewPicker(context).save(options);
  } catch (_) {
    throw new Error('storage_unavailable');
  }
  if (!uris || uris.length === 0) throw new Error('cancelled');
  if (uris.length !== 1 || !uris[0] || !active()) throw new Error('storage_unavailable');
  try {
    const file = await fs.open(uris[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      if (source) {
        await copyParts(source, file, total);
      } else if (data) {
        const written = await fs.write(file.fd, data.buffer as ArrayBuffer);
        if (written !== data.byteLength) throw new Error('storage_unavailable');
      } else {
        throw new Error('storage_unavailable');
      }
      await fs.fsync(file.fd);
    } finally {
      await fs.close(file);
    }
  } catch (_) {
    throw new Error('storage_unavailable');
  }
}
