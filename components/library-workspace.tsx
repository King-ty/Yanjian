import { useDemoMode } from './demo-context.tsx';
import { useMemo, useState } from 'react';
import { Star, Search, Plus, Pencil, BookOpen, ExternalLink } from 'lucide-react';
import type { RecordEntry, RecordKind } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { kindBadgeLabel, kindLabel } from '@/lib/i18n/labels.ts';
import { Button } from './ui/button.tsx';
import { RecordEditorDialog } from './record-editor-dialog.tsx';

const KIND_BADGE_CLS: Record<RecordKind, string> = {
  question: 'bg-yj-success-bg text-yj-success',
  paper: 'bg-[var(--yj-cat-paper-bg)] text-[var(--yj-cat-paper-fg)]',
  idea: 'bg-yj-amber-bg text-yj-amber',
  note: 'bg-[var(--yj-cat-purple-bg)] text-[var(--yj-cat-purple-fg)]',
};

export default function LibraryWorkspace(props: {
  initialRecordId?: string;
  onCloseRecord?: () => void;
}) {
  const controller = useController();
  const demo = useDemoMode();
  const state = useControllerState();
  const { tr, locale, dateLocale } = useI18n();
  const sep = locale === 'en' ? ', ' : '、';
  const [kindFilter, setKindFilter] = useState<'all' | RecordKind>('all');
  const [batch, setBatch] = useState<null | { key: string; ids: string[] }>(null);
  const [summary, setSummary] = useState('');
  const [sending, setSending] = useState(false);
  const selected = batch?.key === state.workspaceKey ? batch.ids : null;
  const [starOnly, setStarOnly] = useState(false);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{
    record: RecordEntry;
    isNew: boolean;
  } | null>(() => {
    const rec = props.initialRecordId
      ? state.feed.records.find((r) => r.id === props.initialRecordId)
      : undefined;
    return rec ? { record: rec, isNew: false } : null;
  });
  const [deletedRows, setDeletedRows] = useState<
    Array<{ id: string; title: string; deletedAt: string; hasRecord: boolean }>
  >([]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.feed.records.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (starOnly && !r.starred) return false;
      if (!needle) return true;
      return [r.title, r.topic, r.body, r.id, r.url]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [state.feed.records, kindFilter, starOnly, q]);

  const paged = usePagedList(filtered, kindFilter + '|' + starOnly + '|' + q, 50);

  const openNew = () => {
    const id = 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    setEditing({
      isNew: true,
      record: {
        id,
        kind: 'note',
        title: '',
        topic: '',
        url: '',
        starred: false,
        updatedAt: new Date().toISOString(),
        links: [],
        body: '',
      },
    });
  };

  const loadDeleted = async () => {
    const list = await controller.listDeletedRecords();
    setDeletedRows(
      list.map((d) => ({
        id: d.tombstone.id,
        title: d.record?.title || d.tombstone.id,
        deletedAt: d.tombstone.deletedAt,
        hasRecord: !!d.record,
      })),
    );
  };

  const closeEditor = () => {
    setEditing(null);
    props.onCloseRecord?.();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold tracking-wide text-yj-ink">
            {tr('正式库')}
          </h1>
          <p className="mt-1 text-sm text-yj-muted">
            {demo.active
              ? tr('{{count}} 条示例记录 · 退出后清除', {
                  count: state.feed.records.length,
                })
              : tr('共 {{count}} 条已收录记录', {
                  count: state.feed.records.length,
                })}
          </p>
        </div>
        <Button variant="primary" onClick={openNew}>
          <Plus className="h-4 w-4" /> {tr('新建记录')}
        </Button>
      </div>

      <div className="space-y-2.5 rounded-xl border border-yj-line bg-yj-soft p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', tr('全部')],
              ['question', kindLabel('question', tr)],
              ['paper', kindLabel('paper', tr)],
              ['note', kindLabel('note', tr)],
              ['idea', kindLabel('idea', tr)],
            ] as Array<['all' | RecordKind, string]>
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={
                'min-h-11 rounded-lg px-3 text-sm font-medium ' +
                (kindFilter === k
                  ? 'bg-yj-blue text-white'
                  : 'text-yj-muted hover:bg-yj-pale')
              }
            >
              {label}
            </button>
          ))}
          <Button
            size="sm"
            variant={starOnly ? 'primary' : 'secondary'}
            className="ml-auto"
            aria-pressed={starOnly}
            onClick={() => setStarOnly((v) => !v)}
          >
            <Star className="h-4 w-4" /> {tr('仅星标')}
          </Button>
        </div>
        <label className="flex min-h-11 items-center gap-2 rounded-[10px] border border-yj-input bg-yj-surface px-3 text-yj-muted">
          <Search className="h-4 w-4" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('搜索正式库…')}
            aria-label={tr('搜索正式库')}
            className="h-11 w-full bg-transparent text-yj-ink outline-none placeholder:text-yj-placeholder"
          />
        </label>
      </div>

      {!demo.active &&
        state.credentialStatus.zotero &&
        state.feed.records.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {summary && (
              <span role="status" className="self-center text-sm">
                {summary}
              </span>
            )}
            {selected && (
              <Button
                disabled={!selected.length || sending}
                size="sm"
                onClick={async () => {
                  setSending(true);
                  try {
                    const result = await controller.pushZoteroBatch(selected);
                    setSummary(tr('Zotero 已完成 {{sent}} / {{total}} 篇', result));
                    setBatch(null);
                  } finally {
                    setSending(false);
                  }
                }}
              >
                {tr('推送所选 {{count}} 篇到 Zotero', { count: selected.length })}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={sending}
              onClick={() =>
                setBatch(selected ? null : { key: state.workspaceKey, ids: [] })
              }
            >
              {selected ? tr('取消选择') : tr('批量推送到 Zotero')}
            </Button>
          </div>
        )}

      {paged.shownCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-sm text-yj-muted">
          {tr('正式库暂无匹配记录')}
        </div>
      ) : (
        <ul
          className="divide-y divide-yj-line overflow-hidden rounded-2xl border border-yj-line bg-yj-surface"
          data-testid="library-list"
        >
          {paged.shown.map((r) => {
            const badgeCls = KIND_BADGE_CLS[r.kind];
            const pendingZ = !!state.pendingExternal['zotero:' + r.id];
            const pendingO = !!state.pendingExternal['obsidian:' + r.id];
            const zLinkKey = state.integrations.links?.[r.id]?.zotero?.key;
            const obLink = state.integrations.links?.[r.id]?.obsidian;
            const linksTitles = r.links
              .map((id) => state.feed.records.find((x) => x.id === id)?.title)
              .filter((x): x is string => !!x);
            return (
              <li key={r.id} className="p-3.5 sm:p-4">
                {selected && state.credentialStatus.zotero && (
                  <label className="mb-2 flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.includes(r.id)}
                      disabled={sending}
                      onChange={(e) =>
                        setBatch({
                          key: state.workspaceKey,
                          ids: e.target.checked
                            ? [...selected, r.id]
                            : selected.filter((id) => id !== r.id),
                        })
                      }
                    />
                    {tr('选择 {{title}}', { title: r.title })}
                  </label>
                )}
                <div className="flex items-start gap-3">
                  <span
                    className={
                      'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-serif text-lg ' +
                      badgeCls
                    }
                  >
                    {kindBadgeLabel(r.kind, tr)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setEditing({ record: r, isNew: false })}
                      className="block min-h-11 text-left text-[15px] font-semibold leading-snug text-yj-ink hover:text-yj-link"
                    >
                      {r.title}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-yj-muted">
                      {r.topic && (
                        <span className="rounded bg-[var(--yj-topic-bg)] px-1.5 py-0.5 text-[var(--yj-topic-fg)]">
                          {r.topic}
                        </span>
                      )}
                      <span>
                        {new Date(r.updatedAt).toLocaleDateString(dateLocale)}
                      </span>
                      {!demo.active && r.url && (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-yj-link hover:underline"
                        >
                          {tr('原文')} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {linksTitles.length > 0 && (
                      <p className="mt-1 line-clamp-1 text-xs text-yj-muted">
                        {tr('关联：')}
                        {linksTitles.join(sep)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={r.starred ? tr('取消星标') : tr('加星标')}
                    aria-pressed={r.starred}
                    onClick={() => void controller.actions.toggleStar(r.id)}
                    className={
                      'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-yj-pale ' +
                      (r.starred
                        ? 'text-[var(--yj-star)]'
                        : 'text-[var(--yj-star-off)]')
                    }
                  >
                    <Star className={'h-5 w-5 ' + (r.starred ? 'fill-current' : '')} />
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 sm:pl-14">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing({ record: r, isNew: false })}
                  >
                    <Pencil className="h-3.5 w-3.5" /> {tr('编辑')}
                  </Button>
                  {!demo.active && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pendingZ}
                        onClick={() => void controller.pushZotero(r)}
                      >
                        <BookOpen className="h-3.5 w-3.5" />{' '}
                        {pendingZ
                          ? tr('推送中…')
                          : zLinkKey
                            ? tr('已关联 Zotero')
                            : tr('推 Zotero')}
                      </Button>
                      {zLinkKey && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            controller.openExternalUrl(
                              'zotero://select/library/items/' + zLinkKey,
                            )
                          }
                        >
                          {tr('在 Zotero 打开')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pendingO}
                        onClick={() => void controller.pushObsidian(r)}
                      >
                        {pendingO ? tr('写入中…') : tr('推 Obsidian')}
                      </Button>
                      {obLink && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => controller.openObsidianLink(r.id)}
                        >
                          {tr('在 Obsidian 打开')}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {paged.hasMore && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" onClick={paged.loadMore}>
            {tr('加载更多（已显示 {{shown}} / {{total}} 条）', {
              shown: paged.shownCount,
              total: paged.total,
            })}
          </Button>
        </div>
      )}

      <details
        className="rounded-xl border border-yj-line bg-yj-soft px-3.5 py-2"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) void loadDeleted();
        }}
      >
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-yj-muted">
          {tr('最近删除（可恢复）')}
        </summary>
        {deletedRows.length === 0 ? (
          <p className="pb-2 text-xs text-yj-muted">{tr('没有可恢复的已删除记录。')}</p>
        ) : (
          <ul className="divide-y divide-yj-line pb-2">
            {deletedRows.map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-2 py-2 text-sm text-yj-ink"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{d.title}</div>
                  <div className="text-xs text-yj-muted">
                    {tr('删除于')} {new Date(d.deletedAt).toLocaleString(dateLocale)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!d.hasRecord}
                  onClick={async () => {
                    await controller.restoreDeletedRecord(d.id);
                    await loadDeleted();
                  }}
                >
                  {tr('恢复')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </details>

      {editing && (
        <RecordEditorDialog
          initial={editing}
          questions={state.feed.records.filter(
            (r) => r.kind === 'question' && r.id !== editing.record.id,
          )}
          onClose={closeEditor}
        />
      )}
    </div>
  );
}
