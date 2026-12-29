import { common } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

const MIB = 1024 * 1024;

// Keep the staging file open but unlink it before writing. The OS releases it
// even on process death. Only a complete transfer can reach DocumentViewPicker.
export class BackupParts {
  private file: fs.File | null = null;
  private transfer: string = '';
  private received: number = 0;
  private total: number = 0;
  private timer: number = -1;
  private deadline: number = 0;

  clear(): void {
    clearTimeout(this.timer);
    if (this.file) {
      try { fs.closeSync(this.file); } catch (_) {}
    }
    this.file = null;
    this.transfer = '';
    this.received = 0;
    this.total = 0;
  }

  abort(id: string): void {
    if (this.transfer === id) this.clear();
  }

  async append(context: common.UIAbilityContext, id: string, total: number, offset: number,
    piece: string): Promise<number> {
    if (this.file && Date.now() >= this.deadline) this.clear();
    if (!/^[a-fA-F0-9-]{36}$/.test(id) || !Number.isSafeInteger(total) ||
      total <= 5 * MIB || total > 128 * MIB || offset !== this.received ||
      !piece || piece.length > MIB || (this.file && (this.transfer !== id || this.total !== total))) {
      throw new Error('invalid_args');
    }
    const data = new util.TextEncoder().encodeInto(piece);
    if (data.byteLength > MIB || offset + data.byteLength > total) throw new Error('invalid_args');
    clearTimeout(this.timer);
    try {
      if (!this.file) {
        const path = context.cacheDir + '/backup-' + util.generateRandomUUID() + '.tmp';
        this.file = await fs.open(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
        await fs.unlink(path);
        this.transfer = id;
        this.total = total;
      }
      const written = await fs.write(this.file.fd, data.buffer as ArrayBuffer);
      if (written !== data.byteLength) throw new Error('storage_unavailable');
      this.received += written;
      this.deadline = Date.now() + 90000;
      this.timer = setTimeout((): void => { this.clear(); }, 90000);
      return this.received;
    } catch (_) {
      this.clear();
      throw new Error('storage_unavailable');
    }
  }

  take(id: string, length: number): fs.File {
    if (!this.file || this.transfer !== id || this.total !== length ||
      this.received !== length || Date.now() >= this.deadline) throw new Error('invalid_args');
    const result = this.file;
    this.file = null;
    this.clear();
    return result;
  }
}
