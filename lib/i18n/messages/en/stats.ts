import type { zhStats } from '../zh/stats.ts';

export const enStats: Record<keyof typeof zhStats, string> = {
  '全部历史（截至 {{date}}）': 'All history (up to {{date}})',
  '{{start}} 至 {{end}}': '{{start}} to {{end}}',
  '总览（按报告日期）': 'Overview (by report date)',
  已审收录率: 'Reviewed accept rate',
  '待处理（未审）': 'Pending (unreviewed)',
  待处理: 'Pending',
  各来源表现: 'Performance by source',
  '该时间窗口内暂无候选记录。': 'No candidates in this time window.',
  '已审收录率 {{rate}}': 'Accept rate {{rate}}',
  忽略理由分布: 'Dismiss reason breakdown',
  '窗口内暂无已忽略的候选。': 'No dismissed candidates in this window.',
  '{{count}} 次（{{rate}}）': '{{count}} times ({{rate}})',
  忽略处理间隔: 'Dismiss review latency',
  '当天（0 天）': 'Same day (0d)',
  '隔天（1 天）': 'Next day (1d)',
  '2–3 天': '2–3 days',
  '4 天及以上': '4+ days',
  '全部基于本机已同步数据即时计算，不联网、不打分；用来判断哪个来源和哪种反馈真正有用。':
    'Computed instantly from locally synced data — no network, no scoring — to show which sources and feedback signals actually help.',
  统计时间窗口: 'Time window',
  '近 7 天': 'Last 7 days',
  '近 14 天': 'Last 14 days',
  全部时间: 'All time',
  重新计算: 'Recalculate',
  '统计计算失败，请稍后重试': 'Stats calculation failed. Please try again.',
  '正在计算统计数据…': 'Calculating stats…',
  正向信号池: 'Positive signals',
  '当前正式库中有星标记录 {{starred}} 条、研究问题 {{questions}} 个。':
    'Library currently has {{starred}} starred records and {{questions}} research questions.',
  'Agent 可读取星标和研究问题。统计窗口按本地日历划分，推荐日期沿用报告中的日期。':
    'Agents can read stars and research questions. Windows follow the local calendar and use the dates on the reports.',
  暂无数据: 'No data yet',
  '审核列表共 {{count}} 条 · 普通推荐按篇去重，独立评议逐条计数。':
    'Review cards {{count}} · one per work, plus individual comments.',
  '论文 {{total}} 篇 · 已审 {{reviewed}} 篇 · 收录 {{accepted}} 篇':
    'Papers {{total}} · Reviewed {{reviewed}} · Accepted {{accepted}}',
  '独立评议 {{total}} 条 · 收录 {{accepted}} · 忽略 {{dismissed}} · 待审 {{pending}}':
    'Comments {{total}} · Accepted {{accepted}} · Dismissed {{dismissed}} · Pending {{pending}}',
  '按推荐日期统计当前结果。收录率只计算已审论文，每篇计一次。':
    'Grouped by recommendation date using current outcomes. Acceptance uses reviewed papers only, counted once each.',
  '每次投递都计数。独家和多来源按窗口内的论文统计。重复率为同一来源多投的次数除以该来源的论文投递量。':
    'All deliveries count. Exclusive and shared papers use this window. Repeat rate divides extra deliveries by paper deliveries from that source.',
  '投递 {{total}} 条 · 论文 {{papers}} 次 · 独立评议 {{about}} 条':
    'Deliveries {{total}} · Paper submissions {{papers}} · Comments {{about}}',
  '独家 {{exclusive}} 篇 · 多来源 {{shared}} 篇':
    'Exclusive {{exclusive}} · Shared {{shared}}',
  '同来源重复 {{count}} 次 · 重复率 {{rate}}':
    'Repeat submissions {{count}} · Repeat rate {{rate}}',
  按推荐日查看趋势: 'Daily delivery trend',
  按推荐月查看趋势: 'Monthly delivery trend',
  '各期独立去重，显示有投递的日期。':
    'Each period counts distinct papers separately. Only periods with deliveries are shown.',
  推荐日期: 'Recommendation date',
  投递量: 'Deliveries',
  '收录 / 已审论文': 'Accepted / reviewed papers',
  查看更多来源: 'Show more sources',
  '按窗口内首次推荐到本地忽略日期计算，共 {{count}} 条人工忽略。':
    'From the first recommendation in the window to the local dismissal date, across {{count}} manual dismissals.',
  '同篇只计算一次。组合理由按标签分别统计，未填写时单列。':
    'Each work counts once. Combined reasons count once per tag. Missing reasons appear separately.',
  日期: 'Date',
  投递数: 'Sent',
  '收 / 审': 'Kept / Seen',
  收录率: 'Rate',
};
