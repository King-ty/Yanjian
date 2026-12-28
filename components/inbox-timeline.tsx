import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { InboxGroup, InboxPeriod } from '@/lib/domain/inbox-groups.ts';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from './ui/button.tsx';

type RenderCard = (row: InboxGroup['rows'][number]) => ReactNode;

function Period({
  group,
  open,
  toggle,
  render,
}: {
  group: InboxGroup;
  open: boolean;
  toggle: () => void;
  render: RenderCard;
}) {
  const { tr } = useI18n();
  const id = useId();
  const paged = usePagedList(group.rows, group.key, 50);
  const label = {
    today: group.future ? tr('今天及以后') : tr('今天'),
    yesterday: tr('昨天'),
    recent: tr('近 7 天内其余日期'),
    earlier: tr('更早'),
  }[group.key];
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section data-period={group.key}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg text-left text-sm font-semibold text-yj-body hover:text-yj-link"
        >
          <Icon className="size-4 text-yj-muted" aria-hidden="true" />
          {label}
          <span
            className="rounded-md bg-yj-soft px-1.5 text-xs font-medium tabular-nums text-yj-muted"
            data-testid="period-count"
          >
            {group.rows.length}
          </span>
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open && <ul className="space-y-2 sm:space-y-3">{paged.shown.map(render)}</ul>}
        {open && paged.hasMore && (
          <div className="mt-3 flex justify-center">
            <Button
              variant="secondary"
              data-action="load-more"
              onClick={paged.loadMore}
            >
              {tr('加载更多（已显示 {{shown}} / {{total}} 条）', {
                shown: paged.shownCount,
                total: paged.total,
              })}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function InboxTimeline({
  groups,
  selected,
  render,
}: {
  groups: InboxGroup[];
  selected?: InboxPeriod;
  render: RenderCard;
}) {
  const [manual, setManual] = useState<InboxPeriod[] | null>(null);
  const visible = groups.filter((g) => g.rows.length);
  const open =
    manual && (!manual.length || visible.some((g) => manual.includes(g.key)))
      ? manual
      : selected
        ? [selected]
        : [];
  return (
    <div data-testid="candidate-list" className="space-y-1 [overflow-anchor:none]">
      {visible.map((group) => (
        <Period
          key={group.key}
          group={group}
          render={render}
          open={open.includes(group.key)}
          toggle={() =>
            setManual(
              open.includes(group.key)
                ? open.filter((k) => k !== group.key)
                : [...open, group.key],
            )
          }
        />
      ))}
    </div>
  );
}
