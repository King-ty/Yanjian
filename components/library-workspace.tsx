import { useMemo, useState } from 'react';
import { Star, Search, Plus, Pencil, BookOpen, ExternalLink } from 'lucide-react';
import type { RecordEntry, RecordKind } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { Button } from './ui/button.tsx';
import { RecordEditorDialog } from './record-editor-dialog.tsx';

const KIND_BADGE: Record<RecordKind, { text: string; cls: string }> = {
  question: { text: '问', cls: 'bg-[#e4f6f1] text-[#197260]' },
  paper: { text: '论', cls: 'bg-[#e9f0ff] text-[#205ed9]' },
  idea: { text: '想', cls: 'bg-[#fff1d7] text-[#925314]' },
  note: { text: '记', cls: 'bg-[#f1ebff] text-[#7047aa]' },
};

export default function LibraryWorkspace(props: {
  initialRecordId?: string;
  onCloseRecord?: () => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const [kindFilter, setKindFilter] = useState<'all' | RecordKind>('all');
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
          <h1 className="font-serif text-2xl font-bold tracking-wide">正式库</h1>
          <p className="mt-1 text-sm text-yj-muted">
            共 {state.feed.records.length} 条已收录记录（Markdown 存储于你的私库）
          </p>
        </div>
        <Button variant="primary" onClick={openNew}>
          <Plus className="h-4 w-4" /> 新建记录
        </Button>
      </div>

      <div className="space-y-2.5 rounded-xl border border-yj-line bg-[#fafcff] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['question', '问题'],
              ['paper', '论文'],
              ['note', '笔记'],
              ['idea', '想法'],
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
            <Star className="h-4 w-4" /> 仅星标
          </Button>
        </div>
        <label className="flex min-h-11 items-center gap-2 rounded-[10px] border border-[#d8e0eb] bg-white px-3 text-yj-muted">
          <Search className="h-4 w-4" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索正式库…"
            aria-label="搜索正式库"
            className="h-11 w-full bg-transparent text-yj-ink outline-none"
          />
        </label>
      </div>

      {paged.shownCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-sm text-yj-muted">
          正式库暂无匹配记录
        </div>
      ) : (
        <ul
          className="divide-y divide-yj-line overflow-hidden rounded-2xl border border-yj-line bg-white"
          data-testid="library-list"
        >
          {paged.shown.map((r) => {
            const badge = KIND_BADGE[r.kind];
            const pendingZ = !!state.pendingExternal['zotero:' + r.id];
            const pendingO = !!state.pendingExternal['obsidian:' + r.id];
            const zLinkKey = state.integrations.links?.[r.id]?.zotero?.key;
            const obLink = state.integrations.links?.[r.id]?.obsidian;
            const linksTitles = r.links
              .map((id) => state.feed.records.find((x) => x.id === id)?.title)
              .filter((x): x is string => !!x);
            return (
              <li key={r.id} className="p-3.5 sm:p-4">
                <div className="flex items-start gap-3">
                  <span
                    className={
                      'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-serif text-lg ' +
                      badge.cls
                    }
                  >
                    {badge.text}
                  </span>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setEditing({ record: r, isNew: false })}
                      className="block min-h-11 text-left text-[15px] font-semibold leading-snug text-yj-ink hover:text-yj-blue"
                    >
                      {r.title}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-yj-muted">
                      {r.topic && (
                        <span className="rounded bg-[#eef4fe] px-1.5 py-0.5 text-[#3a5887]">
                          {r.topic}
                        </span>
                      )}
                      <span>{new Date(r.updatedAt).toLocaleDateString()}</span>
                      {r.url && (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-yj-blue hover:underline"
                        >
                          原文 <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {linksTitles.length > 0 && (
                      <p className="mt-1 line-clamp-1 text-xs text-yj-muted">
                        关联：{linksTitles.join('、')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={r.starred ? '取消星标' : '加星标'}
                    aria-pressed={r.starred}
                    onClick={() => void controller.actions.toggleStar(r.id)}
                    className={
                      'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-yj-pale ' +
                      (r.starred ? 'text-[#c57c00]' : 'text-[#8592a6]')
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
                    <Pencil className="h-3.5 w-3.5" /> 编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pendingZ}
                    onClick={() => void controller.pushZotero(r)}
                  >
                    <BookOpen className="h-3.5 w-3.5" />{' '}
                    {pendingZ ? '推送中…' : zLinkKey ? '已关联 Zotero' : '推 Zotero'}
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
                      在 Zotero 打开
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pendingO}
                    onClick={() => void controller.pushObsidian(r)}
                  >
                    {pendingO ? '写入中…' : '推 Obsidian'}
                  </Button>
                  {obLink && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => controller.openObsidianLink(r.id)}
                    >
                      在 Obsidian 打开
                    </Button>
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
            加载更多（已显示 {paged.shownCount} / {paged.total} 条）
          </Button>
        </div>
      )}

      <details
        className="rounded-xl border border-yj-line bg-[#fafcff] px-3.5 py-2"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) void loadDeleted();
        }}
      >
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-yj-muted">
          最近删除（可恢复）
        </summary>
        {deletedRows.length === 0 ? (
          <p className="pb-2 text-xs text-yj-muted">没有可恢复的已删除记录。</p>
        ) : (
          <ul className="divide-y divide-yj-line pb-2">
            {deletedRows.map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-2 py-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{d.title}</div>
                  <div className="text-xs text-yj-muted">
                    删除于 {new Date(d.deletedAt).toLocaleString()}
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
                  恢复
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
