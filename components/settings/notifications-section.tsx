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

export function NotificationsSection() {
  const controller = useController();
  const [view, setView] = useState<NotificationViewState>(() =>
    controller.getNotificationState(),
  );
  const [msg, setMsg] = useState('');
  const [localErr, setLocalErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!controller.supportsNotifications) return undefined;
    void controller.refreshNotificationStatus();
    return controller.observeNotifications(() => {
      setView(controller.getNotificationState());
    });
  }, [controller]);

  if (!controller.supportsNotifications) return null;

  const runUpdate = async (patch: Partial<NotificationSettings>) => {
    setMsg('');
    setLocalErr('');
    try {
      await controller.updateNotificationSettings(patch);
      setMsg('通知设置已保存');
    } catch (e) {
      setLocalErr(toErrorMessage(e, '通知设置保存失败'));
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

  const shownError = localErr || view.error;

  return (
    <SectionCard title="通知与提醒" testId="notifications-section">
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
          aria-label="新候选同步提醒"
          checked={view.settings.newCandidatesEnabled}
          onChange={(e) => void runUpdate({ newCandidatesEnabled: e.target.checked })}
        />
        同步发现新候选时提醒我（默认只显示数量）
      </label>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="每日定时提醒"
          checked={view.settings.dailyEnabled}
          onChange={(e) => void runUpdate({ dailyEnabled: e.target.checked })}
        />
        每日定时本地提醒（到点由本机触发，无需联网）
      </label>

      <Field label="每日提醒时间（本机时区）">
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={23}
            aria-label="提醒小时"
            className="min-h-11 w-20 rounded-lg border border-yj-line px-2 text-sm"
            value={view.settings.hour}
            onChange={(e) => {
              if (e.target.value !== '')
                void runUpdate({ hour: Number(e.target.value) });
            }}
          />
          <span>:</span>
          <input
            type="number"
            min={0}
            max={59}
            aria-label="提醒分钟"
            className="min-h-11 w-20 rounded-lg border border-yj-line px-2 text-sm"
            value={view.settings.minute}
            onChange={(e) => {
              if (e.target.value !== '')
                void runUpdate({ minute: Number(e.target.value) });
            }}
          />
        </div>
      </Field>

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
        定时状态：{view.scheduledDaily ? '已排上每日提醒' : '未排上每日提醒'} ·
        原生模式：{view.reminderMode || '未查询'}
      </p>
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
        说明：新候选提醒在 App
        前台同步发现新增候选时发出；每日提醒为本机本地通知，非服务器远程推送。若鸿蒙系统未授予代理提醒配额（1700002），自动降级为应用存活期内的定时器提醒。
      </p>
    </SectionCard>
  );
}
