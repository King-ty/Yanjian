import type { LocalStore } from './platform/types.ts';
import { validRecord, idOK } from './domain/records.ts';
import { REASON_MAX_LEN } from './domain/feedback.ts';
import { validIntegrationsData } from './domain/integrations.ts';
import type { WorkspaceState } from './domain/workspace.ts';
import type {
  CandidateItem,
  ConflictResolution,
  Decision,
  IntegrationsData,
  RecordEntry,
  RecordKind,
  Tombstone,
} from './domain/types.ts';
import { projectFeed, type ProjectedFeed } from './domain/projection.ts';
import { computeReviewStats, type ReviewStats } from './domain/stats.ts';
import { buildRecordKeyIndex, canonicalKeyFor } from './domain/dedup.ts';

export interface ActionDeps {
  store: LocalStore;
  onLocalEdit?: () => void;
  now?: () => Date;
  deviceId?: string;
}

export function createActions(deps: ActionDeps) {
  const nowIso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const deviceId = deps.deviceId || 'local-device';
  const notify = () => deps.onLocalEdit?.();

  function validLinksFor(
    state: WorkspaceState,
    links: string[],
    selfId: string,
  ): string[] {
    if (!Array.isArray(links) || links.length > 32)
      throw new Error('关联问题数量超出上限（最多 32 个）');
    const unique = [...new Set(links)];
    for (const id of unique) {
      if (!idOK(id) || id === selfId) throw new Error('关联 ID 无效或指向自身');
      if (state.records[id]?.kind !== 'question') {
        throw new Error('关联目标必须是已收录的研究问题（question）');
      }
    }
    return unique;
  }

  return {
    async dismiss(cid: string, reason = '') {
      if (!idOK(cid)) throw new Error('Invalid candidate id');
      const cleanReason = reason.trim().slice(0, REASON_MAX_LEN);
      await deps.store.transact((tx) => {
        tx.putDecision(cid, {
          status: 'dismissed',
          reason: cleanReason,
          at: nowIso(),
          deviceId,
        });
      });
      notify();
    },

    async setReason(cid: string, reason: string) {
      await this.dismiss(cid, reason);
    },

    async restore(cid: string) {
      await deps.store.transact((tx) => {
        tx.deleteDecision(cid);
      });
      notify();
    },

    async accept(
      item: Pick<
        CandidateItem,
        'id' | 'category' | 'title' | 'topic' | 'url' | 'body'
      > & {
        about?: string;
        dedupKey?: string;
      },
      overrides: Partial<
        Pick<
          RecordEntry,
          'kind' | 'title' | 'topic' | 'url' | 'body' | 'links' | 'starred'
        >
      > = {},
    ): Promise<string> {
      const snap = deps.store.getSnapshot().state;
      const kind: RecordKind =
        overrides.kind || (item.category === '论文' ? 'paper' : 'note');
      const rawLinks =
        overrides.links !== undefined
          ? overrides.links
          : item.about && snap.records[item.about]?.kind === 'question'
            ? [item.about]
            : [];
      const links = validLinksFor(snap, rawLinks, item.id);
      const record: RecordEntry = {
        id: item.id,
        kind,
        title: (overrides.title ?? item.title).trim(),
        topic: (overrides.topic ?? item.topic).trim(),
        url: overrides.url ?? item.url,
        starred: overrides.starred ?? false,
        updatedAt: nowIso(),
        links,
        body: overrides.body ?? item.body,
      };
      if (!validRecord(record))
        throw new Error('收录字段不合法，请检查标题、URL 和正文长度');

      if (!item.about) {
        const { key, strong } = canonicalKeyFor({
          url: record.url,
          title: record.title,
        });
        const existingId = strong
          ? buildRecordKeyIndex(Object.values(snap.records)).get(key)
          : undefined;
        if (existingId && existingId !== item.id) {
          const existing = snap.records[existingId];
          if (!overrides.kind || overrides.kind === existing?.kind) {
            await deps.store.transact((tx) => tx.deleteDecision(item.id));
            notify();
            return existingId;
          }
        }
      }

      await deps.store.transact((tx) => {
        tx.deleteTombstone(record.id);
        tx.putRecord(record);
        tx.deleteDecision(item.id);
      });
      notify();
      return record.id;
    },

    async saveRecord(entry: RecordEntry) {
      const snap = deps.store.getSnapshot().state;
      const existing = snap.records[entry.id];
      if (existing && existing.kind !== entry.kind) {
        throw new Error('正式库记录的类型（kind）创建后不可修改');
      }
      const clean: RecordEntry = {
        ...entry,
        title: entry.title.trim(),
        topic: entry.topic.trim(),
        links: validLinksFor(snap, entry.links, entry.id),
        updatedAt: nowIso(),
      };
      if (!validRecord(clean)) throw new Error('记录字段不合法');
      await deps.store.transact((tx) => {
        tx.deleteTombstone(clean.id);
        tx.putRecord(clean);
        tx.deleteDecision(clean.id);
      });
      notify();
    },

    async toggleStar(id: string) {
      const rec = deps.store.getSnapshot().state.records[id];
      if (!rec) throw new Error('记录不存在');
      const next = { ...rec, starred: !rec.starred, updatedAt: nowIso() };
      await deps.store.transact((tx) => tx.putRecord(next));
      notify();
    },

    async deleteRecord(id: string) {
      const snap = deps.store.getSnapshot().state;
      const rec = snap.records[id];
      if (!rec) return;
      await deps.store.transact(
        (tx) => {
          tx.deleteRecord(id);
          tx.putTombstone({ id, kind: rec.kind, deletedAt: nowIso(), deviceId });
          // Maintain referential integrity of links (links may only point to live questions).
          for (const other of Object.values(snap.records)) {
            if (other.id !== id && other.links.includes(id)) {
              tx.putRecord({
                ...other,
                links: other.links.filter((x) => x !== id),
                updatedAt: nowIso(),
              });
            }
          }
        },
        { forceBackup: true, reason: 'before-delete:' + id },
      );
      notify();
    },

    async listDeletedRecords(): Promise<
      Array<{ tombstone: Tombstone; record: RecordEntry | null }>
    > {
      const state = deps.store.getSnapshot().state;
      const deletedTombs = Object.values(state.tombstones)
        .filter((t) => !state.records[t.id])
        .sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
      if (!deletedTombs.length) return [];
      const backups = await deps.store.listBackups();
      const contentById = new Map<string, RecordEntry>();
      for (const b of backups) {
        const snapState = await deps.store.readBackup(b.id);
        if (!snapState) continue;
        for (const t of deletedTombs) {
          if (!contentById.has(t.id) && snapState.records[t.id]) {
            contentById.set(t.id, snapState.records[t.id]!);
          }
        }
      }
      return deletedTombs.map((t) => ({
        tombstone: t,
        record: contentById.get(t.id) || null,
      }));
    },

    async restoreDeletedRecord(id: string): Promise<boolean> {
      const deleted = (await this.listDeletedRecords()).find(
        (d) => d.tombstone.id === id,
      );
      if (!deleted || !deleted.record) return false;
      const rec = deleted.record;
      await deps.store.transact((tx) => {
        const liveLinks = rec.links.filter(
          (l) => tx.state.records[l]?.kind === 'question' && l !== rec.id,
        );
        tx.deleteTombstone(id);
        tx.putRecord({
          ...rec,
          links: [...new Set(liveLinks)].slice(0, 32),
          updatedAt: nowIso(),
        });
      });
      notify();
      return true;
    },

    async saveIntegrations(next: IntegrationsData) {
      if (!validIntegrationsData(next)) throw new Error('集成配置字段格式不正确');
      await deps.store.transact((tx) => tx.setIntegrations(next));
      notify();
    },

    async saveInterests(markdown: string) {
      if (typeof markdown !== 'string' || markdown.length > 256 * 1024) {
        throw new Error('interests.md 内容过长');
      }
      await deps.store.transact((tx) => tx.setInterests(markdown));
      notify();
    },

    async resolveConflict(conflictId: string, choice: ConflictResolution) {
      const snap = deps.store.getSnapshot();
      const conflict = snap.conflicts.find((c) => c.id === conflictId);
      if (!conflict) return;

      await deps.store.transact((tx) => {
        tx.setConflicts(snap.conflicts.filter((c) => c.id !== conflictId));
        switch (conflict.collection) {
          case 'records': {
            const chosen: RecordEntry | null =
              choice === 'local'
                ? conflict.local
                : choice === 'remote'
                  ? conflict.remote
                  : 'record' in choice
                    ? choice.record
                    : null;
            if (chosen) {
              const cleanRec: RecordEntry = {
                ...chosen,
                links: [
                  ...new Set(
                    chosen.links.filter(
                      (l) =>
                        tx.state.records[l]?.kind === 'question' && l !== chosen.id,
                    ),
                  ),
                ].slice(0, 32),
                updatedAt: nowIso(),
              };
              if (!validRecord(cleanRec))
                throw new Error(
                  '合并后的记录字段不合法（请检查标题非空、字段长度与正文不超过 30000 字）',
                );
              tx.deleteTombstone(cleanRec.id);
              tx.putRecord(cleanRec);
            } else {
              const id = conflict.entityId;
              const kind = conflict.base?.kind || conflict.remote?.kind || 'note';
              tx.deleteRecord(id);
              tx.putTombstone({ id, kind, deletedAt: nowIso(), deviceId });
            }
            break;
          }
          case 'decisions': {
            const chosen: Decision | null =
              choice === 'local'
                ? conflict.local
                : choice === 'remote'
                  ? conflict.remote
                  : 'decision' in choice
                    ? choice.decision
                    : null;
            if (chosen) tx.putDecision(conflict.entityId, chosen);
            else tx.deleteDecision(conflict.entityId);
            break;
          }
          case 'aliases': {
            const v =
              choice === 'local'
                ? conflict.local
                : choice === 'remote'
                  ? conflict.remote
                  : null;
            const next = { ...tx.state.aliases };
            if (v !== null) next[conflict.entityId] = v;
            else delete next[conflict.entityId];
            tx.setAliases(next);
            break;
          }
          case 'preferences': {
            const v =
              choice === 'local'
                ? conflict.local
                : choice === 'remote'
                  ? conflict.remote
                  : conflict.base;
            tx.setInterests(v ?? '# Reading interests\n');
            break;
          }
          default:
            throw new Error('该类型冲突请直接选择本机或远端版本');
        }
      });
      notify();
    },

    async project(): Promise<ProjectedFeed> {
      return projectFeed(deps.store.getSnapshot().state);
    },

    async reviewStats(days: number | null = 14): Promise<ReviewStats> {
      return computeReviewStats(
        deps.store.getSnapshot().state,
        days,
        deps.now ? deps.now() : new Date(),
      );
    },
  };
}
