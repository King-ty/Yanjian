import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Inbox,
  Library,
  BarChart3,
  Settings,
  RefreshCw,
  AlertTriangle,
  X,
} from 'lucide-react';
import type { Controller } from '@/lib/app/notification-coordinator.ts';
import {
  useController,
  useControllerState,
  ControllerContext,
} from '@/hooks/controller-context.tsx';
import { useHashRoute, type PageRoute } from '@/hooks/use-hash-route.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import type { DemoSessionHandle } from '@/lib/app/demo-facade.ts';
import { DemoModeContext, useDemoMode } from './demo-context.tsx';
import { DemoBanner } from './demo-controls.tsx';

const InboxWorkspace = React.lazy(() => import('./inbox-workspace.tsx'));
const LibraryWorkspace = React.lazy(() => import('./library-workspace.tsx'));
const SyncDetails = React.lazy(async () => ({
  default: (await import('./sync-details.tsx')).SyncDetails,
}));
const StatsWorkspace = React.lazy(() => import('./stats-workspace.tsx'));
const ConflictsWorkspace = React.lazy(() => import('./conflicts-workspace.tsx'));
const SettingsWorkspace = React.lazy(() => import('./settings-workspace.tsx'));

export default function YanjianApp({
  controller: baseController,
}: {
  controller: Controller;
}) {
  const { route, navigate } = useHashRoute();
  const [demoSession, setDemoSession] = useState<{
    handle: DemoSessionHandle;
    version: number;
  } | null>(null);
  const generation = useRef(0);
  const sessionRef = useRef<DemoSessionHandle | null>(null);
  const enteringRef = useRef(false);

  const stopDemo = useCallback(() => {
    generation.current++;
    enteringRef.current = false;
    const cur = sessionRef.current;
    sessionRef.current = null;
    if (cur) {
      cur.stop();
      baseController.setDemoActive(false);
    }
  }, [baseController]);

  useEffect(() => stopDemo, [stopDemo]);

  const exit = useCallback(() => {
    stopDemo();
    setDemoSession(null);
    navigate('inbox');
  }, [stopDemo, navigate]);

  const openDemo = useCallback(
    async (reset: boolean) => {
      if (enteringRef.current || reset !== Boolean(sessionRef.current)) return;
      const version = ++generation.current;
      enteringRef.current = true;
      try {
        const locale = baseController.getAppearanceState().locale;
        const { createDemoSessionHandle } = await import('@/lib/app/demo-facade.ts');
        const handle = await createDemoSessionHandle({
          appearance: baseController,
          openExternal: () => {},
          locale,
        });
        if (version !== generation.current) {
          handle.stop();
          return;
        }
        sessionRef.current?.stop();
        baseController.setDemoActive(true);
        sessionRef.current = handle;
        setDemoSession({ handle, version });
        navigate('inbox');
      } finally {
        if (version === generation.current) enteringRef.current = false;
      }
    },
    [baseController, navigate],
  );

  return (
    <DemoModeContext.Provider
      value={{
        active: !!demoSession,
        enter: () => openDemo(false),
        reset: () => openDemo(true),
        exit,
      }}
    >
      <ControllerContext.Provider
        value={demoSession ? demoSession.handle.controller : baseController}
      >
        <Shell
          key={demoSession?.version ?? 'personal'}
          route={route}
          navigate={navigate}
        />
      </ControllerContext.Provider>
    </DemoModeContext.Provider>
  );
}

