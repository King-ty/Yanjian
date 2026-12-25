import type { RecordEntry, Conflict, Decision } from '../domain/types.ts';
import { canonical, type WorkspaceState } from '../domain/workspace.ts';

interface FieldMerge<T> {
  value: T | undefined;
  ok: boolean;
}

function mergeSimple<T>(
  b: T | undefined,
  l: T | undefined,
  r: T | undefined,
): FieldMerge<T> {
  if (canonical(l) === canonical(r)) return { value: l, ok: true };
  if (b !== undefined && canonical(l) === canonical(b)) return { value: r, ok: true };
  if (b !== undefined && canonical(r) === canonical(b)) return { value: l, ok: true };
  if (b === undefined && (l === undefined || r === undefined))
    return { value: (l ?? r) as T, ok: true };
  return { value: l !== undefined ? l : r, ok: false };
}

function mergeSetField(b: string[] = [], l: string[] = [], r: string[] = []): string[] {
  const bs = new Set(b),
    ls = new Set(l),
    rs = new Set(r);
  const union = new Set([...ls, ...rs]);
  return [...union].filter((x) => !bs.has(x) || (ls.has(x) && rs.has(x))).sort();
}

function mergeRecord(
  b: RecordEntry | undefined,
  l: RecordEntry | undefined,
  r: RecordEntry | undefined,
): { value?: RecordEntry; ok: boolean } {
  if (!l && !r) return { value: undefined, ok: true };
  if (!b) {
    if (!l) return { value: r, ok: true };
    if (!r) return { value: l, ok: true };
    if (canonical(l) === canonical(r)) return { value: l, ok: true };
    // Concurrent additions of same id: attempt non-overlapping field merge only when identical title/kind.
    if (l.title === r.title && l.kind === r.kind) {
      const f = mergeRecordFields(b, l, r);
      return f.ok ? { value: f.value, ok: true } : { value: l, ok: false };
    }
    return { value: l, ok: false };
  }
  if (!l || !r) {
    // One side physically missing without tombstone info (handled by tombstone layer upstream)
    return { value: l || r, ok: true };
  }
  if (l.id !== r.id || l.kind !== r.kind || l.kind !== b.kind) {
    return { value: l, ok: false };
  }
  return mergeRecordFields(b, l, r);
}

function mergeRecordFields(
  b: RecordEntry | undefined,
  l: RecordEntry,
  r: RecordEntry,
): { value: RecordEntry; ok: boolean } {
  let ok = true;
  const pick = <K extends 'title' | 'topic' | 'url' | 'starred'>(k: K) => {
    const m = mergeSimple(b?.[k], l[k], r[k]);
    if (!m.ok) ok = false;
    return m.value as RecordEntry[K];
  };
  const bodyM = mergeSimple(b?.body, l.body, r.body);
  if (!bodyM.ok) ok = false;
  const value: RecordEntry = {
    id: l.id,
    kind: l.kind,
    title: pick('title'),
    topic: pick('topic'),
    url: pick('url'),
    starred: pick('starred'),
    updatedAt: [l.updatedAt, r.updatedAt].filter(Boolean).sort().at(-1) || l.updatedAt,
    links: mergeSetField(b?.links || [], l.links, r.links),
    body: bodyM.value as string,
  };
  return { value, ok };
}

function mergeDecision(
  b: Decision | undefined,
  l: Decision | undefined,
  r: Decision | undefined,
): { value?: Decision; ok: boolean } {
  if (canonical(l) === canonical(r)) return { value: l, ok: true };

  if (b === undefined) {
    // Not present at base: pure addition on one side, or two independent dismissals.
    if (l === undefined || r === undefined) return { value: l ?? r, ok: true };
  } else if (l === undefined || r === undefined) {
    // Present at base, removed on one side: remove wins only if other side did not modify.
    if (l === undefined) {
      return canonical(r) === canonical(b)
        ? { value: undefined, ok: true }
        : { value: undefined, ok: false };
    }
    return canonical(l) === canonical(b)
      ? { value: undefined, ok: true }
      : { value: l, ok: false };
  }

  if (l === undefined || r === undefined) return { value: l ?? r, ok: true };
  // Both dismissed: merge reason labels (set union separated by 、 or comma), take latest timestamp.
  if (b) {
    const lb = mergeSimple(b.reason, l.reason, r.reason);
    if (lb.ok) {
      const chosen = l.at >= r.at ? l : r;
      return {
        value: { ...chosen, reason: (lb.value ?? chosen.reason).slice(0, 40) },
        ok: true,
      };
    }
  }
  const splitTags = (s: string) =>
    s
      .split(/[、,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
  const tags = [...new Set([...splitTags(l.reason), ...splitTags(r.reason)])].sort();
  const reason = tags.join('、').slice(0, 40);
  const chosen = l.at >= r.at ? l : r;
  return { value: { ...chosen, reason }, ok: true };
}

function unionKeys<T>(
  b: Record<string, T>,
  l: Record<string, T>,
  r: Record<string, T>,
): string[] {
  return [...new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])].sort();
}

