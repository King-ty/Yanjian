import { useMemo, useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { Search, Undo2 } from 'lucide-react';
import type { CandidateItem } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from './ui/button.tsx';
import { Select } from './ui/select.tsx';
import { REASON_MAX_LEN, reasonParts } from '@/lib/domain/feedback.ts';
import { CandidateCard } from './candidate-card.tsx';
import { InboxDetailDialog } from './inbox-detail-dialog.tsx';
import { useDemoMode } from './demo-context.tsx';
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
  const demo = useDemoMode();
  const { tr } = useI18n();
  const [tab, setTab] = useState<Tab>('pending');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [detail, setDetail] = useState<CandidateItem | null>(null);
  const [zoteroHint, setZoteroHint] = useState<{ id: string; key: string } | null>(
    null,
  );
  const [writeError, setWriteError] = useState('');
  const [notice, setNotice] = useState('');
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

  const commit = async (task: () => Promise<unknown>, success?: () => void) => {
    setWriteError('');
    setNotice('');
    try {
      await task();
      success?.();
    } catch (e) {
      setWriteError(bridgeErrorText(e, tr));
    }
  };

  const quickDismiss = (item: CandidateItem, reason = '') =>
    commit(
      () => controller.actions.dismiss(item.id, reason),
      () => showUndo(item.id, item.title),
    );

  const quickAccept = (item: CandidateItem) =>
    commit(
      () => controller.actions.accept(item),
      () => showUndo(item.id, tr('已收录：') + item.title),
    );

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
          <h1 className="font-serif text-2xl font-bold tracking-wide text-yj-ink">
            {tr('收件箱')}
          </h1>
          <p className="mt-1 text-sm text-yj-muted" data-testid="inbox-stats">
            {tr('待确认 {{pending}} · 已收录 {{accepted}} · 已忽略 {{dismissed}}', {
              pending: state.feed.counts.pending,
              accepted: state.feed.counts.accepted,
              dismissed: state.feed.counts.dismissed,
            })}
          </p>
        </div>
        {!state.githubConnected && (
          <Button variant="secondary" size="sm" onClick={props.goSettings}>
            {tr('连接 GitHub 同步')}
          </Button>
        )}
      </div>

      <MobileLinkDock />

      <div className="space-y-2.5 rounded-xl border border-yj-line bg-yj-soft p-3">
        <div
          className="flex flex-wrap gap-1.5"
          role="tablist"
          aria-label={tr('收件箱筛选')}
        >
          {(
            [
              ['pending', tr('待确认 ({{n}})', { n: state.feed.counts.pending })],
              ['dismissed', tr('已忽略 ({{n}})', { n: state.feed.counts.dismissed })],
              ['all', tr('全部 ({{n}})', { n: state.feed.counts.total })],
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
                  : 'text-yj-muted hover:bg-yj-pale hover:text-yj-link')
              }
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex min-h-11 flex-1 items-center gap-2 rounded-[10px] border border-yj-input bg-yj-surface px-3 text-yj-muted">
            <Search className="h-4 w-4 shrink-0" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr('搜索标题、摘要、主题…')}
              aria-label={tr('搜索候选')}
              className="h-11 w-full bg-transparent text-yj-ink outline-none placeholder:text-yj-placeholder"
            />
          </label>
          <Select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label={tr('按来源筛选')}
            className="sm:w-auto"
          >
            <option value="">{tr('全部来源')}</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {writeError && (
        <p role="alert" className="text-sm text-yj-warn">
          {writeError}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-yj-success">
          {notice}
        </p>
      )}
      {undo && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-yj-info-line bg-yj-pale px-3.5 py-2 text-sm">
          <span className="truncate">{undo.text}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void commit(
                () => controller.actions.restore(undo.id),
                () => setUndo(null),
              );
            }}
          >
            <Undo2 className="h-4 w-4" /> {tr('撤销')}
          </Button>
        </div>
      )}

      {paged.shownCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-yj-muted">
          <p className="text-base font-medium">
            {state.ready ? tr('这里暂时没有候选') : tr('正在加载本机数据…')}
          </p>
          <p className="mt-2 text-sm">
            {state.githubConnected
              ? tr('Agent 投递新报告后，点击右上角同步即可拉取。')
              : tr('可先去「设置」连接私有 GitHub 数据仓库，或稍后配置。')}
          </p>
          {!demo.active && !state.githubConnected && (
            <div className="mx-auto mt-4 max-w-md rounded-xl border border-yj-line bg-yj-surface p-3.5 text-left">
              <p className="text-xs leading-5 text-yj-muted">
                {tr(
                  '无需登录即可体验：一键载入虚构演示候选，在本机试用忽略理由、收录与统计，不会触碰你的任何仓库。',
                )}
              </p>
              <Button
                variant="primary"
                size="sm"
                className="mt-2.5"
                data-testid="demo-load-inbox"
                onClick={() => void demo.enter()}
              >
                {tr('立即体验本机演示')}
              </Button>
            </div>
          )}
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
                void commit(() =>
                  controller.actions.dismiss(
                    it.id,
                    nextTags.join('、').slice(0, REASON_MAX_LEN),
                  ),
                );
              }}
              onCustomReason={(it, customReason) => {
                void commit(() => controller.actions.dismiss(it.id, customReason));
              }}
              onRestore={(it) => void commit(() => controller.actions.restore(it.id))}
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
            {tr('加载更多（已显示 {{shown}} / {{total}} 条）', {
              shown: paged.shownCount,
              total: paged.total,
            })}
          </Button>
        </div>
      )}

      <InboxDetailDialog
        detail={
          detail && (state.feed.items.find((it) => it.id === detail.id) ?? detail)
        }
        onOpenRecord={(id) => {
          setDetail(null);
          props.onOpenRecord?.(id);
        }}
        onAppended={(changed) => {
          setWriteError('');
          setNotice(changed ? tr('已追加到正式记录') : tr('这段观点已在笔记中'));
          setDetail(null);
        }}
        questions={questions}
        zoteroKeyHint={detail && zoteroHint?.id === detail.id ? zoteroHint.key : null}
        onClose={() => setDetail(null)}
        onQuickDismiss={(it) => {
          quickDismiss(it);
          setDetail(null);
        }}
        onAccepted={(title) => {
          setWriteError('');
          setNotice('');
          showUndo(detail?.id || '', tr('已收录：') + title);
          setDetail(null);
        }}
      />
    </div>
  );
}
