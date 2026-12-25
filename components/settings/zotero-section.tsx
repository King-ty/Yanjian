import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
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
  const hasKey = state.credentialStatus.zotero;
  const [zUser, setZUser] = useState(() => state.integrations.zotero?.userId || '');
  const [zKey, setZKey] = useState('');
  const [zCol, setZCol] = useState(
    () => state.integrations.zotero?.collectionKey || '',
  );
  const [zAutoPush, setZAutoPush] = useState(
    () => state.integrations.zotero?.autoPush ?? false,
  );
  const [zRemember, setZRemember] = useState(true);
  const [zBusy, setZBusy] = useState(false);

  return (
    <SectionCard
      title="Zotero 直连推送"
      badge={
        <span className="text-xs text-yj-muted">
          {hasKey ? 'Key 已保存在本机' : '未配置 Key'}
        </span>
      }
    >
      <p className="text-xs leading-5 text-yj-muted">
        浏览器直接请求 api.zotero.org（CORS 已实测放行），Key 不经过服务器也不写入
        Git。用户 ID 可在{' '}
        <a
          href="https://www.zotero.org/settings/keys"
          target="_blank"
          rel="noreferrer"
          className="text-yj-blue underline"
        >
          Zotero 设置页 <ExternalLink className="inline h-3 w-3" />
        </a>{' '}
        查看并创建 API Key。
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Zotero 用户 ID（数字）">
          <Input
            value={zUser}
            onChange={(e) => setZUser(e.target.value)}
            placeholder="12345678"
          />
        </Field>
        <Field label="默认收藏夹（下拉选择）">
          {zCollections.length > 0 ? (
            <Select
              value={zCol}
              onChange={(e) => {
                const v = e.target.value;
                setZCol(v);
                void controller
                  .setZoteroCollectionKey(v)
                  .catch((err) => setZMsg({ ok: false, text: toErrorMessage(err) }));
              }}
            >
              <option value="">整个文库（不指定收藏夹）</option>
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
              placeholder="验证后自动出现下拉选项"
              maxLength={8}
            />
          )}
        </Field>
        <Field label="Zotero API Key">
          <Input
            type="password"
            value={zKey}
            onChange={(e) => setZKey(e.target.value)}
            placeholder={hasKey ? '已保存（重新输入可替换）' : 'API Key'}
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
          记住 Key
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
                  text: `已读取 ${cols.length} 个收藏夹，请在下拉框选择默认收藏夹。`,
                });
              } else {
                const cols = await controller.saveZoteroCredentials({
                  userId: zUser,
                  apiKey: zKey.trim(),
                  collectionKey: zCol,
                  autoPush: zAutoPush,
                  remembered: zRemember,
                });
                setZCollections(cols);
                setZKey('');
                setZMsg({
                  ok: true,
                  text: `Zotero 连接成功（读取到 ${cols.length} 个收藏夹，可在下拉框选择默认收藏夹）。`,
                });
              }
            } catch (e) {
              setZMsg({ ok: false, text: toErrorMessage(e) });
            } finally {
              setZBusy(false);
            }
          }}
        >
          {zBusy
            ? '验证中…'
            : zKey.trim()
              ? '验证并保存 Zotero 配置'
              : '读取收藏夹下拉列表'}
        </Button>
        <label className="flex items-center gap-1.5 text-xs text-yj-muted">
          <input
            type="checkbox"
            checked={zAutoPush}
            onChange={(e) => {
              const v = e.target.checked;
              setZAutoPush(v);
              void controller.setZoteroAutoPush(v);
            }}
          />
          收录候选后自动推送到 Zotero
        </label>
        {hasKey && (
          <Button size="sm" variant="ghost" onClick={() => controller.clearZoteroKey()}>
            清除本机 Key
          </Button>
        )}
      </div>
      {zMsg && (
        <p className={'text-sm ' + (zMsg.ok ? 'text-[#197260]' : 'text-yj-warn')}>
          {zMsg.text}
        </p>
      )}
    </SectionCard>
  );
}
