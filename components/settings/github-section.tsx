import { useState } from 'react';
import { EmptyRepository } from '@/lib/app/repository-identity.ts';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { KeyRound, RefreshCw, LogOut } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import { PRIVACY_POLICY_URL } from '@/lib/app/privacy-policy.ts';
import { Button } from '../ui/button.tsx';
import { Input, Field } from '../ui/input.tsx';
import { SectionCard } from '../ui/section-card.tsx';
import { GitHubSetupGuide } from '../github-setup-guide.tsx';

export function GitHubSection() {
  const state = useControllerState();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key =
    state.connection.ownerRepo +
    '|' +
    state.connection.branch +
    '|' +
    (state.connection.expectedRepoId || '');
  return (
    <GitHubForm key={key} busy={busy} setBusy={setBusy} msg={msg} setMsg={setMsg} />
  );
}

function GitHubForm({
  busy,
  setBusy,
  msg,
  setMsg,
}: {
  busy: boolean;
  setBusy: (b: boolean) => void;
  msg: { ok: boolean; text: string } | null;
  setMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const { tr, dateLocale } = useI18n();
  const [ownerRepo, setOwnerRepo] = useState(state.connection.ownerRepo);
  const [branch, setBranch] = useState(state.connection.branch || 'main');
  const [pat, setPat] = useState('');
  const [rememberPat, setRememberPat] = useState(true);

  const [empty, setEmpty] = useState<number | null>(null);
  const needsRetry =
    state.githubConnected && !!state.lastError && !state.lastSyncedAt && !state.syncing;
  const savePat = async (initializeEmpty = false) => {
    setBusy(true);
    setMsg(null);
    try {
      await controller.connectWithPat({
        ownerRepo,
        branch,
        token: pat,
        remembered: rememberPat,
        ...(initializeEmpty && empty
          ? { expectedRepoId: empty, initializeEmpty: true }
          : {}),
      });
      setPat('');
      setEmpty(null);
      const current = controller.getState();
      if (current.githubConnected && current.lastSyncedAt && !current.lastError)
        setMsg({ ok: true, text: tr('已验证仓库权限并连接成功！') });
    } catch (e) {
      if (e instanceof EmptyRepository) {
        setEmpty(e.repoId);
        return;
      }
      setMsg({ ok: false, text: bridgeErrorText(e, tr) });
    } finally {
      setBusy(false);
    }
  };

  const syncButton = (
    <Button
      size="sm"
      variant="secondary"
      data-testid="retry-or-sync"
      disabled={state.syncing || busy}
      onClick={() => {
        controller.setSyncPaused(false);
        void controller.syncNow();
      }}
    >
      <RefreshCw className={'h-4 w-4 ' + (state.syncing ? 'animate-spin' : '')} />{' '}
      {controller.syncTiming().paused
        ? tr('继续同步')
        : needsRetry
          ? state.repositorySetup === 'initializing'
            ? tr('重试资料初始化')
            : tr('重试首次同步')
          : tr('立即同步')}
    </Button>
  );
  const syncError = state.lastError && (
    <p role="alert" className="rounded-lg bg-yj-warn-bg p-2.5 text-sm text-yj-warn">
      {localizeSystemMessage(state.lastError, tr)}
    </p>
  );
  return (
    <SectionCard
      title={tr('GitHub 数据仓库连接')}
      badge={
        <span
          className={
            'rounded-full px-2.5 py-1 text-xs font-medium ' +
            (state.githubConnected
              ? 'bg-yj-success-bg text-yj-success'
              : 'bg-yj-soft text-yj-muted')
          }
        >
          {state.githubConnected ? tr('已配置 Token') : tr('未连接（当前为本机模式）')}
        </span>
      }
    >
      {!state.githubConnected && (
        <a
          className="inline-flex min-h-11 items-center text-sm font-medium text-yj-link underline"
          href="#inbox"
        >
          {tr('继续仅在本机使用')}
        </a>
      )}
      <GitHubSetupGuide />
      {state.githubConnected && (
        <div
          role="status"
          data-testid="setup-status"
          className="space-y-1 rounded-xl border border-yj-line bg-yj-soft px-3 py-2 text-sm text-yj-body [overflow-wrap:anywhere]"
        >
          <p>
            {tr('已保存授权')} · {state.connection.ownerRepo} /{' '}
            {state.connection.branch}
          </p>
          <p>
            {state.repositorySetup === 'initialized'
              ? tr('已初始化资料结构')
              : state.repositorySetup === 'initializing'
                ? state.syncing
                  ? tr('正在初始化资料结构')
                  : tr('资料初始化未完成')
                : state.repositorySetup === 'existing'
                  ? tr('已识别已有分支')
                  : tr('等待核对资料结构')}
          </p>
          <p>
            {state.lastSyncedAt
              ? tr('首次同步已完成')
              : state.syncing
                ? tr('正在首次同步')
                : needsRetry
                  ? tr('首次同步失败，授权已保留')
                  : tr('尚未同步')}
          </p>
          {!state.lastSyncedAt && (
            <>
              {syncError}
              {syncButton}
            </>
          )}
          {state.lastSyncedAt && (
            <a
              className="inline-flex min-h-11 items-center font-medium text-yj-link underline"
              href="#inbox"
            >
              {tr('进入收件箱，稍后配置 Agent')}
            </a>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="sm:col-span-3">
          <Field label={tr('私有数据仓库（owner/repo）')}>
            <Input
              value={ownerRepo}
              disabled={busy}
              onChange={(e) => {
                setEmpty(null);
                setMsg(null);
                setOwnerRepo(e.target.value);
              }}
              placeholder="your-name/research-desk"
              autoCapitalize="off"
              autoCorrect="off"
            />
          </Field>
        </div>
        <Field label={tr('分支')}>
          <Input
            value={branch}
            disabled={busy}
            onChange={(e) => {
              setEmpty(null);
              setMsg(null);
              setBranch(e.target.value);
            }}
            placeholder="main"
          />
        </Field>
      </div>

      <div className="space-y-3 rounded-xl border border-yj-line p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-yj-ink">
            {tr('个人访问令牌（Fine-grained Token）')}
          </div>
          <label className="flex items-center gap-1.5 text-xs text-yj-muted">
            <input
              type="checkbox"
              checked={rememberPat}
              onChange={(e) => setRememberPat(e.target.checked)}
            />
            {tr('记住令牌（不勾则仅本次标签页会话保留）')}
          </label>
        </div>
        <Field label={tr('访问令牌')}>
          <Input
            type="password"
            value={pat}
            disabled={busy}
            onChange={(e) => {
              setEmpty(null);
              setMsg(null);
              setPat(e.target.value);
            }}
            placeholder="github_pat_…"
            autoComplete="off"
          />
        </Field>
        <p className="text-xs leading-5 text-yj-muted">
          {tr('仅同步你选择的私库和分支。首次同步会补全缺少的研笺文件。')}
        </p>
        {empty !== null ? (
          <div className="space-y-2 rounded-lg border border-yj-line bg-yj-soft p-3 text-sm">
            <p data-testid="empty-repo-confirm" className="[overflow-wrap:anywhere]">
              {tr(
                '此私库没有分支。确认后仅在所选默认分支创建首个研笺文件，再开始同步。',
              )}{' '}
              <strong>
                {ownerRepo} / {branch.trim() || 'main'}
              </strong>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                data-testid="initialize-private"
                disabled={busy}
                onClick={() => void savePat(true)}
              >
                {tr('初始化所选空私库')}
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setEmpty(null);
                  setMsg(null);
                }}
              >
                {tr('取消')}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="primary"
            disabled={busy || !pat.trim()}
            onClick={() => void savePat()}
          >
            <KeyRound className="h-4 w-4" />{' '}
            {busy ? tr('验证中…') : tr('验证并保存连接')}
          </Button>
        )}
        {msg && (!msg.ok || (state.githubConnected && !state.lastError)) && (
          <p
            role={msg.ok ? 'status' : 'alert'}
            className={
              'rounded-lg p-2.5 text-sm ' +
              (msg.ok
                ? 'bg-yj-success-bg text-yj-success'
                : 'bg-yj-warn-bg text-yj-warn')
            }
          >
            {localizeSystemMessage(msg.text, tr)}
          </p>
        )}

        <p className="text-xs leading-5 text-yj-muted">
          {tr(
            '输入令牌前请阅读隐私政策。研笺在本设备保存令牌，直接向 GitHub 验证和同步。',
          )}{' '}
          <a
            href={PRIVACY_POLICY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-yj-link underline"
            data-testid="github-privacy-link"
          >
            {tr('隐私政策')}
          </a>
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-yj-line pt-3">
        <div className="text-xs text-yj-muted">
          {state.lastSyncedAt
            ? tr('最近同步：') + new Date(state.lastSyncedAt).toLocaleString(dateLocale)
            : tr('尚未同步')}
          {state.syncMessage && ` · ${localizeSystemMessage(state.syncMessage, tr)}`}
        </div>
        <div className="flex flex-wrap gap-2">
          {state.githubConnected && (
            <>
              {state.lastSyncedAt && syncButton}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setMsg(null);
                  setEmpty(null);
                  controller.disconnectGitHub();
                }}
              >
                <LogOut className="h-4 w-4" /> {tr('断开并清除本机 Token')}
              </Button>
            </>
          )}
        </div>
      </div>
      {state.lastSyncedAt && syncError}
    </SectionCard>
  );
}
