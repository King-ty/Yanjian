import { useState } from 'react';
import { ExternalLink, Undo2, Check } from 'lucide-react';
import type { CandidateItem } from '@/lib/domain/types.ts';
import { REASON_MAX_LEN, REASON_TAGS, reasonParts } from '@/lib/domain/feedback.ts';
import { Button } from './ui/button.tsx';

export interface CandidateCardProps {
  item: CandidateItem;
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
  const [text, setText] = useState(props.initial);
  const submit = () => {
    const clean = text.trim();
    if (clean) props.onSubmit(clean);
  };
  return (
    <div className="flex w-full items-center gap-1.5 sm:w-auto">
      <input
        type="text"
        aria-label="自定义忽略理由"
        placeholder={props.placeholder}
        value={text}
        maxLength={REASON_MAX_LEN}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        className="min-h-9 w-full min-w-0 rounded-full border border-yj-line bg-white px-2.5 text-xs text-yj-ink placeholder:text-yj-muted focus:border-yj-blue sm:min-h-8 sm:w-44"
      />
      <button
        type="button"
        data-action="custom-reason"
        onClick={submit}
        className="min-h-9 shrink-0 rounded-full border border-yj-line bg-[#f6f8fb] px-2.5 text-xs text-yj-muted hover:border-yj-blue hover:text-yj-blue sm:min-h-8"
      >
        {props.buttonLabel}
      </button>
    </div>
  );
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
}: CandidateCardProps) {
  const aboutId = item.about;
  const parts = reasonParts(item.reason);
  const activeTags = parts.filter((p) => REASON_TAG_SET.has(p));
  const customPart = parts.filter((p) => !REASON_TAG_SET.has(p)).join('、');

  return (
    <li
      data-candidate-id={item.id}
      className="rounded-2xl border border-yj-line bg-white p-3.5 shadow-[0_1px_2px_rgba(26,41,62,0.03)] transition-shadow hover:shadow-sm sm:p-4"
    >
      <div className="flex items-start gap-3">
        <span
          className={
            'mt-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-serif text-base ' +
            (item.category === '论文'
              ? 'bg-[#e9f0ff] text-[#205ed9]'
              : item.category === '研究'
                ? 'bg-[#e4f6f1] text-[#197260]'
                : item.category === '开源'
                  ? 'bg-[#fff1d7] text-[#925314]'
                  : 'bg-[#f1ebff] text-[#7047aa]')
          }
        >
          {item.category.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-yj-muted">
            <span className="rounded bg-[#eef4fe] px-1.5 py-0.5 text-[#3a5887]">
              {item.topic}
            </span>
            <span>{item.category}</span>
            <span>·</span>
            <span>{item.source || item.task}</span>
            <span>·</span>
            <time>{item.date}</time>
            {item.status !== 'pending' && (
              <span
                className={
                  'rounded px-1.5 py-0.5 font-medium ' +
                  (item.status === 'accepted'
                    ? 'bg-[#e4f6f1] text-[#197260]'
                    : 'bg-[#fff4f0] text-yj-warn')
                }
              >
                {item.status === 'accepted'
                  ? '已收录'
                  : `已忽略${item.reason ? ' · ' + item.reason : ''}`}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenDetail(item)}
            className="mt-1.5 block min-h-11 w-full text-left text-[16px] font-semibold leading-snug text-yj-ink hover:text-yj-blue"
          >
            {item.title}
          </button>
          <p className="mt-1 line-clamp-3 text-sm leading-6 text-[#3d4c63]">
            {item.body}
          </p>
          {item.folded && item.folded.length > 1 && (
            <div
              data-testid="folded-sources"
              className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-full bg-[#eef4fe] px-2.5 py-1 text-xs text-yj-blue"
            >
              同源合并 {item.folded.length} 条 ·{' '}
              {[...new Set(item.folded.map((f) => f.source))].join('、')}
            </div>
          )}
          {aboutId && (
            <button
              type="button"
              data-action="about"
              onClick={() => onOpenAbout(aboutId)}
              className="mt-1.5 inline-flex min-h-9 items-center rounded-full bg-[#eef4fe] px-2.5 text-xs font-medium text-yj-blue hover:bg-yj-pale"
            >
              关联：{aboutId}（点击查看）
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-yj-line pt-3">
        {item.status !== 'accepted' && (
          <Button
            variant="primary"
            size="sm"
            data-action="accept"
            onClick={() => onAccept(item)}
          >
            <Check className="h-4 w-4" /> 收录
          </Button>
        )}
        {item.status !== 'dismissed' && (
          <>
            <Button
              variant="secondary"
              size="sm"
              data-action="dismiss"
              onClick={() => onDismiss(item)}
            >
              忽略
            </Button>
            <div className="flex flex-wrap items-center gap-1.5">
              {REASON_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onDismiss(item, tag)}
                  className="min-h-9 rounded-full border border-yj-line bg-[#f6f8fb] px-2.5 text-xs text-yj-muted hover:border-yj-blue hover:text-yj-blue sm:min-h-8"
                >
                  {tag}
                </button>
              ))}
            </div>
            <CustomReasonBox
              key={item.id}
              initial=""
              placeholder="自定义理由(选填)"
              buttonLabel="自定义忽略"
              onSubmit={(custom) => onDismiss(item, custom)}
            />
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
              <Undo2 className="h-4 w-4" /> 恢复候选
            </Button>
            <div
              className="flex flex-wrap items-center gap-1.5"
              aria-label="修改忽略理由"
            >
              <span className="text-xs text-yj-muted">理由（点选/再点取消）：</span>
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
                        : 'border-yj-line bg-[#f6f8fb] text-yj-muted hover:border-yj-blue')
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
            <CustomReasonBox
              key={item.id + '|' + item.reason}
              initial={customPart}
              placeholder="自定义补充理由"
              buttonLabel="保存自定义"
              onSubmit={(custom) =>
                onCustomReason(
                  item,
                  [...activeTags, custom].join('、').slice(0, REASON_MAX_LEN),
                )
              }
            />
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          {item.url && (
            <button
              type="button"
              aria-label="打开原文链接"
              onClick={() => onOpenUrl(item.url)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-yj-muted hover:bg-yj-pale hover:text-yj-blue"
            >
              <ExternalLink className="h-4 w-4" />
            </button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onOpenDetail(item)}>
            详情
          </Button>
        </div>
      </div>
    </li>
  );
}
