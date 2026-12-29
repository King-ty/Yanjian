import type { CheckResult, WatchCheck } from '@/lib/domain/check-history.ts';
import { isCheckSuccess } from '@/lib/domain/check-history.ts';
import { useI18n } from '@/hooks/use-i18n.ts';

export function CheckHistory({
  checks,
  lastSuccessAt,
}: {
  checks: WatchCheck[];
  lastSuccessAt: number;
}) {
  const { tr, locale } = useI18n();
  const labels: Record<CheckResult, string> = {
    baseline: tr('已建立检查基线'),
    'no-new': tr('没有新增候选'),
    'foreground-no-notify': tr('前台已检查'),
    notified: tr('已发送提醒'),
    'notify-blocked': tr('通知权限受限'),
    incomplete: tr('读取不完整'),
    'fetch-failed': tr('检查网络或服务状态'),
    limited: tr('检查受到限流'),
    unauthorized: tr('仓库不存在或无权读取'),
    disabled: tr('检查已关闭'),
    unsupported: tr('当前平台不支持'),
    'not-configured': tr('未配置检查仓库'),
    'credential-unavailable': tr('无法读取授权'),
  };
  const time = (at: number) =>
    new Date(at).toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  const format = (item: WatchCheck) => (
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
      <span
        className={isCheckSuccess(item.result) ? 'text-yj-success' : 'text-yj-amber'}
      >
        {labels[item.result]}
      </span>
      <span className="tabular-nums text-yj-muted">
        {tr('候选数 {{count}}', { count: item.found })} · {item.ms} ms
        {item.status >= 400 ? ' · HTTP ' + item.status : ''}
      </span>
    </div>
  );
  return (
    <div
      className="space-y-2 rounded-xl border border-yj-line bg-yj-surface p-3"
      data-testid="watch-history"
    >
      <p className="text-xs text-yj-muted">
        {tr('上次成功检查')} ·{' '}
        {lastSuccessAt ? time(lastSuccessAt) : tr('尚无成功记录')}
      </p>
      {checks[0] && format(checks[0])}
      <details>
        <summary className="cursor-pointer py-2 text-sm font-medium text-yj-link">
          {tr('本机检查记录')} · {checks.length} / 20
        </summary>
        <ol
          className="max-h-80 divide-y divide-yj-line overflow-y-auto"
          aria-label={tr('本机检查记录')}
        >
          {checks.map((item, index) => (
            <li key={item.at + '-' + index} className="space-y-1 py-2">
              <time
                dateTime={new Date(item.at).toISOString()}
                className="text-xs text-yj-muted"
              >
                {time(item.at)}
              </time>
              {format(item)}
            </li>
          ))}
        </ol>
        {!checks.length && (
          <p className="text-xs text-yj-muted">{tr('尚无检查记录')}</p>
        )}
      </details>
    </div>
  );
}
