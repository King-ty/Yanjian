import { useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import type { ObsidianConfig } from '@/lib/domain/types.ts';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';
import { Input, Field } from '../ui/input.tsx';
import { SectionCard } from '../ui/section-card.tsx';

export function ObsidianSection() {
  const state = useControllerState();
  const [obMsg, setObMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = JSON.stringify(state.integrations.obsidian || null);
  return <ObsidianForm key={key} obMsg={obMsg} setObMsg={setObMsg} />;
}

function ObsidianForm({
  obMsg,
  setObMsg,
}: {
  obMsg: { ok: boolean; text: string } | null;
  setObMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const controller = useController();
  const state = useControllerState();
  const { tr } = useI18n();
  const [ob, setOb] = useState<ObsidianConfig>(
    () =>
      state.integrations.obsidian || {
        repo: '',
        repoId: '',
        branch: 'main',
        dir: 'Research',
        vault: '',
      },
  );
  const [obToken, setObToken] = useState('');
  const [obRemember, setObRemember] = useState(true);
  const [obBusy, setObBusy] = useState(false);

  const save = async () => {
    setObBusy(true);
    setObMsg(null);
    try {
      let repoId = ob.repoId;
      if (!repoId) {
        const meta = await controller.fetchGitHubRepoMeta(
          ob.repo,
          obToken.trim() || undefined,
        );
        if (meta.private !== true)
          throw new Error(tr('Obsidian vault 仓库必须是私有仓库'));
        repoId = String(meta.id || '');
      }
      await controller.saveObsidianConfig(
        { ...ob, repoId, branch: ob.branch || 'main' },
        obToken.trim(),
        obRemember,
      );
      setObToken('');
      setObMsg({ ok: true, text: tr('Obsidian 配置已保存。') });
    } catch (e) {
      setObMsg({ ok: false, text: bridgeErrorText(e, tr) });
    } finally {
      setObBusy(false);
    }
  };

  return (
    <SectionCard title={tr('Obsidian 仓库同步')}>
      <p className="text-xs leading-5 text-yj-muted">
        {tr('推送目标为 Obsidian vault 对应的 GitHub 私有仓库，只会写入/覆盖带匹配')}{' '}
        <code>yanjian_id</code> {tr('的 Markdown 文件。')}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={tr('Vault 仓库（owner/repo）')}>
          <Input
            value={ob.repo}
            onChange={(e) => setOb({ ...ob, repo: e.target.value })}
            placeholder="your-name/obsidian-vault"
          />
        </Field>
        <Field label={tr('分支')}>
          <Input
            value={ob.branch}
            onChange={(e) => setOb({ ...ob, branch: e.target.value })}
            placeholder="main"
          />
        </Field>
        <Field label={tr('仓库内目录')}>
          <Input
            value={ob.dir}
            onChange={(e) => setOb({ ...ob, dir: e.target.value })}
            placeholder="Research"
          />
        </Field>
        <Field label={tr('Obsidian Vault 名称（用于 obsidian:// 拉起）')}>
          <Input
            value={ob.vault}
            onChange={(e) => setOb({ ...ob, vault: e.target.value })}
            placeholder="MyVault"
          />
        </Field>
      </div>
      <Field
        label={tr(
          'Vault 专用 Fine-grained Token（仅授权 vault 仓库；与数据仓库同库可留空复用）',
        )}
      >
        <Input
          type="password"
          value={obToken}
          onChange={(e) => setObToken(e.target.value)}
          placeholder={
            state.credentialStatus.obsidianVault
              ? tr('已保存（输入可替换）')
              : tr('可选')
          }
          autoComplete="off"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-yj-muted">
          <input
            type="checkbox"
            checked={obRemember}
            onChange={(e) => setObRemember(e.target.checked)}
          />{' '}
          {tr('记住 Token')}
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={obBusy || !ob.repo || !ob.vault || !ob.dir}
          onClick={save}
        >
          {obBusy ? tr('保存中…') : tr('保存 Obsidian 配置')}
        </Button>
      </div>
      {obMsg && (
        <p className={'text-sm ' + (obMsg.ok ? 'text-yj-success' : 'text-yj-warn')}>
          {obMsg.text}
        </p>
      )}
    </SectionCard>
  );
}
