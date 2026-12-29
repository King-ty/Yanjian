import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ChevronDown,
  PauseCircle,
  CircleCheck,
  CloudOff,
  CircleAlert,
  Cloud,
  RefreshCw,
} from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { isOnline, watchConnectivity } from '@/lib/platform/connectivity.ts';
import { Button } from './ui/button.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './ui/dialog.tsx';

export function SyncDetails() {
  const controller = useController();
  const state = useControllerState();
  const { tr, locale } = useI18n();
  const online = useSyncExternalStore(watchConnectivity, isOnline, isOnline);
  const [open, setOpen] = useState(false);
  const [, update] = useState(0);
  const timing = controller.syncTiming();
  const paused = timing.paused;
  const rate = timing.rateUntil > timing.asOf;
  const connected = state.githubConnected;
  const problem =
    paused || rate || !online || !!state.lastError || state.conflictsCount > 0;
  const warn = connected && problem;
  const Icon = !connected
    ? Cloud
    : paused
      ? PauseCircle
      : state.syncing
        ? RefreshCw
        : !online && !rate
          ? CloudOff
          : warn
            ? CircleAlert
            : state.dirty
              ? Cloud
              : CircleCheck;
  const text = !connected
    ? tr('本机模式')
    : paused
      ? state.syncing
        ? tr('正在暂停')
        : tr('同步已暂停')
      : rate
        ? tr('请求受限')
        : state.syncing
          ? tr('同步中')
          : state.conflictsCount
            ? tr('存在冲突')
            : state.lastError
              ? tr('同步未完成')
              : !online
                ? tr('设备提示离线')
                : tr('已连接');
  const progress = state.syncProgress;
  const time = (value: number | string) =>
    new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  // A single UI wake clears the label, without generating a sync event.
  useEffect(() => {
    if (!rate) return;
    const timer = setTimeout(
      () => update((n) => n + 1),
      Math.min(2147483647, Math.max(0, timing.rateUntil - Date.now() + 10)),
    );
    return () => clearTimeout(timer);
  }, [timing.rateUntil, rate]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        type="button"
        data-testid="sync-details"
        aria-label={tr('同步详情') + ' · ' + text}
        title={tr('同步详情')}
        className={
          'inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full text-xs hover:bg-yj-pale max-sm:h-[44px] max-sm:min-w-[44px] sm:px-2 ' +
          (warn ? 'text-yj-amber' : connected ? 'text-yj-success' : 'text-yj-muted')
        }
      >
        <Icon
          aria-hidden="true"
          className={'h-4 w-4 ' + (state.syncing ? 'animate-spin' : '')}
        />
        <span className="hidden sm:inline">{text}</span>
        <ChevronDown aria-hidden="true" className="h-3 w-3" />
      </DialogTrigger>
      <DialogContent data-testid="sync-details-panel">
        <DialogHeader>
          <DialogTitle>{tr('同步详情')}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-yj-line text-sm [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:py-3 [&_dd]:text-right [&_dt]:shrink-0 [&_dt]:text-yj-muted">
          <div>
            <dt>{tr('上次成功同步')}</dt>
            <dd>{state.lastSyncedAt ? time(state.lastSyncedAt) : tr('尚未同步')}</dd>
          </div>
          <div>
            <dt>{tr('待同步')}</dt>
            <dd>{state.pendingEdits}</dd>
          </div>
          <div>
            <dt>{tr('冲突')}</dt>
            <dd>{state.conflictsCount}</dd>
          </div>
          {timing.staged && (
            <div>
              <dt>{tr('上次暂存文件')}</dt>
              <dd data-testid="staged-count">
                {timing.staged.done} / {timing.staged.total}
              </dd>
            </div>
          )}
          {rate && (
            <div>
              <dt>{tr('最早重试时间')}</dt>
              <dd data-testid="rate-until">{time(timing.rateUntil)}</dd>
            </div>
          )}
          <div>
            <dt>{tr('下次前台检查')}</dt>
            <dd>
              {!connected
                ? tr('未连接 GitHub（当前仅本机）')
                : paused
                  ? tr('等待继续同步')
                  : !state.autoSyncEnabled
                    ? tr('等待手动同步')
                    : timing.next && timing.next > timing.asOf
                      ? time(timing.next)
                      : tr('返回前台后检查')}
            </dd>
          </div>
        </dl>
        {progress && (
          <div
            role="status"
            className="mt-3 rounded-lg bg-yj-pale p-3 text-sm text-yj-link"
          >
            {localizeSystemMessage(progress.label, tr)}
            {progress.total !== undefined && progress.total > 0 && (
              <>
                <span className="ml-2 tabular-nums">
                  {progress.done ?? 0} / {progress.total}
                </span>
                <progress
                  aria-label={tr('文件下载进度')}
                  className="mt-2 h-2 w-full accent-yj-blue"
                  value={progress.done ?? 0}
                  max={progress.total}
                />
              </>
            )}
          </div>
        )}
        {state.lastError && (
          <p className="mt-3 break-words text-sm text-yj-warn">
            {localizeSystemMessage(state.lastError, tr)}
          </p>
        )}
        {connected && (
          <p className="mt-3 text-xs leading-relaxed text-yj-muted">
            {!online && !paused && !rate && !state.syncing && (
              <span className="block">
                {tr('设备提示离线，仍可尝试同步。修改保存在本机。')}
              </span>
            )}
            {paused
              ? tr('已发出的请求会处理完，继续前不会发起新批次。')
              : rate
                ? tr('到期后等待下次同步，不会自动重试。')
                : !state.autoSyncEnabled
                  ? tr('自动同步已关闭。')
                  : controller.getSyncSchedule().checkRemote
                    ? tr('每次前台周期检查都会查询远端。')
                    : tr('周期检查仅在本机有修改时联网。')}
          </p>
        )}
        {connected && (
          <div className="mt-5 flex flex-wrap gap-2">
            {state.conflictsCount > 0 && (
              <a
                className="inline-flex min-h-11 items-center rounded-lg bg-yj-amber-bg px-3 text-sm text-yj-amber"
                href="#conflicts"
                onClick={() => setOpen(false)}
              >
                {tr('前往处理冲突')}
              </a>
            )}
            {!state.syncing && (
              <Button
                type="button"
                data-testid="sync-run"
                disabled={!paused && rate}
                onClick={() => {
                  if (paused) controller.setSyncPaused(false);
                  if (!rate) void controller.syncNow();
                }}
              >
                {paused
                  ? tr('继续同步')
                  : state.lastError
                    ? tr('重试同步')
                    : tr('立即同步')}
              </Button>
            )}
            {!paused && (
              <Button
                type="button"
                variant="secondary"
                data-testid="sync-pause"
                onClick={() => controller.setSyncPaused(true)}
              >
                {tr('暂停同步')}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
