import type { LocalStore } from '../platform/types.ts';
import type { CredentialPort } from '../platform/credentials.ts';
import type { IntegrationsData, ObsidianConfig, RecordEntry } from '../domain/types.ts';
import {
  pushRecordToZotero,
  pushRecordToObsidian,
  listZoteroCollections,
  findExistingZoteroItem,
} from '../external-push.ts';
import { toErrorMessage } from '../utils/error.ts';
import type { ExternalNotice, ZoteroCollection } from './types.ts';
import type { createActions } from '../usecases.ts';

type Actions = ReturnType<typeof createActions>;

export function createExternalServices(deps: {
  store: LocalStore;
  credentials: CredentialPort;
  fetchImpl: typeof fetch;
  getGithubToken: () => string;
  getOwnerRepo: () => string;
  actions: Actions;
  onChange: () => void;
  onNotice: (n: ExternalNotice) => void;
}) {
  let pendingExternal: Record<string, boolean> = {};

  function setPending(key: string, val: boolean) {
    pendingExternal = { ...pendingExternal, [key]: val };
    deps.onChange();
  }

  return {
    getPendingSnapshot(): Record<string, boolean> {
      return { ...pendingExternal };
    },

    hasSlotToken(slot: 'zotero' | 'obsidianVault'): boolean {
      return !!deps.credentials.read(slot).token;
    },

    async saveZoteroCredentials(opts: {
      userId: string;
      apiKey: string;
      collectionKey?: string;
      autoPush?: boolean;
      remembered: boolean;
    }): Promise<ZoteroCollection[]> {
      const collections = await listZoteroCollections(
        deps.fetchImpl,
        opts.userId.trim(),
        opts.apiKey.trim(),
      );
      deps.credentials.save('zotero', {
        token: opts.apiKey.trim(),
        remembered: opts.remembered,
      });
      const next: IntegrationsData = {
        ...deps.store.getSnapshot().state.integrations,
        zotero: {
          userId: opts.userId.trim(),
          collectionKey: (opts.collectionKey || '').trim(),
          ...(opts.autoPush !== undefined ? { autoPush: opts.autoPush } : {}),
        },
      };
      await deps.actions.saveIntegrations(next);
      deps.onChange();
      return collections;
    },

    async fetchZoteroCollectionsList(): Promise<ZoteroCollection[]> {
      const zCfg = deps.store.getSnapshot().state.integrations.zotero;
      const key = deps.credentials.read('zotero').token;
      if (!zCfg?.userId || !key)
        throw new Error('请先验证并保存 Zotero 用户 ID 与 API Key');
      return listZoteroCollections(deps.fetchImpl, zCfg.userId, key);
    },

    async setZoteroCollectionKey(collectionKey: string): Promise<void> {
      if (collectionKey && !/^[A-Z0-9]{8}$/.test(collectionKey)) {
        throw new Error('收藏夹 Key 格式不正确');
      }
      const zCfg = deps.store.getSnapshot().state.integrations.zotero;
      if (!zCfg) throw new Error('请先配置 Zotero');
      await deps.actions.saveIntegrations({
        ...deps.store.getSnapshot().state.integrations,
        zotero: { ...zCfg, collectionKey },
      });
    },

    async setZoteroAutoPush(autoPush: boolean): Promise<void> {
      const zCfg = deps.store.getSnapshot().state.integrations.zotero;
      await deps.actions.saveIntegrations({
        ...deps.store.getSnapshot().state.integrations,
        zotero: {
          userId: zCfg?.userId || '',
          collectionKey: zCfg?.collectionKey || '',
          autoPush,
        },
      });
    },

    clearZoteroKey() {
      deps.credentials.clear('zotero');
      deps.onChange();
    },

    saveObsidianConfig(cfg: ObsidianConfig, vaultToken: string, remembered: boolean) {
      if (vaultToken) {
        deps.credentials.save('obsidianVault', {
          token: vaultToken.trim(),
          remembered,
        });
      }
      return deps.actions.saveIntegrations({
        ...deps.store.getSnapshot().state.integrations,
        obsidian: cfg,
      });
    },

    async findZoteroMatch(item: { url: string; title: string }) {
      const zCfg = deps.store.getSnapshot().state.integrations.zotero;
      const key = deps.credentials.read('zotero').token;
      if (!zCfg?.userId || !key || !item.url) return null;
      return findExistingZoteroItem(
        deps.fetchImpl,
        zCfg.userId,
        key,
        item.url,
        item.title,
      );
    },

    async pushZotero(record: RecordEntry): Promise<void> {
      const pushKey = 'zotero:' + record.id;
      if (pendingExternal[pushKey]) return;
      setPending(pushKey, true);
      try {
        const zCfg = deps.store.getSnapshot().state.integrations.zotero;
        const apiKey = deps.credentials.read('zotero').token;
        if (!zCfg?.userId || !apiKey)
          throw new Error('请先在「设置」中配置 Zotero 用户 ID 与 API Key');
        const links = deps.store.getSnapshot().state.integrations.links || {};
        const res = await pushRecordToZotero({
          fetchImpl: deps.fetchImpl,
          userId: zCfg.userId,
          apiKey,
          collectionKey: zCfg.collectionKey,
          existingKey: links[record.id]?.zotero?.key,
          record,
          writeToken: crypto.randomUUID(),
        });
        const next: IntegrationsData = {
          ...deps.store.getSnapshot().state.integrations,
          links: {
            ...deps.store.getSnapshot().state.integrations.links,
            [record.id]: {
              ...links[record.id],
              zotero: { key: res.key },
            },
          },
        };
        await deps.actions.saveIntegrations(next);
        deps.onNotice({
          kind: 'ok',
          text: `已${res.status === 'linked' ? '关联' : res.status === 'updated' ? '更新' : '推送到'} Zotero：${record.title}`,
          id: Date.now(),
        });
      } catch (e) {
        deps.onNotice({
          kind: 'err',
          text: 'Zotero：' + toErrorMessage(e),
          id: Date.now(),
        });
      } finally {
        setPending(pushKey, false);
      }
    },

    async pushObsidian(record: RecordEntry): Promise<void> {
      const pushKey = 'obsidian:' + record.id;
      if (pendingExternal[pushKey]) return;
      setPending(pushKey, true);
      try {
        const obCfg = deps.store.getSnapshot().state.integrations.obsidian;
        if (!obCfg) throw new Error('请先在「设置」中配置 Obsidian vault 仓库');
        const vaultToken =
          deps.credentials.read('obsidianVault').token ||
          (obCfg.repo === deps.getOwnerRepo() ? deps.getGithubToken() : '');
        if (!vaultToken)
          throw new Error(
            '请配置 vault 专用 Fine-grained Token（或同仓库时提供 GitHub Token）',
          );
        const questionTitles: Record<string, string> = {};
        for (const r of Object.values(deps.store.getSnapshot().state.records)) {
          if (r.kind === 'question') questionTitles[r.id] = r.title;
        }
        const links = deps.store.getSnapshot().state.integrations.links || {};
        const res = await pushRecordToObsidian({
          fetchImpl: deps.fetchImpl,
          config: obCfg,
          vaultToken,
          record,
          questionTitles,
          existingPath: links[record.id]?.obsidian?.path,
        });
        const next: IntegrationsData = {
          ...deps.store.getSnapshot().state.integrations,
          links: {
            ...deps.store.getSnapshot().state.integrations.links,
            [record.id]: {
              ...links[record.id],
              obsidian: { path: res.path, vault: obCfg.vault },
            },
          },
        };
        await deps.actions.saveIntegrations(next);
        deps.onNotice({
          kind: 'ok',
          text: `Obsidian ${res.status === 'created' ? '已创建' : res.status === 'updated' ? '已更新' : '无变化'}（点击打开笔记）`,
          deepLink: res.deepLink,
          id: Date.now(),
        });
      } catch (e) {
        deps.onNotice({
          kind: 'err',
          text: 'Obsidian：' + toErrorMessage(e),
          id: Date.now(),
        });
      } finally {
        setPending(pushKey, false);
      }
    },
  };
}
