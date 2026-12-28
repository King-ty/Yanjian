import { useEffect, useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { Bell } from 'lucide-react';
import { useController } from '@/hooks/controller-context.tsx';
import type {
  NotificationSettings,
  NotificationViewState,
} from '@/lib/app/notification-coordinator.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';
import { SectionCard } from '../ui/section-card.tsx';
import { Field } from '../ui/input.tsx';

function suggestNextTime(existing: string[]): string {
  const set = new Set(existing);
  const last = existing[existing.length - 1] || '09:00';
  const [lh, lm] = last.split(':').map(Number);
  for (let step = 1; step <= 24; step++) {
    const h = (lh + step) % 24;
    const candidate = `${String(h).padStart(2, '0')}:${String(lm || 0).padStart(2, '0')}`;
    if (!set.has(candidate)) return candidate;
  }
  return '12:00';
}

export function NotificationsSection() {
  const controller = useController();
  const { tr, locale } = useI18n();
  const [view, setView] = useState<NotificationViewState>(() =>
    controller.getNotificationState(),
  );
  const [msg, setMsg] = useState('');
  const [localErr, setLocalErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!controller.supportsNotifications) return undefined;
    void controller.refreshNotificationStatus();
    return controller.observeNotifications(() => {
      setView(controller.getNotificationState());
    });
  }, [controller]);

  if (!controller.supportsNotifications) return null;

  const unsupported = view.reminderMode === 'unsupported-background-check';

  const runUpdate = async (patch: Partial<NotificationSettings>) => {
    setMsg('');
    setLocalErr('');
    try {
      await controller.updateNotificationSettings(patch);
      setMsg(tr('时间设置已保存'));
    } catch (e) {
      setLocalErr(bridgeErrorText(e, tr, tr('时间设置保存失败')));
    }
  };

  const askPermission = async () => {
    setBusy(true);
    setMsg('');
    setLocalErr('');
    try {
      const ok = await controller.requestNotificationPermission();
      setMsg(
        ok
          ? tr('已开启系统通知权限')
          : tr('系统通知权限未开启，可在系统设置中允许研笺通知'),
      );
    } catch (e) {
      setLocalErr(bridgeErrorText(e, tr, tr('请求通知权限失败')));
    } finally {
      setBusy(false);
    }
  };

  const checkNow = async () => {
    setChecking(true);
    setMsg('');
    setLocalErr('');
    try {
      await controller.runInboxCheckNow();
    } catch (e) {
      setLocalErr(bridgeErrorText(e, tr, tr('立即检查失败')));
    } finally {
      setChecking(false);
    }
  };

  const shownError = localizeSystemMessage(localErr || view.error, tr);

  return (
    <SectionCard title={tr('通知与定时拉取')} testId="notifications-section">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-yj-ink">
          <Bell className="h-4 w-4 text-yj-link" /> {tr('系统通知权限：')}
          {view.permissionEnabled ? tr('已开启') : tr('未开启')}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void askPermission()}
        >
          {busy ? tr('请求中…') : tr('开启通知权限')}
        </Button>
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm text-yj-ink">
        <input
          type="checkbox"
          aria-label={tr('定时拉取新候选')}
          disabled={unsupported || busy}
          checked={!unsupported && view.settings.watchEnabled}
          onChange={(e) => void runUpdate({ watchEnabled: e.target.checked })}
        />
        {tr('每天到点自动拉取新候选（有新才弹通知，没新不打扰）')}
      </label>

      <Field label={tr('每天拉取时间点（本机时间）')}>
        <div className="space-y-2" data-testid="watch-times-list">
          {view.settings.times.map((t, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="time"
                aria-label={tr('推送时间点{{n}}', { n: idx + 1 })}
                className="min-h-11 rounded-lg border border-yj-line bg-yj-surface px-3 text-sm text-yj-ink"
                disabled={unsupported || busy}
                value={t}
                onChange={(e) => {
                  if (!e.target.value) return;
                  const next = view.settings.times.map((v, j) =>
                    j === idx ? e.target.value : v,
                  );
                  void runUpdate({ times: next });
                }}
              />
              {view.settings.times.length > 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={tr('删除时间点{{n}}', { n: idx + 1 })}
                  disabled={unsupported || busy}
                  onClick={() =>
                    void runUpdate({
                      times: view.settings.times.filter((_, j) => j !== idx),
                    })
                  }
                >
                  {tr('删除')}
                </Button>
              )}
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            disabled={unsupported || busy || view.settings.times.length >= 5}
            onClick={() =>
              void runUpdate({
                times: [...view.settings.times, suggestNextTime(view.settings.times)],
              })
            }
          >
            {tr('添加时间点')}
          </Button>
        </div>
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="secondary"
          disabled={checking || unsupported}
          onClick={() => void checkNow()}
        >
          {checking ? tr('正在拉取…') : tr('立即拉取一次')}
        </Button>
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm text-yj-ink">
        <input
          type="checkbox"
          aria-label={tr('通知显示标题')}
          checked={view.settings.includeTitles}
          onChange={(e) => void runUpdate({ includeTitles: e.target.checked })}
        />
        {tr('允许在通知正文显示候选标题（默认关闭以保护锁屏隐私）')}
      </label>

      <p className="text-xs text-yj-muted" data-testid="notify-schedule-status">
        {tr('定时拉取状态：')}
        {unsupported
          ? tr('当前平台不支持')
          : view.watchScheduled
            ? tr('已开启')
            : tr('未开启')}{' '}
        · {tr('已排 {{count}} 个时间点', { count: view.scheduledCount })} ·{' '}
        {tr('下次触发：')}
        {view.nextTriggerAt > 0
          ? new Date(view.nextTriggerAt).toLocaleTimeString(
              locale === 'en' ? 'en-US' : 'zh-CN',
              { hour: '2-digit', minute: '2-digit' },
            )
          : '—'}{' '}
        {tr(' · 原生模式：')}
        {view.reminderMode || tr('未查询')}
      </p>
      {view.lastCheckAt > 0 && (
        <p className="text-xs text-yj-muted">
          {tr('上次拉取：')}
          {new Date(view.lastCheckAt).toLocaleTimeString(
            locale === 'en' ? 'en-US' : 'zh-CN',
          )}{' '}
          ·{' '}
          {view.lastCheckSummary === 'incomplete'
            ? tr('读取未完成，至少发现 {{count}} 条新候选，保留原进度，下次重试', {
                count: view.lastFound,
              })
            : view.lastCheckSummary}
        </p>
      )}
      {view.detail && (
        <p className="text-xs text-yj-muted">
          {tr('原生详情：')}
          {view.detail}
        </p>
      )}
      {msg && (
        <p className="text-xs text-yj-muted" role="status">
          {localizeSystemMessage(msg, tr)}
        </p>
      )}
      {view.lastNotice && (
        <p className="text-xs text-yj-muted" data-testid="notify-last-notice">
          {localizeSystemMessage(view.lastNotice, tr)}
        </p>
      )}
      {shownError && (
        <p className="text-xs text-yj-warn" role="alert">
          {shownError}
        </p>
      )}
      <p className="text-xs text-yj-muted">
        {unsupported
          ? tr(
              'iOS 系统限制普通 App 在后台定时联网拉取，本地通知到点也不会触发代码拉数据；做到「到点拉取有新才通知」需要服务端远程推送（当前未实现）。打开 App 或回前台仍会自动同步，且不弹多余的前台横幅。',
            )
          : tr(
              '只在设定的时间点去拉取私库，拉到新候选才弹通知；默认只显示数量，不频繁轮询。Android 由系统闹钟触发后台拉取（App 关闭也可执行）；鸿蒙在 App 存活时到点精确拉取，并配合系统后台任务窗口兜底，重开 App 会自动补查错过的检查。',
            )}
      </p>
    </SectionCard>
  );
}
