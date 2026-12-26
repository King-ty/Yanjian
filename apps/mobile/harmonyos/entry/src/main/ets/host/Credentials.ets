import { asset } from '@kit.AssetStoreKit';
import { util } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';

export interface StoredCred {
  token: string;
  remembered: boolean;
  generation: string;
  expiresAt?: number;
}

const VALID_SLOTS: string[] = ['github', 'zotero', 'obsidianVault'];
const enc = new util.TextEncoder();

function aliasOf(slot: string): Uint8Array {
  if (VALID_SLOTS.indexOf(slot) < 0) throw new Error('invalid_args');
  return enc.encodeInto('yanjian.cred.v1.' + slot);
}

function readOne(slot: string): StoredCred | null {
  const query: asset.AssetMap = new Map();
  query.set(asset.Tag.ALIAS, aliasOf(slot));
  query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
  try {
    const rows = asset.querySync(query);
    if (!rows.length) return null;
    const bytes = rows[0].get(asset.Tag.SECRET) as Uint8Array;
    const parsed = JSON.parse(util.TextDecoder.create('utf-8').decodeToString(bytes)) as StoredCred;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token) return null;
    const out: StoredCred = {
      token: parsed.token,
      remembered: true,
      generation: typeof parsed.generation === 'string' && parsed.generation ? parsed.generation : 'native',
    };
    if (typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)) out.expiresAt = parsed.expiresAt;
    return out;
  } catch (error) {
    if ((error as BusinessError).code === asset.ErrorCode.NOT_FOUND) return null;
    throw new Error('storage_unavailable');
  }
}

export function readAllCreds(): Record<string, StoredCred | null> {
  const out: Record<string, StoredCred | null> = {};
  for (const slot of VALID_SLOTS) out[slot] = readOne(slot);
  return out;
}

export function writeCred(slot: string, value: StoredCred): void {
  if (VALID_SLOTS.indexOf(slot) < 0 || !value || typeof value.token !== 'string') throw new Error('invalid_args');
  if (!value.token || value.remembered === false) {
    removeCred(slot);
    return;
  }
  const attrs: asset.AssetMap = new Map();
  attrs.set(asset.Tag.ALIAS, aliasOf(slot));
  const clean: StoredCred = { token: value.token, remembered: true, generation: value.generation || 'native' };
  if (typeof value.expiresAt === 'number') clean.expiresAt = value.expiresAt;
  const bytes = enc.encodeInto(JSON.stringify(clean));
  if (bytes.byteLength > 4096) throw new Error('invalid_args');
  attrs.set(asset.Tag.SECRET, bytes);
  attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED);
  attrs.set(asset.Tag.SYNC_TYPE, asset.SyncType.NEVER);
  attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
  try {
    removeCred(slot);
    asset.addSync(attrs);
  } catch (_) {
    throw new Error('storage_unavailable');
  }
}

export function removeCred(slot: string): void {
  if (VALID_SLOTS.indexOf(slot) < 0) throw new Error('invalid_args');
  const attrs: asset.AssetMap = new Map();
  attrs.set(asset.Tag.ALIAS, aliasOf(slot));
  try {
    asset.removeSync(attrs);
  } catch (error) {
    if ((error as BusinessError).code === asset.ErrorCode.NOT_FOUND) return;
    throw new Error('storage_unavailable');
  }
}