function Shell({
  route,
  navigate,
}: {
  route: { page: PageRoute; recordId?: string };
  navigate: (page: PageRoute, params?: { recordId?: string }) => void;
}) {
  const controller = useController();
  const demo = useDemoMode();
  const state = useControllerState();
  const { tr } = useI18n();

  const [reviewSlot, setReviewSlot] = useState<HTMLDivElement | null>(null);
  const reviewing = route.page === 'inbox' && state.undo;
  const tabs: Array<{ key: PageRoute; label: string; icon: React.ReactNode }> = [
    { key: 'inbox', label: tr('收件箱'), icon: <Inbox className="h-5 w-5" /> },
    { key: 'library', label: tr('正式库'), icon: <Library className="h-5 w-5" /> },
    { key: 'stats', label: tr('统计'), icon: <BarChart3 className="h-5 w-5" /> },
    {
      key: 'conflicts',
      label: tr('冲突'),
      icon: <AlertTriangle className="h-5 w-5" />,
    },
    { key: 'settings', label: tr('设置'), icon: <Settings className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-dvh pb-24 sm:pb-10">
      <header className="sticky top-0 z-20 border-b border-yj-line bg-yj-surface">
        <div className="mx-auto flex min-h-16 w-[min(1120px,94%)] items-center justify-between gap-3 max-[390px]:gap-1">
          <a
            href="#inbox"
            className={
              'font-serif text-[26px] font-bold tracking-widest text-yj-ink no-underline ' +
              (reviewing ? 'hidden sm:block' : '')
            }
          >
            {tr('研笺')}
          </a>

          <div
            ref={setReviewSlot}
            className="min-w-0 flex-1 empty:hidden sm:contents"
          />
          <nav aria-label={tr('主导航')} className="hidden items-center gap-5 sm:flex">
            {tabs.map((t) => (
              <a
                key={t.key}
                href={'#' + t.key}
                aria-current={route.page === t.key ? 'page' : undefined}
                className={
                  'inline-flex min-h-11 items-center gap-1.5 border-b-3 px-1 text-sm font-semibold no-underline ' +
                  (route.page === t.key
                    ? 'border-yj-blue text-yj-link'
                    : 'border-transparent text-yj-muted hover:text-yj-link') +
                  (t.key === 'conflicts' && state.conflictsCount
                    ? ' text-yj-amber'
                    : '')
                }
              >
                {t.label}
                {t.key === 'conflicts' && state.conflictsCount > 0 && (
                  <span className="rounded-full bg-yj-amber-bg px-1.5 text-xs text-yj-amber">
                    {state.conflictsCount}
                  </span>
                )}
              </a>
            ))}
          </nav>

          {demo.active ? (
            <span
              className="shrink-0 rounded-full bg-yj-pale px-2 py-1 text-xs font-semibold text-yj-link"
              data-testid="demo-indicator"
            >
              {tr('离线演示')}
            </span>
          ) : (
            <div className="flex items-center gap-1.5 max-[390px]:gap-0.5">
              {state.dirty && state.githubConnected && (
                <button
                  type="button"
                  disabled={state.syncing || controller.syncTiming().paused}
                  onClick={() => void controller.syncNow()}
                  className="min-h-9 rounded-full bg-yj-amber-bg px-2.5 text-xs font-medium text-yj-amber max-sm:min-h-[44px] max-[390px]:px-1"
                  title={tr('本机有尚未上传到 GitHub 的改动，点击立即同步')}
                >
                  {tr('待同步')} {state.pendingEdits}
                </button>
              )}
              <button
                type="button"
                aria-label={tr('立即同步')}
                title={
                  state.githubConnected
                    ? tr('立即同步到私有仓库')
                    : tr('未连接 GitHub（当前仅本机）')
                }
                onClick={() => void controller.syncNow()}
                disabled={
                  !state.githubConnected ||
                  state.syncing ||
                  controller.syncTiming().paused
                }
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-yj-muted hover:bg-yj-pale hover:text-yj-link max-sm:h-[44px] max-sm:w-[44px]"
              >
                <RefreshCw
                  className={'h-5 w-5 ' + (state.syncing ? 'animate-spin' : '')}
                />
              </button>
              <Suspense fallback={<span className="h-11 w-11" />}>
                <SyncDetails key={state.workspaceKey} />
              </Suspense>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto w-[min(1120px,94%)] pt-4">
        {state.syncProgress && (
          <div className="mb-4 rounded-xl border border-yj-info-line bg-yj-pale px-3.5 py-2.5 text-xs text-yj-link">
            {localizeSystemMessage(state.syncProgress.label, tr)}
            {state.syncProgress.total !== undefined
              ? `：${state.syncProgress.done || 0} / ${state.syncProgress.total}`
              : '…'}
            {state.syncProgress.total !== undefined && state.syncProgress.total > 0 && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-yj-soft">
                <div
                  className="h-full bg-yj-blue transition-all"
                  style={{
                    width:
                      Math.min(
                        100,
                        Math.round(
                          ((state.syncProgress.done || 0) / state.syncProgress.total) *
                            100,
                        ),
                      ) + '%',
                  }}
                />
              </div>
            )}
          </div>
        )}

        {state.updateAvailable && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-yj-info-line bg-yj-pale px-3.5 py-2.5 text-sm text-yj-link">
            <span>{tr('网页新版本已就绪')}</span>
            <button
              type="button"
              className="min-h-9 rounded-lg bg-yj-blue px-3 text-xs font-semibold text-white"
              disabled={state.dirty && controller.syncTiming().paused}
              onClick={async () => {
                if (controller.getState().dirty) {
                  await controller.syncNow();
                  if (controller.syncTiming().paused || controller.getState().lastError)
                    return;
                }
                controller.applyWebUpdate();
              }}
            >
              {state.dirty ? tr('先同步再更新') : tr('立即更新')}
            </button>
          </div>
        )}

        {state.externalNotice && (
          <div
            data-testid="external-notice"
            className={
              'mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm ' +
              (state.externalNotice.kind === 'ok'
                ? 'border-yj-success-line bg-yj-success-bg text-yj-success'
                : 'border-yj-warn-line bg-yj-warn-bg text-yj-warn')
            }
          >
            <span>{localizeSystemMessage(state.externalNotice.text, tr)}</span>
            <span className="flex items-center gap-1">
              {state.externalNotice.deepLink && (
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-xs font-medium underline"
                  onClick={() =>
                    controller.openExternalUrl(state.externalNotice!.deepLink!)
                  }
                >
                  {tr('打开笔记')}
                </button>
              )}
              <button
                type="button"
                aria-label={tr('关闭提示')}
                onClick={() => controller.clearExternalNotice()}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-yj-soft"
              >
                <X className="h-4 w-4" />
              </button>
            </span>
          </div>
        )}

        {state.conflictsCount > 0 && route.page !== 'conflicts' && (
          <button
            type="button"
            onClick={() => navigate('conflicts')}
            className="mb-4 flex w-full items-center gap-2 rounded-xl border border-yj-amber-line bg-yj-amber-bg px-3.5 py-2.5 text-left text-sm text-yj-amber"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {tr('有 {{count}} 处多设备改动冲突待裁决（点击查看，不会静默覆盖）', {
              count: state.conflictsCount,
            })}
          </button>
        )}

        <DemoBanner />

        <Suspense
          key={route.page === 'settings' ? 'settings' : state.workspaceKey}
          fallback={
            <div className="rounded-2xl border border-yj-line p-8 text-center text-sm text-yj-muted">
              {tr('加载页面…')}
            </div>
          }
        >
          {route.page === 'inbox' && (
            <InboxWorkspace
              reviewSlot={reviewSlot}
              goSettings={() => navigate('settings')}
              onOpenRecord={(id) => navigate('library', { recordId: id })}
            />
          )}
          {route.page === 'library' && (
            <LibraryWorkspace
              key={route.recordId || 'library-root'}
              initialRecordId={route.recordId}
              onCloseRecord={() => navigate('library')}
            />
          )}
          {route.page === 'stats' && <StatsWorkspace />}
          {route.page === 'conflicts' && <ConflictsWorkspace />}
          {route.page === 'settings' && <SettingsWorkspace />}
        </Suspense>
      </main>

      <nav
        aria-label={tr('移动端主导航')}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-yj-line bg-yj-surface/95 backdrop-blur sm:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="grid grid-cols-5">
          {tabs.map((t) => {
            const active = route.page === t.key;
            return (
              <a
                key={t.key}
                href={'#' + t.key}
                aria-current={active ? 'page' : undefined}
                className={
                  'relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium no-underline ' +
                  (active ? 'text-yj-link' : 'text-yj-muted')
                }
              >
                {t.icon}
                <span>{t.label}</span>
                {t.key === 'conflicts' && state.conflictsCount > 0 && (
                  <span className="absolute right-5 top-1.5 rounded-full bg-[var(--yj-badge-danger)] px-1.5 text-[10px] leading-4 text-white">
                    {state.conflictsCount}
                  </span>
                )}
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
