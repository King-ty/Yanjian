import { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Trash2, RefreshCw } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { buildAgentSetupPrompt } from '@/lib/agent-prompt.ts';
import { useI18n } from '@/hooks/use-i18n.ts';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { Button } from './ui/button.tsx';
import { Input, Field } from './ui/input.tsx';

interface TokenRow {
  id: string;
  agent: string;
  createdAt: number | null;
  expiresAt: number | null;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

export default function AgentTokensPanel() {
  const controller = useController();
  const state = useControllerState();
  const { tr, dateLocale } = useI18n();
  const [agent, setAgent] = useState('chatgpt');
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<TokenRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyRow, setBusyRow] = useState('');
  const [error, setError] = useState('');
  const [minted, setMinted] = useState<{
    token: string;
    agent: string;
    expiresAt: number;
  } | null>(null);
  const [copied, setCopied] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await controller.listAgentTokens();
      setRows(list);
    } catch (e) {
      setError(bridgeErrorText(e, tr));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (state.githubConnected && state.gatewayUrl.trim()) {
      const timer = setTimeout(() => {
        void load();
      }, 0);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doMint = async () => {
    setLoading(true);
    setError('');
    try {
      const created = await controller.mintAgentToken(agent.trim(), days);
      setMinted(created);
      await load();
    } catch (e) {
      setError(bridgeErrorText(e, tr));
    } finally {
      setLoading(false);
    }
  };

  const markCopied = (key: string) => {
    setCopied(key);
    setTimeout(() => setCopied(''), 2200);
  };

  return (
    <section
      className="space-y-3 rounded-2xl border border-yj-line bg-yj-surface p-4 sm:p-5"
      data-testid="agent-tokens-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-yj-ink">
          {tr('Agent 接入与口令管理')}
        </h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={loading || !state.githubConnected}
          onClick={() => void load()}
        >
          <RefreshCw className={'h-4 w-4 ' + (loading ? 'animate-spin' : '')} />{' '}
          {tr('刷新列表')}
        </Button>
      </div>
      <p className="text-xs leading-5 text-yj-muted">
        {tr(
          '外部 Agent（ChatGPT、Kimi、Claude 等）拿这个口令通过极小兼容网关读今天的推荐白板、查重并投递候选。口令只能写候选收件箱，永远不能写你的正式库。生成后请立即复制保存，之后只显示元数据不再显示原文。',
        )}
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field
          label={tr('绑定 Agent 标识（slug）')}
          hint={tr('1–24 位小写字母、数字或短横线')}
        >
          <Input
            value={agent}
            onChange={(e) => setAgent(e.target.value.toLowerCase())}
            placeholder="chatgpt"
            autoCapitalize="off"
            autoCorrect="off"
          />
        </Field>
        <Field label={tr('有效期')}>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-11 w-full rounded-[10px] border border-yj-input bg-yj-surface px-2 text-yj-ink"
          >
            <option value={7}>{tr('{{days}} 天', { days: 7 })}</option>
            <option value={30}>{tr('{{days}} 天', { days: 30 })}</option>
            <option value={90}>{tr('{{days}} 天', { days: 90 })}</option>
            <option value={180}>{tr('{{days}} 天', { days: 180 })}</option>
          </select>
        </Field>
        <div className="flex items-end">
          <Button
            variant="primary"
            className="w-full"
            disabled={
              loading ||
              !state.githubConnected ||
              !agent.trim() ||
              !state.gatewayUrl.trim()
            }
            onClick={() => void doMint()}
          >
            <KeyRound className="h-4 w-4" /> {tr('生成新口令')}
          </Button>
        </div>
      </div>

      {(!state.githubConnected || !state.gatewayUrl.trim()) && (
        <p className="rounded-lg bg-yj-pale px-3 py-2 text-xs text-yj-muted">
          {tr(
            '先在上方「GitHub 数据仓库连接」里填好网关地址并登录/保存 GitHub Token，即可在这里直接签发口令。',
          )}
        </p>
      )}

      {minted && (
        <div
          className="space-y-2 rounded-xl border border-yj-success-line bg-yj-success-bg p-3.5"
          data-testid="minted-token-box"
        >
          <div className="text-sm font-semibold text-yj-success">
            {tr('口令已生成（绑定 {{agent}}，{{date}} 到期）——请立即保存：', {
              agent: minted.agent,
              date: new Date(minted.expiresAt).toLocaleDateString(dateLocale),
            })}
          </div>
          <Input
            readOnly
            value={minted.token}
            onFocus={(e) => e.currentTarget.select()}
            className="font-mono text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                if (await copyToClipboard(minted.token)) markCopied('token');
              }}
            >
              {copied === 'token' ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copied === 'token' ? tr('已复制口令') : tr('复制口令')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                const prompt = buildAgentSetupPrompt({
                  gatewayUrl: state.gatewayUrl,
                  token: minted.token,
                  agentSlug: minted.agent,
                });
                if (await copyToClipboard(prompt)) markCopied('prompt');
                else markCopied('prompt-failed');
              }}
            >
              {copied === 'prompt' ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copied === 'prompt'
                ? tr('已复制接入说明')
                : tr('复制完整接入说明发给 AI')}
            </Button>
          </div>
          {copied === 'prompt-failed' && (
            <p className="text-xs text-yj-warn">
              {tr('浏览器限制了自动复制，请手动选中口令复制，或查看下方手动接入说明。')}
            </p>
          )}
          <details className="mt-1 text-xs text-yj-muted">
            <summary className="cursor-pointer py-1 font-medium">
              {tr('手动查看接入说明文本')}
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-yj-soft p-2 whitespace-pre-wrap">
              {buildAgentSetupPrompt({
                gatewayUrl: state.gatewayUrl,
                token: minted.token,
                agentSlug: minted.agent,
              })}
            </pre>
          </details>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-yj-warn-bg p-2.5 text-sm text-yj-warn">{error}</p>
      )}

      {rows.length > 0 && (
        <ul className="divide-y divide-yj-line rounded-xl border border-yj-line">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <div className="text-yj-ink">
                <span className="font-medium text-yj-ink">Agent · {r.agent}</span>
                <span className="ml-2 text-xs text-yj-muted">
                  {r.expiresAt
                    ? tr('{{date}} 到期', {
                        date: new Date(r.expiresAt).toLocaleDateString(dateLocale),
                      })
                    : tr('长期有效')}{' '}
                  · <code>{r.id.slice(0, 8)}…</code>
                </span>
              </div>
              <Button
                size="sm"
                variant="danger"
                disabled={busyRow === r.id}
                onClick={async () => {
                  setBusyRow(r.id);
                  setError('');
                  try {
                    await controller.revokeAgentToken(r.id);
                    await load();
                  } catch (e) {
                    setError(bridgeErrorText(e, tr));
                  } finally {
                    setBusyRow('');
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />{' '}
                {busyRow === r.id ? tr('处理中') : tr('吊销')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
