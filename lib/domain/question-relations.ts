import type { RecordEntry } from './types.ts';

type Edge = { id: string; about?: string };
export type Reply = {
  id: string;
  about: string;
  depth: number;
  cycle: boolean;
  missing: boolean;
};

function append<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// Edges always point to an explicit parent. Neither keyword matches nor
// shared URLs can promote a recommendation into a question's discussion.
function replyIndex(items: Iterable<Edge>) {
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const { id, about } of items) {
    if (!about || parent.has(id)) continue;
    parent.set(id, about);
    append(children, about, id);
  }
  for (const ids of children.values()) ids.sort();
  // Each item has at most one parent. Mark only members of a cycle,
  // not children which happen to reply to a cyclic thread.
  const cycles = new Set<string>(),
    done = new Set<string>();
  for (const id of parent.keys()) {
    if (done.has(id)) continue;
    const path = new Map<string, number>();
    let cur: string | undefined = id;
    while (cur && parent.has(cur) && !done.has(cur) && !path.has(cur)) {
      path.set(cur, path.size);
      cur = parent.get(cur);
    }
    const start = cur ? path.get(cur) : undefined;
    for (const [name, offset] of path) {
      done.add(name);
      if (start !== undefined && offset >= start) cycles.add(name);
    }
  }

  return function walk(
    question: string,
    linked: ReadonlySet<string>,
    known: ReadonlySet<string>,
  ) {
    const result: Reply[] = [];
    const seen = new Set([question]);
    const offer = (id: string, depth: number) => {
      if (seen.has(id)) return;
      seen.add(id);
      const about = parent.get(id)!;
      result.push({
        id,
        about,
        depth,
        cycle: cycles.has(id),
        missing: about !== question && !parent.has(about) && !known.has(about),
      });
    };
    const next = (id: string, depth: number) => {
      for (const child of children.get(id) ?? []) offer(child, depth);
    };
    let cursor = 0;
    const drain = () => {
      while (cursor < result.length) {
        const row = result[cursor++];
        next(row.id, row.depth + 1);
      }
    };
    next(question, 1);
    for (const id of linked) if (!parent.has(id)) next(id, 1);
    drain();
    // A formally linked comment may have a missing parent, a parent outside
    // this topic or a cyclic reference. Preserve it once, without following
    // unrelated parents or re-rooting a reply that was already found.
    for (const id of linked) {
      if (parent.has(id) && !seen.has(id)) {
        offer(id, 1);
        drain();
      }
    }
    return result;
  };
}

export function traceReplies(
  question: string,
  linked: ReadonlySet<string>,
  items: Iterable<Edge>,
  known = linked,
) {
  return replyIndex(items)(question, linked, known);
}

type Linked = Pick<RecordEntry, 'id' | 'links' | 'kind' | 'title' | 'updatedAt'>;
export function newestFirst(
  a: Pick<Linked, 'id' | 'updatedAt'>,
  b: Pick<Linked, 'id' | 'updatedAt'>,
) {
  return a.updatedAt === b.updatedAt
    ? a.id < b.id
      ? -1
      : a.id === b.id
        ? 0
        : 1
    : a.updatedAt > b.updatedAt
      ? -1
      : 1;
}

export function indexQuestionRelations<
  R extends Linked,
  C extends Edge & { title: string },
>(records: readonly R[], candidates: readonly C[]) {
  const formal = new Map(records.map((r) => [r.id, r]));
  const byQuestion = new Map<string, R[]>();
  for (const row of records)
    for (const target of new Set(row.links)) {
      if (row.id !== target) append(byQuestion, target, row);
    }
  const byId = new Map<string, C>();
  for (const row of candidates)
    if (row.about && !byId.has(row.id)) byId.set(row.id, row);
  const trace = replyIndex(byId.values());
  const known = new Set([...formal.keys(), ...candidates.map((c) => c.id)]);
  return (question: string) => {
    if (formal.get(question)?.kind !== 'question')
      return { linked: [] as R[], discussion: [] };
    const linked = (byQuestion.get(question) ?? []).slice().sort(newestFirst);
    // A link to another research question is a reference, not an instruction
    // to merge that question's discussion with the one being read.
    const roots = new Set(linked.filter((r) => r.kind !== 'question').map((r) => r.id));
    const rows = trace(question, roots, known);
    const related = new Set(rows.map((r) => r.id));
    const discussion = rows.map((row) => ({
      ...row,
      item: byId.get(row.id)!,
      parentTitle:
        row.about === question || roots.has(row.about)
          ? formal.get(row.about)!.title
          : related.has(row.about)
            ? byId.get(row.about)!.title
            : '',
    }));
    return { linked, discussion };
  };
}
