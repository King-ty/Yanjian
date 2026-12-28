import { useDemoMode } from './demo-context.tsx';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ExternalLink, Undo2, Check, Ellipsis } from 'lucide-react';
import type { CandidateItem } from '@/lib/domain/types.ts';
import { REASON_MAX_LEN, REASON_TAGS, reasonParts } from '@/lib/domain/feedback.ts';
import { Button } from './ui/button.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { categoryLabel, displayReason, reasonTagLabel } from '@/lib/i18n/labels.ts';
import type { TrFn } from '@/lib/i18n/index.ts';

export interface CandidateCardProps {
  item: CandidateItem;
  match?: { date: string; source: string };
  onAccept: (item: CandidateItem) => void;
  onDismiss: (item: CandidateItem, reason?: string) => void;
  onToggleReason: (item: CandidateItem, tag: string) => void;
  onCustomReason: (item: CandidateItem, reason: string) => void;
  onRestore: (item: CandidateItem) => void;
  onOpenDetail: (item: CandidateItem) => void;
  onOpenUrl: (url: string) => void;
  onOpenAbout: (aboutId: string) => void;
}

const REASON_TAG_SET = new Set<string>(REASON_TAGS);

function CustomReasonBox(props: {
  initial: string;
  placeholder: string;
  buttonLabel: string;
  onSubmit: (text: string) => void;
}) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(props.initial);
  useLayoutEffect(() => {
    if (open) {
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open]);
  const submit = () => {
    const clean = text.trim();
    if (clean) props.onSubmit(clean);
  };
  return (
    <>
      <button
        type="button"
        data-action="show-reason"
        aria-controls={id}
        aria-expanded={open}
        aria-label={tr('填写自定义理由')}
        className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-yj-line bg-yj-soft text-yj-muted aria-expanded:border-yj-blue aria-expanded:text-yj-link sm:hidden"
        onClick={() => setOpen(!open)}
      >
        <Ellipsis className="size-4" />
      </button>
      <div
        id={id}
        className={
          (open ? 'flex' : 'hidden') +
          ' w-full min-w-0 items-center gap-1.5 max-sm:col-span-full sm:flex sm:w-auto'
        }
      >
        <input
          ref={input}
          type="text"
          aria-label={tr('自定义忽略理由')}
          placeholder={props.placeholder}
          value={text}
          maxLength={REASON_MAX_LEN}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
          }}
          className="min-h-11 w-full min-w-0 rounded-full border border-yj-line bg-yj-surface px-2.5 text-xs text-yj-ink placeholder:text-yj-muted focus:border-yj-blue sm:min-h-8 sm:w-44"
        />
        <button
          type="button"
          data-action="custom-reason"
          onClick={submit}
          className="min-h-11 shrink-0 rounded-full border border-yj-line bg-yj-soft px-2.5 text-xs text-yj-muted hover:border-yj-blue hover:text-yj-link sm:min-h-8"
        >
          {props.buttonLabel}
        </button>
      </div>
    </>
  );
}

function reasonLine(reason: string, sep: string, tr: TrFn): string {
  return reason ? ' · ' + displayReason(reason, tr, sep) : '';
}

