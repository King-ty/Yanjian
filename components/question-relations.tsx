import { useDemoMode } from './demo-context.tsx';
import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { indexQuestionRelations } from '@/lib/domain/question-relations.ts';
import type { ProjectedFeed } from '@/lib/domain/projection.ts';
import { displayReason, kindLabel } from '@/lib/i18n/labels.ts';
import { Button } from './ui/button.tsx';

const reads = new WeakMap<ProjectedFeed, ReturnType<typeof build>>();
function build(feed: ProjectedFeed) {
  return indexQuestionRelations(feed.records, feed.items);
}
function relations(feed: ProjectedFeed, id: string) {
  let read = reads.get(feed);
  if (!read) {
    read = build(feed);
    reads.set(feed, read);
  }
  return read(id);
}

function Original({ item }: { item: { id: string; body: string; url: string } }) {
  const { tr } = useI18n();
  const demo = useDemoMode();
  return (
    <div className="space-y-1 border-t border-yj-line pt-2">
      <div className="whitespace-pre-wrap text-sm leading-6 text-yj-body">
        {item.body}
      </div>
      <div className="text-xs text-yj-muted">{item.id}</div>
      {!demo.active && item.url && (
        <a
          className="inline-flex min-h-11 items-center text-sm text-yj-link underline"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {tr('原文链接')}
        </a>
      )}
    </div>
  );
}

export function QuestionRelations({ id, title }: { id: string; title: string }) {
  const { feed } = useControllerState();
  const { tr, locale } = useI18n();
  const { linked, discussion } = useMemo(() => relations(feed, id), [feed, id]);
  const [panel, setPanel] = useState<'linked' | 'discussion' | null>(null);
  const [expanded, setExpanded] = useState('');
  const [open, setOpen] = useState(false);
  const active = panel ?? (linked.length ? 'linked' : 'discussion');
  const items = usePagedList<(typeof linked)[number] | (typeof discussion)[number]>(
    active === 'linked' ? linked : discussion,
    id + active,
    10,
  );
  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-yj-line [overflow-wrap:anywhere]"
      data-testid="question-relations"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between gap-1 bg-yj-pale px-3 py-2 text-left text-sm font-medium text-yj-link"
      >
        {tr('关联资料 {{records}} · 讨论 {{comments}}', {
          records: linked.length,
          comments: discussion.length,
        })}
        <ChevronDown
          aria-hidden
          className={'h-4 w-4 shrink-0 ' + (open ? 'rotate-180' : '')}
        />
      </button>
      {open && (
        <div className="space-y-2 p-2.5">
          <h3 className="text-sm font-semibold text-yj-ink">{title}</h3>
          <p className="text-xs leading-5 text-yj-muted">
            {tr('只显示明确关联的记录和回复，不含关键词匹配。')}
          </p>
          <div className="flex flex-wrap gap-1 rounded-lg bg-yj-soft p-1">
            {(['linked', 'discussion'] as const).map((key) => (
              <button
                type="button"
                key={key}
                className={
                  'min-h-11 grow rounded-md px-1.5 text-sm font-medium ' +
                  (key === active
                    ? 'bg-yj-surface text-yj-ink shadow-sm'
                    : 'text-yj-muted')
                }
                aria-pressed={active === key}
                onClick={() => {
                  setPanel(key);
                  setExpanded('');
                }}
              >
                {key === 'linked' ? tr('正式关联') : tr('评议与回复')}
              </button>
            ))}
          </div>
          {!items.total && (
            <p className="py-2 text-center text-sm text-yj-muted">
              {tr('此处还没有内容')}
            </p>
          )}
          <ol className="divide-y divide-yj-line">
            {items.shown.map((row) => {
              const reply = 'item' in row ? row : null;
              const item = 'item' in row ? row.item : row;
              const current = expanded === item.id;
              const label =
                'kind' in item
                  ? kindLabel(item.kind, tr)
                  : item.status === 'accepted'
                    ? tr('已收录')
                    : item.status === 'dismissed'
                      ? tr('已忽略')
                      : tr('待确认');
              return (
                <li
                  key={item.id}
                  className={
                    reply && reply.depth > 1
                      ? 'ml-2 border-l-2 border-yj-line pl-2'
                      : ''
                  }
                  data-relation={item.id}
                >
                  <button
                    type="button"
                    className="block min-h-11 w-full space-y-1 py-2.5 text-left"
                    aria-expanded={current}
                    onClick={() => setExpanded(current ? '' : item.id)}
                  >
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-yj-muted">
                      <span className="font-medium text-yj-link">{label}</span>
                      {'date' in item && <span>{item.source || item.task}</span>}
                      <time>
                        {'date' in item ? item.date : item.updatedAt.slice(0, 10)}
                      </time>
                    </span>
                    <span className="flex items-center justify-between gap-1 text-sm font-medium text-yj-ink">
                      {item.title}
                      <ChevronDown
                        aria-hidden
                        className={'h-4 w-4 shrink-0 ' + (current ? 'rotate-180' : '')}
                      />
                    </span>
                    {reply && reply.about !== id && (
                      <span className="block text-xs text-yj-muted">
                        {tr('回复 {{name}}', {
                          name: reply.parentTitle || reply.about,
                        })}
                      </span>
                    )}
                    {reply && (reply.cycle || reply.missing) && (
                      <span className="block text-xs text-yj-warn">
                        {reply.cycle ? tr('循环引用') : tr('引用不存在')}
                      </span>
                    )}
                    {'reason' in item && item.status === 'dismissed' && item.reason && (
                      <span className="block text-xs text-yj-warn">
                        {tr('忽略原因 · {{reason}}', {
                          reason: displayReason(
                            item.reason,
                            tr,
                            locale === 'en' ? ', ' : '、',
                          ),
                        })}
                      </span>
                    )}
                  </button>
                  {current && <Original item={item} />}
                </li>
              );
            })}
          </ol>
          {items.hasMore && (
            <Button onClick={items.loadMore}>
              {tr('加载更多（已显示 {{shown}} / {{total}} 条）', {
                shown: items.shownCount,
                total: items.total,
              })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