export interface MergeResult {
  state: WorkspaceState;
  conflicts: Conflict[];
}

export function mergeWorkspaces(
  base: WorkspaceState,
  local: WorkspaceState,
  remote: WorkspaceState,
): MergeResult {
  const conflicts: Conflict[] = [];
  const out: WorkspaceState = {
    records: {},
    decisions: {},
    tombstones: {},
    aliases: {},
    integrations: { version: 1 },
    interests: '',
    reports: {},
  };

  // Immutable reports: union of paths; on divergent same path remote wins (never overwrite inbox).
  for (const path of new Set([
    ...Object.keys(base.reports),
    ...Object.keys(local.reports),
    ...Object.keys(remote.reports),
  ])) {
    const chosen = remote.reports[path] || local.reports[path];
    if (chosen) out.reports[path] = chosen;
  }

  // Merge tombstones first (3-way per id).
  for (const id of unionKeys(base.tombstones, local.tombstones, remote.tombstones)) {
    const m = mergeSimple(
      base.tombstones[id],
      local.tombstones[id],
      remote.tombstones[id],
    );
    if (m.value) out.tombstones[id] = m.value;
  }

  for (const id of unionKeys(base.records, local.records, remote.records)) {
    const b = base.records[id];
    const l = local.records[id];
    const r = remote.records[id];

    // Deletion is signalled by tombstone + record removal in a side.
    const deletedL = !l && !!local.tombstones[id];
    const deletedR = !r && !!remote.tombstones[id];
    const missingInL = !l;
    const missingInR = !r;

    if (
      b &&
      (deletedL ||
        (missingInL &&
          local.tombstones[id] &&
          local.tombstones[id]!.deletedAt > b.updatedAt))
    ) {
      if (r && canonical(r) !== canonical(b)) {
        conflicts.push({
          id: 'records:' + id,
          collection: 'records',
          entityId: id,
          base: b,
          local: null,
          remote: r,
        });
        // Keep remote present in merged working state until user decides; conflict masking prevents push.
        out.records[id] = r;
        delete out.tombstones[id];
      } else {
        // Local delete accepted (remote untouched or also absent).
        delete out.records[id];
      }
      continue;
    }
    if (
      b &&
      (deletedR ||
        (missingInR &&
          remote.tombstones[id] &&
          remote.tombstones[id]!.deletedAt > b.updatedAt))
    ) {
      if (l && canonical(l) !== canonical(b)) {
        conflicts.push({
          id: 'records:' + id,
          collection: 'records',
          entityId: id,
          base: b,
          local: l,
          remote: null,
        });
        out.records[id] = l;
        delete out.tombstones[id];
      } else {
        delete out.records[id];
      }
      continue;
    }

    const merged = mergeRecord(b, l, r);
    if (merged.value) {
      const tomb = out.tombstones[id];
      if (tomb && tomb.deletedAt < merged.value.updatedAt) {
        // Explicit newer update revives record and clears stale tombstone.
        out.records[id] = merged.value;
        delete out.tombstones[id];
      } else if (
        tomb &&
        (deletedL || deletedR) &&
        canonical(merged.value) === canonical(b)
      ) {
        delete out.records[id];
      } else {
        out.records[id] = merged.value;
      }
    }
    if (!merged.ok) {
      conflicts.push({
        id: 'records:' + id,
        collection: 'records',
        entityId: id,
        base: b || null,
        local: l || null,
        remote: r || null,
      });
    }
  }

  for (const cid of unionKeys(base.decisions, local.decisions, remote.decisions)) {
    const m = mergeDecision(
      base.decisions[cid],
      local.decisions[cid],
      remote.decisions[cid],
    );
    if (m.value) out.decisions[cid] = m.value;
    if (!m.ok) {
      conflicts.push({
        id: 'decisions:' + cid,
        collection: 'decisions',
        entityId: cid,
        base: base.decisions[cid] || null,
        local: local.decisions[cid] || null,
        remote: remote.decisions[cid] || null,
      });
    }
  }

  for (const k of unionKeys(base.aliases, local.aliases, remote.aliases)) {
    const m = mergeSimple(base.aliases[k], local.aliases[k], remote.aliases[k]);
    if (m.value !== undefined) out.aliases[k] = m.value;
    if (!m.ok) {
      conflicts.push({
        id: 'aliases:' + k,
        collection: 'aliases',
        entityId: k,
        base: base.aliases[k] || null,
        local: local.aliases[k] || null,
        remote: remote.aliases[k] || null,
      });
    }
  }

  // Integrations: field-level on obsidian/zotero, per-key on links.
  const integBase = base.integrations,
    integL = local.integrations,
    integR = remote.integrations;
  const obsM = mergeSimple(integBase.obsidian, integL.obsidian, integR.obsidian);
  const zotM = mergeSimple(integBase.zotero, integL.zotero, integR.zotero);
  const linksM: WorkspaceState['integrations']['links'] = {};
  const allLinkIds = new Set([
    ...Object.keys(integBase.links || {}),
    ...Object.keys(integL.links || {}),
    ...Object.keys(integR.links || {}),
  ]);
  for (const id of [...allLinkIds].sort()) {
    const m = mergeSimple(
      integBase.links?.[id],
      integL.links?.[id],
      integR.links?.[id],
    );
    if (m.value) linksM[id] = m.value;
    if (!m.ok) {
      conflicts.push({
        id: 'integrations:' + id,
        collection: 'integrations',
        entityId: id,
        base: integBase.links?.[id] || null,
        local: integL.links?.[id] || null,
        remote: integR.links?.[id] || null,
      });
    }
  }
  out.integrations = {
    version: 1,
    ...(obsM.value ? { obsidian: obsM.value } : {}),
    ...(zotM.value ? { zotero: zotM.value } : {}),
    ...(Object.keys(linksM).length ? { links: linksM } : {}),
  };
  if (!obsM.ok || !zotM.ok) {
    conflicts.push({
      id: 'integrations:settings',
      collection: 'integrations',
      entityId: 'settings',
      base: integBase,
      local: integL,
      remote: integR,
    });
  }

  const intM = mergeSimple(base.interests, local.interests, remote.interests);
  out.interests = intM.value ?? '# Reading interests\n';
  if (!intM.ok) {
    conflicts.push({
      id: 'preferences:interests',
      collection: 'preferences',
      entityId: 'interests',
      base: base.interests || null,
      local: local.interests || null,
      remote: remote.interests || null,
    });
  }

  return { state: out, conflicts };
}

