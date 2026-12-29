import { common } from '@kit.AbilityKit';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

// The selected URI is an ephemeral grant. Keep it entirely inside the host.
export async function saveBackup(context: common.UIAbilityContext, name: string,
  content: string, active: () => boolean): Promise<void> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,74}\.json$/.test(name) || !content ||
    content.length > 5 * 1024 * 1024 || !active()) throw new Error('invalid_args');
  const data = new util.TextEncoder().encodeInto(content);
  if (data.byteLength > 5 * 1024 * 1024) throw new Error('invalid_args');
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
      const written = await fs.write(file.fd, data.buffer as ArrayBuffer);
      if (written !== data.byteLength) throw new Error('storage_unavailable');
      await fs.fsync(file.fd);
    } finally {
      await fs.close(file);
    }
  } catch (_) {
    throw new Error('storage_unavailable');
  }
}
