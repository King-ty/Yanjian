import { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Trash2, RefreshCw } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { buildAgentSetupPrompt } from '@/lib/agent-prompt.ts';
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
      setError((e as Error).message);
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
    // Only auto-load on mount; manual refresh button refreshes afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doMint = async () => {
    setLoading(true);
    setError('');
    try {
      controller.setGatewayUrl(state.gatewayUrl);
      const created = await controller.mintAgentToken(agent.trim(), days);
      setMinted(created);
      await load();
    } catch (e) {
      setError((e as Error).message);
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
      className="space-y-3 rounded-2xl border border-yj-line bg-white p-4 sm:p-5"
      data-testid="agent-tokens-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Agent 接入与口令管理</h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={loading || !state.githubConnected}
          onClick={() => void load()}
        >
          <RefreshCw className={'h-4 w-4 ' + (loading ? 'animate-spin' : '')} />{' '}
          刷新列表
        </Button>
      </div>
      <p className="text-xs leading-5 text-yj-muted">
        外部 Agent（ChatGPT、Kimi、Claude
        等）拿这个口令通过极小兼容网关读今天的推荐白板、查重并投递候选。口令只能写候选收件箱，永远不能写你的正式库。生成后请立即复制保存，之后只显示元数据不再显示原文。
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="绑定 Agent 标识（slug）" hint="1–24 位小写字母、数字或短横线">
          <Input
            value={agent}
            onChange={(e) => setAgent(e.target.value.toLowerCase())}
            placeholder="chatgpt"
            autoCapitalize="off"
            autoCorrect="off"
          />
        </Field>
        <Field label="有效期">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-11 w-full rounded-[10px] border border-[#d8e0eb] bg-white px-2"
          >
            <option value={7}>7 天</option>
            <option value={30}>30 天</option>
            <option value={90}>90 天</option>
            <option value={180}>180 天</option>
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
            <KeyRound className="h-4 w-4" /> 生成新口令
          </Button>
        </div>
      </div>

      {(!state.githubConnected || !state.gatewayUrl.trim()) && (
        <p className="rounded-lg bg-yj-pale px-3 py-2 text-xs text-yj-muted">
          先在上方「GitHub 数据仓库连接」里填好网关地址并登录/保存 GitHub
          Token，即可在这里直接签发口令。
        </p>
      )}

      {minted && (
        <div
          className="space-y-2 rounded-xl border border-[#bfe8d8] bg-[#f0fbf7] p-3.5"
          data-testid="minted-token-box"
        >
          <div className="text-sm font-semibold text-[#197260]">
            口令已生成（绑定 {minted.agent}，
            {new Date(minted.expiresAt).toLocaleDateString()} 到期）——请立即保存：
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
              {copied === 'token' ? '已复制口令' : '复制口令'}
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
              {copied === 'prompt' ? '已复制接入说明' : '复制完整接入说明发给 AI'}
            </Button>
          </div>
          {copied === 'prompt-failed' && (
            <p className="text-xs text-yj-warn">
              浏览器限制了自动复制，请手动选中口令复制，或查看下方手动接入说明。
            </p>
          )}
          <details className="mt-1 text-xs text-yj-muted">
            <summary className="cursor-pointer py-1 font-medium">
              手动查看接入说明文本
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-white p-2 whitespace-pre-wrap">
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
              <div>
                <span className="font-medium text-yj-ink">Agent · {r.agent}</span>
                <span className="ml-2 text-xs text-yj-muted">
                  {r.expiresAt
                    ? new Date(r.expiresAt).toLocaleDateString() + ' 到期'
                    : '长期有效'}{' '}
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
                    setError((e as Error).message);
                  } finally {
                    setBusyRow('');
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />{' '}
                {busyRow === r.id ? '处理中' : '吊销'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
