import { useEffect, useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { RefreshCw } from 'lucide-react';
import type { ReviewStats } from '@/lib/domain/stats.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { usePagedList } from '@/hooks/use-paged-list.ts';
import { useCalendarDay } from '@/hooks/use-calendar-day.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { reasonTagLabel } from '@/lib/i18n/labels.ts';
import { SectionCard } from './ui/section-card.tsx';

const pct = (rate: number | null): string =>
  rate === null ? '—' : Math.round(rate * 100) + '%';

function MetricTile({
  label,
  value,
  testId,
}: {
  label: string;
  value: string | number;
  testId?: string;
}) {
  return (
    <div className="rounded-xl border border-yj-line bg-yj-surface p-3">
      <div className="text-xs text-yj-muted">{label}</div>
      <div
        className="mt-1 text-xl font-bold text-yj-ink"
        {...(testId ? { 'data-testid': testId } : {})}
      >
        {value}
      </div>
    </div>
  );
}

function OverviewSection({ stats }: { stats: ReviewStats }) {
  const { tr } = useI18n();
  const o = stats.overview;
  const rangeText =
    stats.days === null
      ? tr('全部历史（截至 {{date}}）', { date: stats.endDate })
      : tr('{{start}} 至 {{end}}', { start: stats.startDate, end: stats.endDate });
  return (
    <SectionCard
      title={tr('总览（按报告日期）')}
      badge={<span className="text-xs text-yj-muted">{rangeText}</span>}
      testId="stats-overview-card"
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricTile
          label={tr('已收录')}
          value={o.accepted}
          testId="stats-overview-accepted"
        />
        <MetricTile label={tr('已忽略')} value={o.dismissed} />
        <MetricTile label={tr('待处理（未审）')} value={o.pending} />
        <MetricTile
          label={tr('已审收录率')}
          value={
            o.decidedAcceptRate === null ? tr('暂无数据') : pct(o.decidedAcceptRate)
          }
        />
      </div>
      <p className="text-sm text-yj-ink">
        {tr('审核列表共 {{count}} 条 · 普通推荐按篇去重，独立评议逐条计数。', {
          count: o.total,
        })}
      </p>
      <p data-testid="paper-sample" className="text-sm font-medium text-yj-link">
        {tr('论文 {{total}} 篇 · 已审 {{reviewed}} 篇 · 收录 {{accepted}} 篇', {
          total: o.paperTotal,
          reviewed: o.paperReviewed,
          accepted: o.paperAccepted,
        })}
      </p>
      <p className="text-sm text-yj-body" data-testid="about-sample">
        {tr(
          '独立评议 {{total}} 条 · 收录 {{accepted}} · 忽略 {{dismissed}} · 待审 {{pending}}',
          {
            total: o.aboutTotal,
            accepted: o.aboutAccepted,
            pending: o.aboutPending,
            dismissed: o.aboutTotal - o.aboutAccepted - o.aboutPending,
          },
        )}
      </p>
      <p className="text-xs leading-5 text-yj-muted">
        {tr('按推荐日期统计当前结果。收录率只计算已审论文，每篇计一次。')}
      </p>
    </SectionCard>
  );
}

function SourceSection({ stats }: { stats: ReviewStats }) {
  const { tr } = useI18n();
  const paged = usePagedList(stats.bySource, stats.startDate + '-' + stats.endDate, 20);
  return (
    <SectionCard title={tr('各来源表现')} testId="stats-sources">
      {stats.bySource.length === 0 ? (
        <p className="text-sm text-yj-muted">{tr('该时间窗口内暂无候选记录。')}</p>
      ) : (
        <>
          <p className="text-xs leading-5 text-yj-muted">
            {tr(
              '每次投递都计数。独家和多来源按窗口内的论文统计。重复率为同一来源多投的次数除以该来源的论文投递量。',
            )}
          </p>
          <ul className="space-y-2.5">
            {paged.shown.map((r) => (
              <li
                key={r.source}
                className="rounded-xl border border-yj-line p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-all font-semibold text-yj-ink">
                    {r.source}
                  </span>
                  <span className="text-sm font-semibold text-yj-link">
                    {tr('已审收录率 {{rate}}', {
                      rate:
                        r.decidedAcceptRate === null
                          ? tr('暂无数据')
                          : pct(r.decidedAcceptRate),
                    })}
                  </span>
                </div>
                {r.decidedAcceptRate !== null && (
                  <div className="my-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--yj-topic-bg)]">
                    <div
                      className="h-full rounded-full bg-yj-blue"
                      style={{ width: pct(r.decidedAcceptRate) }}
                    />
                  </div>
                )}
                <div className="mt-2 space-y-1 text-xs leading-5 text-yj-body">
                  <p>
                    {tr(
                      '投递 {{total}} 条 · 论文 {{papers}} 次 · 独立评议 {{about}} 条',
                      {
                        total: r.total,
                        papers: r.paperDeliveries,
                        about: r.aboutCount,
                      },
                    )}
                  </p>
                  <p>
                    {tr(
                      '论文 {{total}} 篇 · 已审 {{reviewed}} 篇 · 收录 {{accepted}} 篇',
                      {
                        total: r.paperTotal,
                        reviewed: r.paperReviewed,
                        accepted: r.accepted,
                      },
                    )}
                  </p>
                  {r.paperDeliveries > 0 && (
                    <div className="flex flex-wrap gap-x-4 text-yj-muted">
                      <span>
                        {tr('独家 {{exclusive}} 篇 · 多来源 {{shared}} 篇', {
                          exclusive: r.exclusive,
                          shared: r.shared,
                        })}
                      </span>
                      <span>
                        {tr('同来源重复 {{count}} 次 · 重复率 {{rate}}', {
                          count: r.repeats,
                          rate: pct(r.repeatRate),
                        })}
                      </span>
                    </div>
                  )}
                </div>
                <details
                  className="mt-1 border-t border-yj-line"
                  data-testid="source-trend"
                >
                  <summary className="min-h-11 cursor-pointer py-3 font-medium text-yj-link">
                    {stats.days === null
                      ? tr('按推荐月查看趋势')
                      : tr('按推荐日查看趋势')}
                  </summary>
                  <table className="w-full table-fixed text-right text-xs leading-5 tabular-nums text-yj-ink [overflow-wrap:anywhere]">
                    <caption className="mb-2 text-left text-yj-muted">
                      {tr('各期独立去重，显示有投递的日期。')}
                    </caption>
                    <thead>
                      <tr className="text-yj-muted">
                        <th
                          scope="col"
                          className="w-[34%] text-left"
                          aria-label={tr('推荐日期')}
                        >
                          {tr('日期')}
                        </th>
                        <th
                          scope="col"
                          className="w-[18%] text-center"
                          aria-label={tr('投递量')}
                        >
                          {tr('投递数')}
                        </th>
                        <th
                          scope="col"
                          className="w-[29%]"
                          aria-label={tr('收录 / 已审论文')}
                        >
                          {tr('收 / 审')}
                        </th>
                        <th scope="col" aria-label={tr('已审收录率')}>
                          {tr('收录率')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.trend.map((point) => (
                        <tr key={point.date} className="border-t border-yj-line">
                          <th scope="row" className="py-2 text-left font-normal">
                            {point.date}
                          </th>
                          <td className="text-center">{point.total}</td>
                          <td>
                            {point.accepted} / {point.paperReviewed}
                          </td>
                          <td className="font-medium text-yj-link">
                            {point.decidedAcceptRate === null
                              ? tr('暂无数据')
                              : pct(point.decidedAcceptRate)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </li>
            ))}
          </ul>
          {paged.hasMore && (
            <button
              type="button"
              className="min-h-11 text-yj-link"
              onClick={paged.loadMore}
            >
              {tr('查看更多来源')}
            </button>
          )}
        </>
      )}
    </SectionCard>
  );
}

function ReasonSection({ stats }: { stats: ReviewStats }) {
  const { tr } = useI18n();
  const sum = stats.reasons.reduce((acc, r) => acc + r.count, 0);
  return (
    <SectionCard title={tr('忽略理由分布')} testId="stats-reasons">
      {stats.reasons.length === 0 ? (
        <p className="text-sm text-yj-muted">{tr('窗口内暂无已忽略的候选。')}</p>
      ) : (
        <ul className="space-y-2">
          {stats.reasons.map((r) => (
            <li key={r.tag} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-yj-ink">{reasonTagLabel(r.tag, tr)}</span>
                <span className="text-xs text-yj-muted">
                  {tr('{{count}} 次（{{rate}}）', {
                    count: r.count,
                    rate: pct(sum > 0 ? r.count / sum : null),
                  })}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-yj-soft">
                <div
                  className="h-full rounded-full bg-yj-blue"
                  style={{
                    width: Math.max(3, Math.round((r.count / (sum || 1)) * 100)) + '%',
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-yj-muted">
        {tr('同篇只计算一次。组合理由按标签分别统计，未填写时单列。')}
      </p>
    </SectionCard>
  );
}

function LatencySection({ stats }: { stats: ReviewStats }) {
  const { tr } = useI18n();
  const l = stats.latency;
  return (
    <SectionCard title={tr('忽略处理间隔')} testId="stats-latency">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricTile label={tr('当天（0 天）')} value={l.sameDay} />
        <MetricTile label={tr('隔天（1 天）')} value={l.within1Day} />
        <MetricTile label={tr('2–3 天')} value={l.days2to3} />
        <MetricTile label={tr('4 天及以上')} value={l.over3Days} />
      </div>
      <p className="text-xs leading-5 text-yj-muted">
        {tr('按窗口内首次推荐到本地忽略日期计算，共 {{count}} 条人工忽略。', {
          count: l.totalMeasured,
        })}
      </p>
    </SectionCard>
  );
}

export default function StatsWorkspace() {
  const controller = useController();
  const state = useControllerState();
  const { tr } = useI18n();
  const today = useCalendarDay();
  const [days, setDays] = useState<number | null>(14);
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    controller.actions
      .reviewStats(days)
      .then((res) => {
        if (alive) {
          setError('');
          setStats(res);
        }
      })
      .catch((err: unknown) => {
        if (alive) {
          setStats(null);
          setError(bridgeErrorText(err, tr, tr('统计计算失败，请稍后重试')));
        }
      });
    return () => {
      alive = false;
    };
  }, [today, days, reloadTick, state.feed, controller, tr]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-wide text-yj-ink">
          {tr('统计')}
        </h1>
        <p className="mt-1 text-sm text-yj-muted">
          {tr(
            '全部基于本机已同步数据即时计算，不联网、不打分；用来判断哪个来源和哪种反馈真正有用。',
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={tr('统计时间窗口')}
          className="flex flex-wrap gap-1.5"
        >
          {(
            [
              [7, tr('近 7 天')],
              [14, tr('近 14 天')],
              [null, tr('全部时间')],
            ] as Array<[number | null, string]>
          ).map(([d, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={days === d}
              onClick={() => {
                setError('');
                setDays(d);
              }}
              className={
                'min-h-11 rounded-lg px-3.5 text-sm font-medium transition-colors ' +
                (days === d
                  ? 'bg-yj-blue text-white'
                  : 'bg-yj-surface text-yj-muted hover:bg-yj-pale hover:text-yj-link')
              }
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            setError('');
            setReloadTick((n) => n + 1);
          }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-yj-surface px-3 text-sm font-medium text-yj-muted hover:bg-yj-pale hover:text-yj-link"
        >
          <RefreshCw className="h-4 w-4" /> {tr('重新计算')}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-yj-line bg-yj-surface p-3.5 text-sm text-yj-warn"
        >
          {error}
        </p>
      )}

      {!stats && !error && (
        <p data-testid="stats-loading" className="text-sm text-yj-muted">
          {tr('正在计算统计数据…')}
        </p>
      )}

      {stats && (
        <div data-testid="stats-overview" className="space-y-4">
          <OverviewSection stats={stats} />
          <SourceSection stats={stats} />
          <ReasonSection stats={stats} />
          <LatencySection stats={stats} />
          <SectionCard title={tr('正向信号池')}>
            <p className="text-sm text-yj-ink">
              {tr(
                '当前正式库中有星标记录 {{starred}} 条、研究问题 {{questions}} 个。',
                {
                  starred: stats.positive.starredRecords,
                  questions: stats.positive.questionRecords,
                },
              )}
            </p>
            <p className="text-xs text-yj-muted">
              {tr(
                'Agent 可读取星标和研究问题。统计窗口按本地日历划分，推荐日期沿用报告中的日期。',
              )}
            </p>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
