import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ReviewStats } from '@/lib/domain/stats.ts';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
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
    <div className="rounded-xl border border-yj-line bg-white p-3">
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
  const o = stats.overview;
  const rangeText =
    stats.days === null
      ? '全部历史（截至 ' + stats.endDate + '）'
      : stats.startDate + ' 至 ' + stats.endDate;
  return (
    <SectionCard
      title="总览（按报告日期）"
      badge={<span className="text-xs text-yj-muted">{rangeText}</span>}
      testId="stats-overview-card"
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricTile
          label="已收录"
          value={o.accepted}
          testId="stats-overview-accepted"
        />
        <MetricTile label="已忽略" value={o.dismissed} />
        <MetricTile label="待处理（未审）" value={o.pending} />
        <MetricTile label="已审收录率" value={pct(o.decidedAcceptRate)} />
      </div>
      <p className="text-sm text-yj-ink">
        去重前候选共 <span className="font-semibold">{o.total}</span> 条 ·
        交叉评议（about）共 {o.aboutTotal} 条：已收录 {o.aboutAccepted} · 待处理{' '}
        {o.aboutPending}
      </p>
      <p className="text-xs leading-5 text-yj-muted">
        已审收录率 = 已收录 ÷（已收录 +
        已忽略），未处理候选不计入分母。收录/忽略按当前去重感知状态计，同一来源被重复投递时不重复累加人工工作量。
      </p>
    </SectionCard>
  );
}

function SourceSection({ stats }: { stats: ReviewStats }) {
  return (
    <SectionCard title="各来源表现" testId="stats-sources">
      {stats.bySource.length === 0 ? (
        <p className="text-sm text-yj-muted">该时间窗口内暂无候选记录。</p>
      ) : (
        <ul className="space-y-2.5">
          {stats.bySource.map((r) => (
            <li key={r.source} className="rounded-xl border border-yj-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-all font-medium text-yj-ink">
                  {r.source}
                </span>
                <span className="shrink-0 text-xs font-medium text-yj-blue">
                  已审收录率 {pct(r.decidedAcceptRate)}
                </span>
              </div>
              {r.decidedAcceptRate !== null && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#eef4fe]">
                  <div
                    className="h-full rounded-full bg-yj-blue"
                    style={{
                      width: Math.max(2, Math.round(r.decidedAcceptRate * 100)) + '%',
                    }}
                  />
                </div>
              )}
              <p className="mt-1.5 text-xs text-yj-muted">
                投递 {r.total} · 收 {r.accepted} · 忽略 {r.dismissed} · 待审 {r.pending}
                {r.aboutCount > 0 ? ' · 含交叉评议 ' + r.aboutCount + ' 条' : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function ReasonSection({ stats }: { stats: ReviewStats }) {
  const sum = stats.reasons.reduce((acc, r) => acc + r.count, 0);
  return (
    <SectionCard title="忽略理由分布" testId="stats-reasons">
      {stats.reasons.length === 0 ? (
        <p className="text-sm text-yj-muted">窗口内暂无已忽略的候选。</p>
      ) : (
        <ul className="space-y-2">
          {stats.reasons.map((r) => (
            <li key={r.tag} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-yj-ink">{r.tag}</span>
                <span className="text-xs text-yj-muted">
                  {r.count} 次（{pct(sum > 0 ? r.count / sum : null)}）
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#f3f5f9]">
                <div
                  className="h-full rounded-full bg-[#5b8def]"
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
        组合标签按顿号/逗号拆开计数（历史旧标签也会照常显示）；空理由归入「未填理由」。「不感兴趣」多说明要按主题降权或减少跑偏来源，「无新意」多说明要提高研究贡献与证据门槛，「已看过」多说明要加去重或新证据门槛。
      </p>
    </SectionCard>
  );
}

function LatencySection({ stats }: { stats: ReviewStats }) {
  const l = stats.latency;
  return (
    <SectionCard title="忽略处理间隔" testId="stats-latency">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricTile label="当天（0 天）" value={l.sameDay} />
        <MetricTile label="隔天（1 天）" value={l.within1Day} />
        <MetricTile label="2–3 天" value={l.days2to3} />
        <MetricTile label="4 天及以上" value={l.over3Days} />
      </div>
      <p className="text-xs leading-5 text-yj-muted">
        基于窗口内 {l.totalMeasured} 条有人工忽略决策的候选（报告日期 →
        忽略日期相差天数，未审候选不计入）。间隔越长，越说明简报积压或时效价值低。
      </p>
    </SectionCard>
  );
}

export default function StatsWorkspace() {
  const controller = useController();
  const state = useControllerState();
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
          setError(toErrorMessage(err, '统计计算失败，请稍后重试'));
        }
      });
    return () => {
      alive = false;
    };
  }, [days, reloadTick, state.feed, controller]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-wide">统计</h1>
        <p className="mt-1 text-sm text-yj-muted">
          全部基于本机已同步数据即时计算，不联网、不打分；用来判断哪个来源和哪种反馈真正有用。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="统计时间窗口" className="flex flex-wrap gap-1.5">
          {(
            [
              [7, '近 7 天'],
              [14, '近 14 天'],
              [null, '全部时间'],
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
                  : 'bg-white text-yj-muted hover:bg-yj-pale hover:text-yj-blue')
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
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-white px-3 text-sm font-medium text-yj-muted hover:bg-yj-pale hover:text-yj-blue"
        >
          <RefreshCw className="h-4 w-4" /> 重新计算
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-yj-line bg-white p-3.5 text-sm text-yj-warn"
        >
          {error}
        </p>
      )}

      {!stats && !error && (
        <p data-testid="stats-loading" className="text-sm text-yj-muted">
          正在计算统计数据…
        </p>
      )}

      {stats && (
        <div data-testid="stats-overview" className="space-y-4">
          <OverviewSection stats={stats} />
          <SourceSection stats={stats} />
          <ReasonSection stats={stats} />
          <LatencySection stats={stats} />
          <SectionCard title="正向信号池">
            <p className="text-sm text-yj-ink">
              当前正式库中有星标记录{' '}
              <span className="font-semibold">{stats.positive.starredRecords}</span>{' '}
              条、研究问题{' '}
              <span className="font-semibold">{stats.positive.questionRecords}</span>{' '}
              个。
            </p>
            <p className="text-xs text-yj-muted">
              星标记录和已收录研究问题是 Agent 可读取的正向兴趣信号（经 records 接口返回
              starred 字段）；窗口按 UTC 日期边界划分报告日期。
            </p>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
