import { useId, useMemo, useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { ReviewUndoDock } from './review-undo-dock.tsx';
import { Search, ChevronDown } from 'lucide-react';
import type { CandidateItem } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useReviewFocus } from '@/hooks/use-review-focus.ts';
import { inboxGroups } from '@/lib/domain/inbox-groups.ts';
import { useCalendarDay } from '@/hooks/use-calendar-day.ts';
import { InboxTimeline } from './inbox-timeline.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from './ui/button.tsx';
import { Select } from './ui/select.tsx';
import { REASON_MAX_LEN, reasonParts } from '@/lib/domain/feedback.ts';
import { CandidateCard } from './candidate-card.tsx';
import { InboxDetailDialog } from './inbox-detail-dialog.tsx';
import { useDemoMode } from './demo-context.tsx';
import MobileLinkDock from './mobile-link-dock.tsx';

type Tab = 'pending' | 'dismissed' | 'all';

function matches(item: CandidateItem, needle: string, tab: Tab): boolean {
  if (tab !== 'all' && item.status !== tab) return false;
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
  reviewSlot?: HTMLDivElement | null;
  goSettings: () => void;
  onOpenRecord?: (id: string) => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const reviewFocus = useReviewFocus();
  const demo = useDemoMode();
  const { tr } = useI18n();
  const [tab, setTab] = useState<Tab>('pending');
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const today = useCalendarDay();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const invalid = !!(from && to && from > to);
  const isFiltered = Boolean(q.trim() || source || from || to);
  const clear = () => {
    setQ('');
    setSource('');
    setFrom('');
    setTo('');
  };
  const [detail, setDetail] = useState<CandidateItem | null>(null);
  const [zoteroHint, setZoteroHint] = useState<{ id: string; key: string } | null>(
    null,
  );
  const [writeError, setWriteError] = useState('');
  const [notice, setNotice] = useState('');

  const sources = useMemo(() => {
    const set = new Set<string>();
    for (const it of state.feed.items) {
      set.add(it.source || it.task);
      for (const f of it.folded || []) set.add(f.source);
    }
    return [...set].sort();
  }, [state.feed.items]);

  const result = useMemo(
    () =>
      inboxGroups(
        state.feed.items.filter((it) => matches(it, q.trim(), tab)),
        today,
        { from, to, source },
      ),
    [state.feed.items, q, tab, today, from, to, source],
  );
  const scope = JSON.stringify([state.workspaceKey, today, tab, q, source, from, to]);
  const questions = useMemo(
    () => state.feed.records.filter((r) => r.kind === 'question'),
    [state.feed.records],
  );

  const commit = async (task: () => Promise<unknown>) => {
    setWriteError('');
    setNotice('');
    try {
      await task();
    } catch (e) {
      setWriteError(bridgeErrorText(e, tr));
    }
  };

  const quickDismiss = (item: CandidateItem, reason = '') =>
    commit(() => controller.actions.dismiss(item.id, reason, item.title));

  const quickAccept = (item: CandidateItem) =>
    commit(() => controller.actions.accept(item));

  const openDetail = (item: CandidateItem) => {
    setDetail(item);
    setZoteroHint(null);
    if (demo.active) return;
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
    <div {...reviewFocus} className="space-y-3 pb-20 sm:space-y-4">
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
        {!demo.active && !state.githubConnected && (
          <Button variant="secondary" size="sm" onClick={props.goSettings}>
            {tr('连接 GitHub 同步')}
          </Button>
        )}
      </div>

      <MobileLinkDock />

      <div className="rounded-xl border border-yj-line bg-yj-soft p-1 sm:p-3">
        <div className="flex items-start gap-0.5">
          <div
            className="flex min-w-0 flex-1 flex-wrap gap-0.5 sm:gap-1.5"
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
                  'min-h-11 flex-auto rounded-lg px-1 text-xs font-medium transition-colors sm:flex-none sm:px-3.5 sm:text-sm ' +
                  (tab === key
                    ? 'bg-yj-blue text-white'
                    : 'text-yj-muted hover:bg-yj-pale hover:text-yj-link')
                }
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-yj-link hover:bg-yj-pale sm:hidden"
            aria-expanded={expanded}
            aria-controls={controlsId}
            data-testid="inbox-filters-toggle"
            aria-label={tr('搜索和筛选')}
            onClick={() => setExpanded(!expanded)}
          >
            <Search className="size-4" />
            {isFiltered && (
              <span className="absolute top-2 right-2 size-2 rounded-full bg-yj-blue" />
            )}
          </button>
        </div>
        {!expanded && isFiltered && (
          <button
            type="button"
            className="flex w-full min-h-10 items-center gap-2 px-2 text-xs text-yj-link sm:hidden"
            onClick={clear}
          >
            <span className="min-w-0 flex-1 truncate text-left text-yj-muted">
              {[q.trim(), source, from, to].filter(Boolean).join(' · ')}
            </span>
            {tr('清除筛选条件')}
          </button>
        )}
        <div
          id={controlsId}
          className={
            (expanded ? 'flex' : 'hidden') +
            ' mt-2 flex-col gap-2 p-1 sm:mt-2.5 sm:flex sm:flex-row sm:flex-wrap sm:items-end sm:p-0'
          }
        >
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-yj-input bg-yj-surface px-3 text-yj-muted">
            <Search className="h-4 w-4 shrink-0" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr('搜索标题、摘要、主题…')}
              aria-label={tr('搜索候选')}
              className="h-11 w-full bg-transparent text-yj-ink outline-none placeholder:text-yj-placeholder"
            />
          </label>
          <div className="relative min-w-0 sm:max-w-52">
            <Select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label={tr('按来源筛选')}
              className="h-11 min-w-0 appearance-none pr-9"
            >
              <option value="">{tr('全部来源')}</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-yj-muted"
              aria-hidden="true"
            />
          </div>
          <div className="flex min-w-0 flex-wrap items-end gap-2 sm:basis-full lg:basis-auto">
            {[
              { name: tr('推荐起始日期'), value: from, set: setFrom },
              { name: tr('推荐截止日期'), value: to, set: setTo },
            ].map(({ name, value, set }, i) => (
              <label
                key={name}
                className="flex min-w-0 grow basis-36 flex-col gap-1 text-xs text-yj-muted"
              >
                {name}
                <input
                  data-testid={i === 0 ? 'inbox-from' : 'inbox-through'}
                  className="min-h-11 w-full min-w-0 rounded-[10px] border border-yj-input bg-yj-surface px-2"
                  type="date"
                  value={value}
                  aria-invalid={invalid}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
            ))}
            {isFiltered && (
              <Button size="sm" onClick={clear}>
                {tr('清除筛选条件')}
              </Button>
            )}
          </div>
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
      {state.undo && (
        <ReviewUndoDock
          slot={props.reviewSlot}
          key={state.workspaceKey + '|' + state.undo.key}
          onDone={() => {
            setNotice('');
            setWriteError('');
          }}
        />
      )}

      {invalid ? (
        <p className="text-sm text-yj-warn" role="alert">
          {tr('起始日期不能晚于截止日期')}
        </p>
      ) : result.total === 0 && isFiltered ? (
        <div className="rounded-xl border border-dashed border-yj-line px-4 py-8 text-center text-yj-muted">
          <p>{tr('没有符合筛选条件的候选')}</p>
          <Button className="mt-3" onClick={clear}>
            {tr('清除筛选条件')}
          </Button>
        </div>
      ) : result.total === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-yj-muted">
          <p className="text-base font-medium">
            {state.ready ? tr('这里暂时没有候选') : tr('正在加载本机数据…')}
          </p>
          <p className="mt-2 text-sm">
            {demo.active
              ? tr('可以切换到「全部」查看记录，或重置示例重新体验。')
              : state.githubConnected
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
        <InboxTimeline
          key={scope}
          groups={result.groups}
          selected={result.selected}
          render={({ item, date, source: matched }) => (
            <CandidateCard
              key={item.id}
              item={item}
              match={{ date, source: matched }}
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
                    it.title,
                  ),
                );
              }}
              onCustomReason={(it, customReason) => {
                void commit(() =>
                  controller.actions.dismiss(it.id, customReason, it.title),
                );
              }}
              onRestore={(it) =>
                void commit(() => controller.actions.restore(it.id, it.title))
              }
              onOpenDetail={openDetail}
              onOpenUrl={(url) => controller.openExternalUrl(url)}
              onOpenAbout={openAbout}
            />
          )}
        />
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
        onAccepted={() => {
          setWriteError('');
          setNotice('');
          setDetail(null);
        }}
      />
    </div>
  );
}
