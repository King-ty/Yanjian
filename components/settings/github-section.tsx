import { useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { KeyRound, RefreshCw, LogOut } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import { PRIVACY_POLICY_URL } from '@/lib/app/privacy-policy.ts';
import { Button } from '../ui/button.tsx';
import { Input, Field } from '../ui/input.tsx';
import { SectionCard } from '../ui/section-card.tsx';
import AgentTokensPanel from '../agent-tokens-panel.tsx';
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
  const [advanced, setAdvanced] = useState(false);
  const [gatewayUrl, setGatewayUrl] = useState(
    state.gatewayUrl || state.legacyGatewayUrl || '',
  );
  const [pat, setPat] = useState('');
  const [rememberPat, setRememberPat] = useState(true);
  const [rememberOAuth, setRememberOAuth] = useState(true);

  const savePat = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await controller.connectWithPat({
        ownerRepo,
        branch,
        token: pat,
        remembered: rememberPat,
      });
      setPat('');
      setMsg({ ok: true, text: tr('已验证仓库权限并连接成功！') });
    } catch (e) {
      setMsg({ ok: false, text: bridgeErrorText(e, tr) });
    } finally {
      setBusy(false);
    }
  };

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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="sm:col-span-3">
          <Field label={tr('私有数据仓库（owner/repo）')}>
            <Input
              value={ownerRepo}
              onChange={(e) => setOwnerRepo(e.target.value)}
              placeholder="your-name/research-desk"
              autoCapitalize="off"
              autoCorrect="off"
            />
          </Field>
        </div>
        <Field label={tr('分支')}>
          <Input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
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
        <GitHubSetupGuide />
        <Field label={tr('访问令牌')}>
          <Input
            type="password"
            value={pat}
            onChange={(e) => setPat(e.target.value)}
            placeholder="github_pat_…"
            autoComplete="off"
          />
        </Field>
        <Button variant="primary" disabled={busy || !pat.trim()} onClick={savePat}>
          <KeyRound className="h-4 w-4" /> {busy ? tr('验证中…') : tr('验证并保存连接')}
        </Button>
        <p className="text-xs leading-5 text-yj-muted">
          {tr(
            '登录或粘贴令牌前，请阅读隐私政策：令牌只保存在你的设备本地，除你主动发起的同步与外部集成请求外不会发送给开发者。',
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

      <div className="rounded-xl border border-yj-line">
        <button
          type="button"
          aria-expanded={advanced}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left text-sm font-medium text-yj-link"
          onClick={() => setAdvanced(!advanced)}
        >
          {tr('高级设置 · 个人网关、OAuth 与 Agent 口令')}
          <span aria-hidden="true">{advanced ? '−' : '+'}</span>
        </button>
        {advanced && (
          <div className="space-y-3 border-t border-yj-line p-3.5">
            <p className="text-xs leading-5 text-yj-muted">
              {tr(
                '仅启用你自己部署的网关。管理 Agent 口令时会将当前 GitHub 令牌发送到该地址。停用不会吊销已签发的口令。',
              )}
            </p>
            <Field label={tr('兼容网关地址（OAuth 换码与 Agent 投递口）')}>
              <Input
                value={state.gatewayUrl || gatewayUrl}
                readOnly={!!state.gatewayUrl}
                autoCapitalize="off"
                autoCorrect="off"
                placeholder="https://gateway.example.com"
                onChange={(e) => setGatewayUrl(e.target.value)}
              />
            </Field>
            <Button
              disabled={busy || (!state.gatewayUrl && !gatewayUrl.trim())}
              onClick={() => {
                setMsg(null);
                try {
                  controller.setGatewayUrl(state.gatewayUrl ? '' : gatewayUrl);
                  if (state.gatewayUrl) setGatewayUrl('');
                } catch (e) {
                  setMsg({ ok: false, text: bridgeErrorText(e, tr) });
                }
              }}
            >
              {state.gatewayUrl ? tr('停用网关') : tr('确认地址并启用网关')}
            </Button>
            {state.gatewayUrl && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setMsg(null);
                      try {
                        await controller.startOAuth(rememberOAuth);
                      } catch (e) {
                        setMsg({ ok: false, text: bridgeErrorText(e, tr) });
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {tr('使用 GitHub 一键登录')}
                  </Button>
                  <label className="flex items-center gap-1.5 text-xs text-yj-muted">
                    <input
                      type="checkbox"
                      checked={rememberOAuth}
                      onChange={(e) => setRememberOAuth(e.target.checked)}
                    />
                    {tr('在此浏览器记住令牌')}
                  </label>
                </div>
                <AgentTokensPanel key={state.gatewayUrl} />
              </>
            )}
            <p className="text-xs leading-5 text-yj-muted">
              {tr(
                '登录或粘贴令牌前，请阅读隐私政策：令牌只保存在你的设备本地，除你主动发起的同步与外部集成请求外不会发送给开发者。',
              )}{' '}
              <a
                href={PRIVACY_POLICY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-yj-link underline"
                data-testid="oauth-privacy-link"
              >
                {tr('隐私政策')}
              </a>
            </p>
          </div>
        )}
      </div>

      {msg && (
        <p
          className={
            'rounded-lg p-2.5 text-sm ' +
            (msg.ok ? 'bg-yj-success-bg text-yj-success' : 'bg-yj-warn-bg text-yj-warn')
          }
        >
          {localizeSystemMessage(msg.text, tr)}
        </p>
      )}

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
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void controller.syncNow()}
              >
                <RefreshCw
                  className={'h-4 w-4 ' + (state.syncing ? 'animate-spin' : '')}
                />{' '}
                {tr('立即同步')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => controller.disconnectGitHub()}
              >
                <LogOut className="h-4 w-4" /> {tr('断开并清除本机 Token')}
              </Button>
            </>
          )}
        </div>
      </div>
      {state.lastError && (
        <p className="rounded-lg bg-yj-warn-bg p-2.5 text-sm text-yj-warn">
          {localizeSystemMessage(state.lastError, tr)}
        </p>
      )}
    </SectionCard>
  );
}
