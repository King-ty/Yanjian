import { useState, useEffect } from 'react';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import type { RestoreInput, RestoreMode } from '@/lib/app/restore-actions.ts';
import { MAX_ARCHIVE } from '@/lib/domain/backup-archive.ts';
import { Button } from '../ui/button.tsx';

export function RestoreSection({
  selected,
  clear,
  changed,
}: {
  selected: { id: string; at: number } | null;
  clear: () => void;
  changed: () => void;
}) {
  const ctl = useController();
  const { tr, dateLocale } = useI18n();
  type Preview = Awaited<ReturnType<typeof ctl.previewRestore>>;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mode, setMode] = useState<RestoreMode>('merge');
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => () => ctl.cancelRestore?.(), [ctl]);
  function reset() {
    ctl.cancelRestore();
    setPreview(null);
    setNotice('');
    setDone(false);
  }
  async function check() {
    let input: RestoreInput;
    if (selected) input = { snapshot: selected.id };
    else if (file && file.size <= MAX_ARCHIVE) input = { file: await file.text() };
    else throw Error();
    const p = await ctl.previewRestore(input, mode);
    setPreview(p);
  }
  async function run(confirm: boolean) {
    setBusy(true);
    setNotice('');
    setDone(false);
    try {
      if (confirm && preview) {
        await ctl.confirmRestore(preview.id);
        setPreview(null);
        setFile(null);
        setRev((r) => r + 1);
        setMode('merge');
        setDone(true);
        changed();
      } else await check();
    } catch (err) {
      setPreview(null);
      const message = err instanceof Error ? err.message : '';
      if (confirm && message.includes('资料已变化')) {
        try {
          await check();
          setNotice(tr('资料有变化，已重新计算差异，请再次核对。'));
          return;
        } catch {
          /* Re-read errors are reported without exposing backup text. */
        }
      }
      setNotice(
        message.includes('只支持合并')
          ? tr('旧版或不完整备份只支持合并')
          : message.includes('归属')
            ? tr('备份归属与当前工作区不符')
            : message.includes('同名报告')
              ? tr('同名报告内容不同，请先核对原文件')
              : confirm
                ? tr('恢复未完成，请核对同步状态和本机空间后重新预览。')
                : tr('无法预览，请检查备份格式、校验值和大小。'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-2 border-t border-yj-line pt-3 text-sm"
    >
      <legend className="font-medium">{tr('从备份恢复')}</legend>
      {selected ? (
        <p>
          {tr('本机快照')} · {new Date(selected.at).toLocaleString(dateLocale)}
        </p>
      ) : (
        <label className="block">
          {tr('选择备份文件')}
          <input
            key={rev}
            type="file"
            accept=".json,application/json"
            className="mt-1 block w-full truncate text-sm"
            onChange={(e) => {
              reset();
              setFile(e.target.files?.[0] ?? null);
              setMode('merge');
            }}
          />
        </label>
      )}
      {(selected || file) && !done && (
        <>
          <div className="flex flex-wrap gap-3">
            {(['merge', 'replace'] as const).map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-1">
                <input
                  type="radio"
                  name="restore-mode"
                  checked={mode === m}
                  onChange={() => {
                    reset();
                    setMode(m);
                  }}
                />
                {m === 'merge' ? tr('合并到本机') : tr('替换本机资料')}
              </label>
            ))}
          </div>
          {preview && (
            <>
              <p className="break-words">
                {preview.source
                  ? preview.source.ownerRepo +
                    ' · ' +
                    preview.source.branch +
                    ' · #' +
                    preview.source.expectedRepoId
                  : tr('未记录来源仓库，请核对当前工作区。')}{' '}
                {preview.exportedAt &&
                  new Date(preview.exportedAt).toLocaleString(dateLocale)}
              </p>
              {preview.partial && <p>{tr('旧版或不完整备份只支持合并')}</p>}
              <ul>
                {(
                  [
                    ['records', tr('正式资料')],
                    ['reports', tr('投递报告')],
                    ['decisions', tr('审核记录')],
                    ['aliases', tr('别名映射')],
                    ['tombstones', tr('删除标记')],
                  ] as const
                ).map(([key, label]) => (
                  <li key={key}>
                    {label} ·{' '}
                    {tr(
                      '新增 {{added}} · 不同 {{changed}} · 仅本机 {{onlyHere}}',
                      preview.diff[key],
                    )}
                  </li>
                ))}
              </ul>
              {preview.diff.settingsChanged && (
                <p>{tr('研究兴趣或外部库设置有变化。')}</p>
              )}
              <p>
                {tr('备份待同步 {{pending}} · 恢复后冲突 {{count}}', {
                  pending: preview.pending ?? '—',
                  count: preview.conflicts,
                })}
              </p>
              <p>
                {mode === 'replace'
                  ? tr('仅本机的内容将从当前工作区移除。')
                  : tr('保留仅本机的内容，有冲突时请手动选择。')}
              </p>
              <p>
                {tr(
                  '先保存操作前快照。恢复会断开连接、关闭自动同步并清空外部推送队列和撤销历史。请在本机核对后再重新连接。',
                )}
              </p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void run(!!preview)}>
              {preview ? tr('确认恢复到本机') : tr('预览恢复差异')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                reset();
                setFile(null);
                setRev((r) => r + 1);
                clear();
              }}
            >
              {tr('取消')}
            </Button>
          </div>
        </>
      )}
      {notice && <p role="alert">{notice}</p>}
      {done && (
        <p role="status">
          {tr('已恢复到本机，尚未上传。')}{' '}
          {selected && (
            <Button size="sm" onClick={clear}>
              {tr('完成核对')}
            </Button>
          )}
        </p>
      )}
    </fieldset>
  );
}
