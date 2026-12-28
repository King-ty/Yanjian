import { rememberReview, reviewUndoActions } from './undo-actions.ts';
import { changeReviewGroup } from './review-actions.ts';
import type { LocalStore, WorkspaceTx } from './platform/types.ts';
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
import type { ReviewStats } from './domain/stats.ts';
import { buildRecordKeyIndex, canonicalKeyFor } from './domain/dedup.ts';

export interface ActionDeps {
  store: LocalStore;
  prepareRecord?: (tx: WorkspaceTx, record: RecordEntry) => void;
  onUndoNotice?: (text: string) => void;
  onCreated?: (record: RecordEntry) => void;
  onLocalEdit?: () => void;
  now?: () => Date;
  deviceId?: string;
}

function acceptedRecord(
  state: WorkspaceState,
  item: { id: string; about?: string },
  url: string,
): RecordEntry | undefined {
  if (Object.hasOwn(state.records, item.id)) return state.records[item.id];
  if (item.about) return;
  const { key, strong } = canonicalKeyFor({ url });
  if (!strong) return;
  const id = buildRecordKeyIndex(Object.values(state.records)).get(key);
  return id ? state.records[id] : undefined;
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
    ...reviewUndoActions(deps.store, nowIso, deviceId, notify, deps.onUndoNotice),
    async dismiss(cid: string, reason = '', label = '') {
      if (!idOK(cid)) throw new Error('Invalid candidate id');
      const cleanReason = reason.trim().slice(0, REASON_MAX_LEN);
      await changeReviewGroup(deps.store, cid, (tx, members) => {
        const at = nowIso();
        for (const id of members)
          tx.putDecision(id, {
            status: 'dismissed',
            reason: cleanReason,
            at,
            deviceId,
          });
        rememberReview(
          tx,
          tx.original.state.decisions[cid] ? 'reason' : 'dismiss',
          label || cid,
          members,
        );
      });
      notify();
    },

    async setReason(cid: string, reason: string) {
      await this.dismiss(cid, reason);
    },

    async restore(cid: string, label = '') {
      await changeReviewGroup(deps.store, cid, (tx, members) => {
        for (const id of members) tx.deleteDecision(id);
        rememberReview(tx, 'restore', label || cid, members);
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
      let id = item.id;
      let changed = false;
      let created: RecordEntry | undefined;
      await changeReviewGroup(deps.store, item.id, (tx, members) => {
        const snap = tx.state;
        const existing = acceptedRecord(snap, item, overrides.url ?? item.url);
        // An explicit, distinct kind can still create a separate reading note.
        // It can never change the kind or contents of an existing ID.
        if (
          existing &&
          (existing.id === item.id ||
            !overrides.kind ||
            overrides.kind === existing.kind ||
            overrides.kind === (item.category === '论文' ? 'paper' : 'note'))
        ) {
          id = existing.id;
        } else {
          const kind: RecordKind =
            overrides.kind || (item.category === '论文' ? 'paper' : 'note');
          const rawLinks =
            overrides.links ??
            (item.about && snap.records[item.about]?.kind === 'question'
              ? [item.about]
              : []);
          const record: RecordEntry = {
            id,
            kind,
            title: (overrides.title ?? item.title).trim(),
            topic: (overrides.topic ?? item.topic).trim(),
            url: overrides.url ?? item.url,
            starred: overrides.starred ?? false,
            updatedAt: nowIso(),
            links: validLinksFor(snap, rawLinks, id),
            body: overrides.body ?? item.body,
          };
          if (!validRecord(record))
            throw new Error('收录字段不合法，请检查标题、URL 和正文长度');
          tx.deleteTombstone(id);
          tx.putRecord(record);
          deps.prepareRecord?.(tx, record);
          created = record;
          changed = true;
        }
        for (const member of members)
          if (snap.decisions[member]) {
            tx.deleteDecision(member);
            changed = true;
          }
        if (changed)
          rememberReview(tx, 'accept', created?.title ?? item.title, members, id);
      });
      if (changed) notify();
      if (created) deps.onCreated?.(created);
      return id;
    },

    async appendPerspective(item: CandidateItem, text: string): Promise<boolean> {
      const content = text.trim();
      if (!content) throw new Error('追加内容不能为空');
      let changed = false;
      await deps.store.transact((tx) => {
        const current = acceptedRecord(tx.state, item, item.url);
        if (!current || current.id !== item.recordId)
          throw new Error('正式记录已变化，请重新打开候选');
        const source = (item.source || item.task).replace(/[\r\n]+/g, ' ');
        const block = '### ' + source + ' · ' + item.date + '\n\n' + content;
        if (('\n\n' + current.body + '\n\n').includes('\n\n' + block + '\n\n')) return;
        const body = current.body ? current.body + '\n\n' + block : block;
        const next = { ...current, body, updatedAt: nowIso() };
        if (!validRecord(next)) throw new Error('追加后正文长度超出上限');
        tx.putRecord(next);
        rememberReview(tx, 'append', next.title, [], next.id);
        changed = true;
      });
      if (changed) notify();
      return changed;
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
      const { computeReviewStats } = await import('./domain/stats.ts');
      return computeReviewStats(
        deps.store.getSnapshot().state,
        days,
        deps.now ? deps.now() : new Date(),
      );
    },
  };
}
