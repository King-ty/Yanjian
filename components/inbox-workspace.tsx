import { useMemo, useState } from 'react';
import { Search, Undo2 } from 'lucide-react';
import type { CandidateItem } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { Button } from './ui/button.tsx';
import { Select } from './ui/select.tsx';
import { REASON_MAX_LEN, reasonParts } from '@/lib/domain/feedback.ts';
import { CandidateCard } from './candidate-card.tsx';
import { InboxDetailDialog } from './inbox-detail-dialog.tsx';
import MobileLinkDock from './mobile-link-dock.tsx';

type Tab = 'pending' | 'dismissed' | 'all';

function matches(
  item: CandidateItem,
  needle: string,
  source: string,
  tab: Tab,
): boolean {
  if (tab !== 'all' && item.status !== tab) return false;
  if (
    source &&
    (item.source || item.task) !== source &&
    !(item.folded || []).some((f) => f.source === source)
  )
    return false;
  if (!needle) return true;
  const foldedText = (item.folded || [])
    .map((f) => [f.title, f.body, f.source].join(' '))
    .join(' ');
  return [
    item.title,
    item.topic,
    item.body,
    item.url,
    item.date,
    item.source,
    foldedText,
  ]
    .join(' ')
    .toLowerCase()
    .includes(needle.toLowerCase());
}

export default function InboxWorkspace(props: {
  goSettings: () => void;
  onOpenRecord?: (id: string) => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const [tab, setTab] = useState<Tab>('pending');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [detail, setDetail] = useState<CandidateItem | null>(null);
  const [zoteroHint, setZoteroHint] = useState<{ id: string; key: string } | null>(
    null,
  );
  const [undo, setUndo] = useState<{ id: string; text: string } | null>(null);

  const sources = useMemo(() => {
    const set = new Set<string>();
    for (const it of state.feed.items) {
      set.add(it.source || it.task);
      for (const f of it.folded || []) set.add(f.source);
    }
    return [...set].sort();
  }, [state.feed.items]);

  const filtered = useMemo(
    () => state.feed.items.filter((it) => matches(it, q.trim(), source, tab)),
    [state.feed.items, q, source, tab],
  );

  const paged = usePagedList(filtered, tab + '|' + source + '|' + q, 50);
  const questions = useMemo(
    () => state.feed.records.filter((r) => r.kind === 'question'),
    [state.feed.records],
  );

  const showUndo = (id: string, text: string) => {
    setUndo({ id, text });
  };

  const quickDismiss = (item: CandidateItem, reason = '') => {
    void controller.actions.dismiss(item.id, reason);
    showUndo(item.id, item.title);
  };

  const quickAccept = (item: CandidateItem) => {
    void controller.actions.accept(item);
    showUndo(item.id, '已收录：' + item.title);
  };

  const openDetail = (item: CandidateItem) => {
    setDetail(item);
    setZoteroHint(null);
    void controller
      .findZoteroMatch(item)
      .then((m) => {
        if (m) setZoteroHint({ id: item.id, key: m.key });
      })
      .catch(() => {});
  };

  const openAbout = (aboutId: string) => {
    if (state.feed.records.some((r) => r.id === aboutId)) {
      props.onOpenRecord?.(aboutId);
      return;
    }
    const target = state.feed.items.find(
      (x) => x.id === aboutId || (x.folded || []).some((f) => f.id === aboutId),
    );
    if (target) {
      openDetail(target);
      return;
    }
    setTab('all');
    setQ(aboutId);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold tracking-wide">收件箱</h1>
          <p className="mt-1 text-sm text-yj-muted" data-testid="inbox-stats">
            待确认 {state.feed.counts.pending} · 已收录 {state.feed.counts.accepted} ·
            已忽略 {state.feed.counts.dismissed}
          </p>
        </div>
        {!state.githubConnected && (
          <Button variant="secondary" size="sm" onClick={props.goSettings}>
            连接 GitHub 同步
          </Button>
        )}
      </div>

      <MobileLinkDock />

      <div className="space-y-2.5 rounded-xl border border-yj-line bg-[#fafcff] p-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="收件箱筛选">
          {(
            [
              ['pending', `待确认 (${state.feed.counts.pending})`],
              ['dismissed', `已忽略 (${state.feed.counts.dismissed})`],
              ['all', `全部 (${state.feed.counts.total})`],
            ] as Array<[Tab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={
                'min-h-11 rounded-lg px-3.5 text-sm font-medium transition-colors ' +
                (tab === key
                  ? 'bg-yj-blue text-white'
                  : 'text-yj-muted hover:bg-yj-pale hover:text-yj-blue')
              }
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex min-h-11 flex-1 items-center gap-2 rounded-[10px] border border-[#d8e0eb] bg-white px-3 text-yj-muted">
            <Search className="h-4 w-4 shrink-0" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索标题、摘要、主题…"
              aria-label="搜索候选"
              className="h-11 w-full bg-transparent text-yj-ink outline-none"
            />
          </label>
          <Select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label="按来源筛选"
            className="sm:w-auto"
          >
            <option value="">全部来源</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {undo && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#c9dcff] bg-yj-pale px-3.5 py-2 text-sm">
          <span className="truncate">{undo.text}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void controller.actions.restore(undo.id);
              setUndo(null);
            }}
          >
            <Undo2 className="h-4 w-4" /> 撤销
          </Button>
        </div>
      )}

      {paged.shownCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-yj-muted">
          <p className="text-base font-medium">
            {state.ready ? '这里暂时没有候选' : '正在加载本机数据…'}
          </p>
          <p className="mt-2 text-sm">
            {state.githubConnected
              ? 'Agent 投递新报告后，点击右上角同步即可拉取。'
              : '可先去「设置」连接私有 GitHub 数据仓库，或稍后配置。'}
          </p>
        </div>
      ) : (
        <ul className="space-y-3" data-testid="candidate-list">
          {paged.shown.map((item) => (
            <CandidateCard
              key={item.id}
              item={item}
              onAccept={quickAccept}
              onDismiss={quickDismiss}
              onToggleReason={(it, tag) => {
                const tags = reasonParts(it.reason);
                const nextTags = tags.includes(tag)
                  ? tags.filter((x) => x !== tag)
                  : [...tags, tag];
                void controller.actions.dismiss(
                  it.id,
                  nextTags.join('、').slice(0, REASON_MAX_LEN),
                );
              }}
              onCustomReason={(it, customReason) => {
                void controller.actions.dismiss(it.id, customReason);
              }}
              onRestore={(it) => void controller.actions.restore(it.id)}
              onOpenDetail={openDetail}
              onOpenUrl={(url) => controller.openExternalUrl(url)}
              onOpenAbout={openAbout}
            />
          ))}
        </ul>
      )}

      {paged.hasMore && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" data-action="load-more" onClick={paged.loadMore}>
            加载更多（已显示 {paged.shownCount} / {paged.total} 条）
          </Button>
        </div>
      )}

      <InboxDetailDialog
        detail={detail}
        questions={questions}
        zoteroKeyHint={detail && zoteroHint?.id === detail.id ? zoteroHint.key : null}
        onClose={() => setDetail(null)}
        onQuickDismiss={(it) => {
          quickDismiss(it);
          setDetail(null);
        }}
        onAccepted={(title) => {
          showUndo(detail?.id || '', '已收录：' + title);
          setDetail(null);
        }}
      />
    </div>
  );
}