export function CandidateCard({
  item,
  onAccept,
  onDismiss,
  onToggleReason,
  onCustomReason,
  onRestore,
  onOpenDetail,
  onOpenUrl,
  onOpenAbout,
  match,
}: CandidateCardProps) {
  const { tr, locale } = useI18n();
  const demo = useDemoMode();
  const sep = locale === 'en' ? ', ' : '、';
  const aboutId = item.about;
  const parts = reasonParts(item.reason);
  const activeTags = parts.filter((p) => REASON_TAG_SET.has(p));
  const customPart = parts.filter((p) => !REASON_TAG_SET.has(p)).join('、');
  const catLabel = categoryLabel(item.category, tr);

  return (
    <li
      data-candidate-id={item.id}
      className="rounded-2xl border border-yj-line bg-yj-surface p-3 [overflow-wrap:anywhere] shadow-[0_1px_2px_rgba(26,41,62,0.03)] transition-shadow hover:shadow-sm sm:p-4"
    >
      <div className="flex items-start gap-3">
        <span
          className={
            'mt-0.5 hidden sm:inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-serif text-base ' +
            (item.category === '论文'
              ? 'bg-[var(--yj-cat-paper-bg)] text-[var(--yj-cat-paper-fg)]'
              : item.category === '研究'
                ? 'bg-yj-success-bg text-yj-success'
                : item.category === '开源'
                  ? 'bg-yj-amber-bg text-yj-amber'
                  : 'bg-[var(--yj-cat-purple-bg)] text-[var(--yj-cat-purple-fg)]')
          }
        >
          {catLabel.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:gap-x-2 text-xs text-yj-muted">
            <span className="rounded bg-[var(--yj-topic-bg)] px-1.5 py-0.5 text-[var(--yj-topic-fg)]">
              {item.topic}
            </span>
            <span>{catLabel}</span>
            <span>·</span>
            <span>{item.source || item.task}</span>
            <span>·</span>
            <time>{item.date}</time>
            {match &&
              (match.date !== item.date ||
                match.source !== (item.source || item.task)) && (
                <span className="text-yj-link" data-testid="matched-delivery">
                  {tr('匹配推荐 {{date}} · {{source}}', {
                    date: match.date,
                    source: match.source,
                  })}
                </span>
              )}
            {item.status !== 'pending' && (
              <span
                className={
                  'rounded px-1.5 py-0.5 font-medium ' +
                  (item.status === 'accepted'
                    ? 'bg-yj-success-bg text-yj-success'
                    : 'bg-yj-warn-bg text-yj-warn')
                }
              >
                {item.status === 'accepted'
                  ? tr('已收录')
                  : tr('已忽略') + reasonLine(item.reason, sep, tr)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenDetail(item)}
            className="mt-1 line-clamp-2 min-h-11 w-full sm:mt-1.5 sm:line-clamp-none text-left text-[16px] font-semibold leading-snug text-yj-ink hover:text-yj-link"
          >
            {item.title}
          </button>
          <p className="mt-1 line-clamp-2 text-sm leading-5 sm:line-clamp-3 sm:leading-6 text-yj-body">
            {item.body}
          </p>
          {item.folded && item.folded.length > 1 && (
            <div
              data-testid="folded-sources"
              className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-full bg-[var(--yj-topic-bg)] px-2.5 py-1 text-xs text-[var(--yj-topic-fg)]"
            >
              {tr('同篇推荐 {{count}} 条', { count: item.folded.length })} ·{' '}
              {[...new Set(item.folded.map((f) => f.source))].join(sep)}
            </div>
          )}
          {aboutId && (
            <button
              type="button"
              data-action="about"
              onClick={() => onOpenAbout(aboutId)}
              className="mt-1.5 inline-flex min-h-9 items-center rounded-full bg-[var(--yj-topic-bg)] px-2.5 text-xs font-medium text-yj-link hover:bg-yj-pale"
            >
              {tr('关联：{{id}}（点击查看）', { id: aboutId })}
            </button>
          )}
        </div>
      </div>

      <div
        data-testid="review-actions"
        className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-yj-line pt-2 sm:mt-3 sm:gap-2 sm:pt-3"
      >
        {item.status !== 'accepted' && (
          <Button
            variant="primary"
            size="sm"
            data-action="accept"
            onClick={() => onAccept(item)}
          >
            <Check className="hidden h-4 w-4 min-[360px]:block" /> {tr('收录')}
          </Button>
        )}
        {item.status === 'accepted' && (
          <Button
            size="sm"
            variant="secondary"
            data-action="perspective"
            onClick={() => onOpenDetail(item)}
          >
            {tr('查看记录或追加观点')}
          </Button>
        )}
        {item.status === 'pending' && (
          <>
            <Button
              variant="secondary"
              size="sm"
              data-action="dismiss"
              onClick={() => onDismiss(item)}
            >
              {tr('忽略')}
            </Button>
            <div className="order-last grid w-full grid-cols-[1.3fr_1fr_1.2fr_auto] items-stretch gap-1 sm:order-none sm:contents">
              {REASON_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onDismiss(item, tag)}
                  data-action="reason"
                  className="min-h-10 rounded-2xl border border-yj-line bg-yj-soft px-1 text-xs sm:rounded-full sm:px-2.5 text-yj-muted hover:border-yj-blue hover:text-yj-link sm:min-h-8"
                >
                  {reasonTagLabel(tag, tr)}
                </button>
              ))}
              <CustomReasonBox
                key={item.id}
                initial=""
                placeholder={tr('自定义理由(选填)')}
                buttonLabel={tr('自定义忽略')}
                onSubmit={(custom) => onDismiss(item, custom)}
              />
            </div>
          </>
        )}
        {item.status === 'dismissed' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              data-action="restore"
              onClick={() => onRestore(item)}
            >
              <Undo2 className="h-4 w-4" /> {tr('恢复候选')}
            </Button>
            <div
              className="flex flex-wrap items-center gap-1.5"
              aria-label={tr('修改忽略理由')}
            >
              <span className="text-xs text-yj-muted">
                {tr('理由（点选/再点取消）：')}
              </span>
              {REASON_TAGS.map((tag) => {
                const active = activeTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onToggleReason(item, tag)}
                    className={
                      'min-h-9 rounded-full border px-2.5 text-xs sm:min-h-8 ' +
                      (active
                        ? 'border-yj-blue bg-yj-blue text-white'
                        : 'border-yj-line bg-yj-soft text-yj-muted hover:border-yj-blue')
                    }
                  >
                    {reasonTagLabel(tag, tr)}
                  </button>
                );
              })}
            </div>
            <CustomReasonBox
              key={item.id + '|' + item.reason}
              initial={customPart}
              placeholder={tr('自定义补充理由')}
              buttonLabel={tr('保存自定义')}
              onSubmit={(custom) =>
                onCustomReason(
                  item,
                  [...activeTags, custom].join('、').slice(0, REASON_MAX_LEN),
                )
              }
            />
          </div>
        )}
        <div className="ml-auto flex items-center gap-0 sm:gap-1">
          {!demo.active && item.url && (
            <button
              type="button"
              data-action="original"
              aria-label={tr('打开原文链接')}
              onClick={() => onOpenUrl(item.url)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-yj-muted hover:bg-yj-pale hover:text-yj-link"
            >
              <ExternalLink className="h-4 w-4" />
            </button>
          )}
          <Button
            variant="ghost"
            size="sm"
            data-action="detail"
            onClick={() => onOpenDetail(item)}
          >
            {tr('详情')}
          </Button>
        </div>
      </div>
    </li>
  );
}
