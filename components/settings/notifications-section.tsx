import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useController } from '@/hooks/controller-context.tsx';
import type {
  NotificationSettings,
  NotificationViewState,
} from '@/lib/app/notification-coordinator.ts';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { Button } from '../ui/button.tsx';
import { SectionCard } from '../ui/section-card.tsx';
import { Field } from '../ui/input.tsx';

const INTERVAL_OPTIONS = [15, 30, 60, 120, 240, 360];

function formatMinutes(m: number): string {
  return m < 60 ? `${m} 分钟` : `${m / 60} 小时`;
}

export function NotificationsSection() {
  const controller = useController();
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
      setMsg('检查设置已保存');
    } catch (e) {
      setLocalErr(toErrorMessage(e, '检查设置保存失败'));
    }
  };

  const askPermission = async () => {
    setBusy(true);
    setMsg('');
    setLocalErr('');
    try {
      const ok = await controller.requestNotificationPermission();
      setMsg(
        ok ? '已开启系统通知权限' : '系统通知权限未开启，可在系统设置中允许研笺通知',
      );
    } catch (e) {
      setLocalErr(toErrorMessage(e, '请求通知权限失败'));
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
      setLocalErr(toErrorMessage(e, '立即检查失败'));
    } finally {
      setChecking(false);
    }
  };

  const shownError = localErr || view.error;

  return (
    <SectionCard title="通知与定时检查" testId="notifications-section">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-yj-ink">
          <Bell className="h-4 w-4 text-yj-blue" /> 系统通知权限：
          {view.permissionEnabled ? '已开启' : '未开启'}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void askPermission()}
        >
          {busy ? '请求中…' : '开启通知权限'}
        </Button>
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="后台定时检查新候选"
          disabled={unsupported || busy}
          checked={!unsupported && view.settings.watchEnabled}
          onChange={(e) => void runUpdate({ watchEnabled: e.target.checked })}
        />
        后台定时拉取私库新候选（有新才弹通知）
      </label>

      <Field label="后台检查周期">
        <select
          aria-label="后台检查周期分钟"
          className="min-h-11 rounded-lg border border-yj-line px-2 text-sm"
          disabled={unsupported || busy}
          value={view.settings.intervalMinutes}
          onChange={(e) => void runUpdate({ intervalMinutes: Number(e.target.value) })}
        >
          {INTERVAL_OPTIONS.map((m) => (
            <option key={m} value={m}>
              每 {formatMinutes(m)}
            </option>
          ))}
        </select>
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="secondary"
          disabled={checking || unsupported}
          onClick={() => void checkNow()}
        >
          {checking ? '正在检查…' : '立即检查一次'}
        </Button>
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="通知显示标题"
          checked={view.settings.includeTitles}
          onChange={(e) => void runUpdate({ includeTitles: e.target.checked })}
        />
        允许在通知正文显示候选标题（默认关闭以保护锁屏隐私）
      </label>

      <p className="text-xs text-yj-muted" data-testid="notify-schedule-status">
        后台任务状态：
        {unsupported
          ? '当前平台不支持'
          : view.watchScheduled
            ? '已排上系统后台任务'
            : '未排上系统后台任务'}{' '}
        · 生效周期：{view.intervalMinutes || '—'} 分钟 · 原生模式：
        {view.reminderMode || '未查询'}
      </p>
      {view.lastCheckAt > 0 && (
        <p className="text-xs text-yj-muted">
          上次检查：{new Date(view.lastCheckAt).toLocaleTimeString()} ·{' '}
          {view.lastCheckSummary}
        </p>
      )}
      {view.detail && <p className="text-xs text-yj-muted">原生详情：{view.detail}</p>}
      {msg && (
        <p className="text-xs text-yj-muted" role="status">
          {msg}
        </p>
      )}
      {view.lastNotice && (
        <p className="text-xs text-yj-muted" data-testid="notify-last-notice">
          {view.lastNotice}
        </p>
      )}
      {shownError && (
        <p className="text-xs text-red-600" role="alert">
          {shownError}
        </p>
      )}
      <p className="text-xs text-yj-muted">
        {unsupported
          ? 'iOS 系统限制普通 App 在后台定时联网拉取，本地通知到点也不会触发代码拉数据；做到「有新才通知」需要服务端远程推送（当前未实现）。打开 App 或回前台仍会自动同步，且不再在前台弹多余的新候选横幅。'
          : '新候选通知只在后台检查发现私库新增候选、且 App 不在前台时弹出；无新增或正在看 App 时保持安静。鸿蒙 WorkScheduler 官方最小循环周期为 2 小时，实际唤醒时间由系统省电策略调度。投递与分享前请先在设置页登录 GitHub 并配置数据仓库。'}
      </p>
    </SectionCard>
  );
}