// Produce a state safe to serialize and push: unresolved conflicted entities are
// pinned to their current remote values so local conflict choices never leak to GitHub.
export function pinConflictsForPush(
  merged: WorkspaceState,
  remote: WorkspaceState,
  conflicts: Conflict[],
): WorkspaceState {
  if (!conflicts.length) return merged;
  const next: WorkspaceState = {
    ...merged,
    records: { ...merged.records },
    decisions: { ...merged.decisions },
    tombstones: { ...merged.tombstones },
    aliases: { ...merged.aliases },
  };
  for (const c of conflicts) {
    if (c.collection === 'records') {
      if (remote.records[c.entityId]) {
        next.records[c.entityId] = remote.records[c.entityId]!;
      } else {
        delete next.records[c.entityId];
      }
      if (remote.tombstones[c.entityId])
        next.tombstones[c.entityId] = remote.tombstones[c.entityId]!;
      else delete next.tombstones[c.entityId];
    } else if (c.collection === 'decisions') {
      if (remote.decisions[c.entityId])
        next.decisions[c.entityId] = remote.decisions[c.entityId]!;
      else delete next.decisions[c.entityId];
    } else if (c.collection === 'aliases') {
      if (remote.aliases[c.entityId])
        next.aliases[c.entityId] = remote.aliases[c.entityId]!;
      else delete next.aliases[c.entityId];
    } else if (c.collection === 'preferences') {
      next.interests = remote.interests;
    } else if (c.collection === 'integrations') {
      if (c.entityId === 'settings') {
        next.integrations = {
          version: 1,
          ...(remote.integrations.obsidian
            ? { obsidian: remote.integrations.obsidian }
            : {}),
          ...(remote.integrations.zotero ? { zotero: remote.integrations.zotero } : {}),
          ...(next.integrations.links ? { links: next.integrations.links } : {}),
        };
      } else {
        const links = { ...next.integrations.links };
        if (remote.integrations.links?.[c.entityId])
          links[c.entityId] = remote.integrations.links[c.entityId]!;
        else delete links[c.entityId];
        const nextIntegrations = { ...next.integrations };
        delete nextIntegrations.links;
        if (Object.keys(links).length) nextIntegrations.links = links;
        next.integrations = nextIntegrations;
      }
    }
  }
  return next;
}
