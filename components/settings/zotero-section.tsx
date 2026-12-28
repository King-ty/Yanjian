import { useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { ExternalLink } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';
import { Input, Field } from '../ui/input.tsx';
import { Select } from '../ui/select.tsx';
import { SectionCard } from '../ui/section-card.tsx';

export function ZoteroSection() {
  const state = useControllerState();
  const [zMsg, setZMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [zCollections, setZCollections] = useState<
    Array<{ key: string; name: string }>
  >([]);
  const key = JSON.stringify(state.integrations.zotero || null);
  return (
    <ZoteroForm
      key={key}
      zMsg={zMsg}
      setZMsg={setZMsg}
      zCollections={zCollections}
      setZCollections={setZCollections}
    />
  );
}

function ZoteroForm({
  zMsg,
  setZMsg,
  zCollections,
  setZCollections,
}: {
  zMsg: { ok: boolean; text: string } | null;
  setZMsg: (m: { ok: boolean; text: string } | null) => void;
  zCollections: Array<{ key: string; name: string }>;
  setZCollections: (c: Array<{ key: string; name: string }>) => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const { tr } = useI18n();
  const hasKey = state.credentialStatus.zotero;
  const [zUser, setZUser] = useState(() => state.integrations.zotero?.userId || '');
  const [zKey, setZKey] = useState('');
  const [zCol, setZCol] = useState(
    () => state.integrations.zotero?.collectionKey || '',
  );
  const [zRemember, setZRemember] = useState(true);
  const [zBusy, setZBusy] = useState(false);

  return (
    <SectionCard
      title={tr('Zotero 直连推送')}
      badge={
        <span className="text-xs text-yj-muted">
          {hasKey ? tr('Key 已保存在本机') : tr('未配置 Key')}
        </span>
      }
    >
      <p className="text-xs leading-5 text-yj-muted">
        {tr(
          '浏览器直接请求 api.zotero.org（CORS 已实测放行），Key 不经过服务器也不写入 Git。用户 ID 可在',
        )}{' '}
        <a
          href="https://www.zotero.org/settings/keys"
          target="_blank"
          rel="noreferrer"
          className="text-yj-link underline"
        >
          {tr('Zotero 设置页')} <ExternalLink className="inline h-3 w-3" />
        </a>{' '}
        {tr('查看并创建 API Key。')}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label={tr('Zotero 用户 ID（数字）')}>
          <Input
            value={zUser}
            onChange={(e) => setZUser(e.target.value)}
            placeholder="12345678"
          />
        </Field>
        <Field label={tr('默认收藏夹（下拉选择）')}>
          {zCollections.length > 0 ? (
            <Select
              value={zCol}
              onChange={(e) => {
                const v = e.target.value;
                setZCol(v);
                void controller
                  .setZoteroCollectionKey(v)
                  .catch((err) =>
                    setZMsg({ ok: false, text: bridgeErrorText(err, tr) }),
                  );
              }}
            >
              <option value="">{tr('整个文库（不指定收藏夹）')}</option>
              {zCollections.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}（{c.key}）
                </option>
              ))}
            </Select>
          ) : (
            <Input
              value={zCol}
              onChange={(e) => setZCol(e.target.value.toUpperCase())}
              placeholder={tr('验证后自动出现下拉选项')}
              maxLength={8}
            />
          )}
        </Field>
        <Field label={tr('Zotero API Key')}>
          <Input
            type="password"
            value={zKey}
            onChange={(e) => setZKey(e.target.value)}
            placeholder={hasKey ? tr('已保存（重新输入可替换）') : 'API Key'}
            autoComplete="off"
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-yj-muted">
          <input
            type="checkbox"
            checked={zRemember}
            onChange={(e) => setZRemember(e.target.checked)}
          />{' '}
          {tr('记住 Key')}
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={zBusy || !zUser || (!zKey.trim() && !hasKey)}
          onClick={async () => {
            setZBusy(true);
            setZMsg(null);
            try {
              if (!zKey.trim() && hasKey) {
                const cols = await controller.fetchZoteroCollectionsList();
                setZCollections(cols);
                setZMsg({
                  ok: true,
                  text: tr('已读取 {{count}} 个收藏夹，请在下拉框选择默认收藏夹。', {
                    count: cols.length,
                  }),
                });
              } else {
                const cols = await controller.saveZoteroCredentials({
                  userId: zUser,
                  apiKey: zKey.trim(),
                  collectionKey: zCol,
                  remembered: zRemember,
                });
                setZCollections(cols);
                setZKey('');
                setZMsg({
                  ok: true,
                  text: tr(
                    'Zotero 连接成功（读取到 {{count}} 个收藏夹，可在下拉框选择默认收藏夹）。',
                    { count: cols.length },
                  ),
                });
              }
            } catch (e) {
              setZMsg({ ok: false, text: bridgeErrorText(e, tr) });
            } finally {
              setZBusy(false);
            }
          }}
        >
          {zBusy
            ? tr('验证中…')
            : zKey.trim()
              ? tr('验证并保存 Zotero 配置')
              : tr('读取收藏夹下拉列表')}
        </Button>
        <Field
          label={tr('Zotero 推送方式')}
          hint={tr(
            '仅应用于本机当前工作区的新收录。切换方式会取消尚未发送的自动任务，失败后可手动重试。',
          )}
        >
          <Select
            aria-label={tr('Zotero 推送方式')}
            value={state.zoteroMode}
            onChange={(e) => {
              const next = e.target.value as typeof state.zoteroMode;
              void controller
                .setZoteroMode(next)
                .catch((err) => setZMsg({ ok: false, text: bridgeErrorText(err, tr) }));
            }}
          >
            <option value="after-sync">{tr('对应版本同步到 GitHub 后推送')}</option>
            <option value="immediate">{tr('收录后立即推送')}</option>
            <option value="manual">{tr('完全手动，单篇或批量')}</option>
          </Select>
        </Field>
        {hasKey && (
          <Button size="sm" variant="ghost" onClick={() => controller.clearZoteroKey()}>
            {tr('清除本机 Key')}
          </Button>
        )}
      </div>
      {zMsg && (
        <p className={'text-sm ' + (zMsg.ok ? 'text-yj-success' : 'text-yj-warn')}>
          {zMsg.text}
        </p>
      )}
    </SectionCard>
  );
}
