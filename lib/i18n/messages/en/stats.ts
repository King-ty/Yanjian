import type { zhStats } from '../zh/stats.ts';

export const enStats: Record<keyof typeof zhStats, string> = {
  '全部历史（截至 {{date}}）': 'All history (up to {{date}})',
  '{{start}} 至 {{end}}': '{{start}} to {{end}}',
  '总览（按报告日期）': 'Overview (by report date)',
  已审收录率: 'Reviewed accept rate',
  '待处理（未审）': 'Pending (unreviewed)',
  待处理: 'Pending',
  '去重前候选共 {{total}} 条 · 交叉评议（about）共 {{about}} 条：已收录 {{accepted}} · 待处理 {{pending}}':
    'Candidates before dedup: {{total}} · Cross-reviews (about): {{about}} (accepted {{accepted}}, pending {{pending}})',
  '已审收录率 = 已收录 ÷（已收录 + 已忽略），未处理候选不计入分母。收录/忽略按当前去重感知状态计，同一来源被重复投递时不重复累加人工工作量。':
    'Reviewed accept rate = accepted / (accepted + dismissed); unreviewed candidates are excluded. Counts reflect dedup-aware current status, so repeated submissions of the same source do not inflate human review effort.',
  各来源表现: 'Performance by source',
  '该时间窗口内暂无候选记录。': 'No candidates in this time window.',
  '已审收录率 {{rate}}': 'Accept rate {{rate}}',
  '投递 {{total}} · 收 {{accepted}} · 忽略 {{dismissed}} · 待审 {{pending}}':
    'Submitted {{total}} · Accepted {{accepted}} · Dismissed {{dismissed}} · Pending {{pending}}',
  ' · 含交叉评议 {{count}} 条': ' · incl. {{count}} cross-review(s)',
  忽略理由分布: 'Dismiss reason breakdown',
  '窗口内暂无已忽略的候选。': 'No dismissed candidates in this window.',
  '{{count}} 次（{{rate}}）': '{{count}} times ({{rate}})',
  '组合标签按顿号/逗号拆开计数（历史旧标签也会照常显示）；空理由归入「未填理由」。「不感兴趣」多说明要按主题降权或减少跑偏来源，「无新意」多说明要提高研究贡献与证据门槛，「已看过」多说明要加去重或新证据门槛。':
    'Combined tags are split by comma/dunhao (legacy tags still shown); empty reasons count under "No reason given". "Not interested" suggests down-weighting a topic or noisy source; "Not novel" suggests raising contribution/evidence bar; "Already seen" suggests stronger dedup or requiring new evidence.',
  忽略处理间隔: 'Dismiss review latency',
  '当天（0 天）': 'Same day (0d)',
  '隔天（1 天）': 'Next day (1d)',
  '2–3 天': '2–3 days',
  '4 天及以上': '4+ days',
  '基于窗口内 {{count}} 条有人工忽略决策的候选（报告日期 → 忽略日期相差天数，未审候选不计入）。间隔越长，越说明简报积压或时效价值低。':
    'Based on {{count}} candidates dismissed by a human in this window (days from report date to dismiss date, unreviewed excluded). Longer latency suggests digest backlog or lower timeliness value.',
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
  '星标记录和已收录研究问题是 Agent 可读取的正向兴趣信号（经 records 接口返回 starred 字段）；窗口按 UTC 日期边界划分报告日期。':
    'Starred records and accepted research questions are positive interest signals agents can read (via the starred field of the records API). Report dates use UTC day boundaries.',
};
