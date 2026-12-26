import React, { Suspense } from 'react';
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

const InboxWorkspace = React.lazy(() => import('./inbox-workspace.tsx'));
const LibraryWorkspace = React.lazy(() => import('./library-workspace.tsx'));
const StatsWorkspace = React.lazy(() => import('./stats-workspace.tsx'));
const ConflictsWorkspace = React.lazy(() => import('./conflicts-workspace.tsx'));
const SettingsWorkspace = React.lazy(() => import('./settings-workspace.tsx'));

export default function YanjianApp({ controller }: { controller: Controller }) {
  const { route, navigate } = useHashRoute();
  return (
    <ControllerContext.Provider value={controller}>
      <Shell route={route} navigate={navigate} />
    </ControllerContext.Provider>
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
  const state = useControllerState();

  const tabs: Array<{ key: PageRoute; label: string; icon: React.ReactNode }> = [
    { key: 'inbox', label: '收件箱', icon: <Inbox className="h-5 w-5" /> },
    { key: 'library', label: '正式库', icon: <Library className="h-5 w-5" /> },
    { key: 'stats', label: '统计', icon: <BarChart3 className="h-5 w-5" /> },
    { key: 'conflicts', label: '冲突', icon: <AlertTriangle className="h-5 w-5" /> },
    { key: 'settings', label: '设置', icon: <Settings className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-dvh pb-24 sm:pb-10">
      <header className="sticky top-0 z-20 border-b border-yj-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex min-h-16 w-[min(1120px,94%)] items-center justify-between gap-3">
          <a
            href="#inbox"
            className="font-serif text-[26px] font-bold tracking-widest text-yj-ink no-underline"
          >
            研笺
          </a>

          <nav aria-label="主导航" className="hidden items-center gap-5 sm:flex">
            {tabs.map((t) => (
              <a
                key={t.key}
                href={'#' + t.key}
                aria-current={route.page === t.key ? 'page' : undefined}
                className={
                  'inline-flex min-h-11 items-center gap-1.5 border-b-3 px-1 text-sm font-semibold no-underline ' +
                  (route.page === t.key
                    ? 'border-yj-blue text-yj-blue'
                    : 'border-transparent text-yj-muted hover:text-yj-blue') +
                  (t.key === 'conflicts' && state.conflictsCount
                    ? ' text-[#925314]'
                    : '')
                }
              >
                {t.label}
                {t.key === 'conflicts' && state.conflictsCount > 0 && (
                  <span className="rounded-full bg-[#fff1d7] px-1.5 text-xs text-[#925314]">
                    {state.conflictsCount}
                  </span>
                )}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            {state.dirty && state.githubConnected && (
              <button
                type="button"
                onClick={() => void controller.syncNow()}
                className="min-h-9 rounded-full bg-[#fff1d7] px-2.5 text-xs font-medium text-[#925314]"
                title="本机有尚未上传到 GitHub 的改动，点击立即同步"
              >
                待同步
              </button>
            )}
            <button
              type="button"
              aria-label="立即同步"
              title={
                state.githubConnected
                  ? '立即同步到私有仓库'
                  : '未连接 GitHub（当前仅本机）'
              }
              onClick={() => void controller.syncNow()}
              disabled={!state.githubConnected || state.syncing}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-yj-muted hover:bg-yj-pale hover:text-yj-blue"
            >
              <RefreshCw
                className={'h-5 w-5 ' + (state.syncing ? 'animate-spin' : '')}
              />
            </button>
            <span
              className={
                'hidden rounded-full px-2.5 py-1 text-xs sm:inline-block ' +
                (state.githubConnected
                  ? 'bg-[#e4f6f1] text-[#197260]'
                  : 'bg-[#f3f5f8] text-yj-muted')
              }
            >
              {state.githubConnected
                ? state.syncing
                  ? '同步中'
                  : '已连接'
                : '本机模式'}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto w-[min(1120px,94%)] pt-4">
        {state.syncProgress && (
          <div className="mb-4 rounded-xl border border-[#c9dcff] bg-yj-pale px-3.5 py-2.5 text-xs text-yj-blue">
            {state.syncProgress.label}
            {state.syncProgress.total !== undefined
              ? `：${state.syncProgress.done || 0} / ${state.syncProgress.total}`
              : '…'}
            {state.syncProgress.total !== undefined && state.syncProgress.total > 0 && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white">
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
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c9dcff] bg-yj-pale px-3.5 py-2.5 text-sm text-yj-blue">
            <span>网页新版本已就绪</span>
            <button
              type="button"
              className="min-h-9 rounded-lg bg-yj-blue px-3 text-xs font-semibold text-white"
              onClick={async () => {
                if (controller.getState().dirty) await controller.syncNow();
                controller.applyWebUpdate();
              }}
            >
              {state.dirty ? '先同步再更新' : '立即更新'}
            </button>
          </div>
        )}

        {state.externalNotice && (
          <div
            data-testid="external-notice"
            className={
              'mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm ' +
              (state.externalNotice.kind === 'ok'
                ? 'border-[#bfe8d8] bg-[#f0fbf7] text-[#197260]'
                : 'border-[#f3d2c9] bg-yj-warn-bg text-yj-warn')
            }
          >
            <span>{state.externalNotice.text}</span>
            <span className="flex items-center gap-1">
              {state.externalNotice.deepLink && (
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-xs font-medium underline"
                  onClick={() =>
                    controller.openExternalUrl(state.externalNotice!.deepLink!)
                  }
                >
                  打开笔记
                </button>
              )}
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => controller.clearExternalNotice()}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-black/5"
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
            className="mb-4 flex w-full items-center gap-2 rounded-xl border border-[#f0d9a8] bg-[#fffaf0] px-3.5 py-2.5 text-left text-sm text-[#925314]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />有 {state.conflictsCount}{' '}
            处多设备改动冲突待裁决（点击查看，不会静默覆盖）
          </button>
        )}

        <Suspense
          fallback={
            <div className="rounded-2xl border border-yj-line p-8 text-center text-sm text-yj-muted">
              加载页面…
            </div>
          }
        >
          {route.page === 'inbox' && (
            <InboxWorkspace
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
        aria-label="移动端主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-yj-line bg-white/95 backdrop-blur sm:hidden"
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
                  (active ? 'text-yj-blue' : 'text-yj-muted')
                }
              >
                {t.icon}
                <span>{t.label}</span>
                {t.key === 'conflicts' && state.conflictsCount > 0 && (
                  <span className="absolute right-5 top-1.5 rounded-full bg-[#e05243] px-1.5 text-[10px] leading-4 text-white">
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
