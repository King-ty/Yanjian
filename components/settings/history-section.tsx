import { RestoreSection } from './restore-section.tsx';
import { useState } from 'react';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';

export function HistorySection() {
  const controller = useController();
  const { tr, dateLocale } = useI18n();
  type Rows = Awaited<ReturnType<typeof controller.listLocalSnapshots>>;
  const [rows, setRows] = useState<Rows | null>(null);
  const [selected, select] = useState<Rows[number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function act(task?: () => Promise<void>) {
    setBusy(true);
    setError(false);
    try {
      if (task) await task();
      setRows(await controller.listLocalSnapshots());
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void act(() => controller.createLocalSnapshot())}
        >
          {tr('创建本机快照')}
        </Button>
        <Button
          size="sm"
          disabled={busy}
          aria-expanded={rows !== null}
          onClick={() => (rows ? setRows(null) : void act())}
        >
          {rows ? tr('收起历史快照') : tr('查看历史快照')}
        </Button>
      </div>
      {error && <p role="alert">{tr('无法处理快照，请检查本机可用空间并重试。')}</p>}
      {rows && (
        <div className="space-y-2 text-sm">
          <p className="text-yj-muted">
            {tr('历史快照只保存在本机，清除站点数据前请另行导出。')}
          </p>
          {!rows.length && <p>{tr('暂无本机快照')}</p>}
          <ul className="divide-y divide-yj-line">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div>
                  <div>{new Date(row.at).toLocaleString(dateLocale)}</div>
                  <div className="text-xs text-yj-muted">
                    {row.reason === 'auto'
                      ? tr('定期快照')
                      : row.reason === 'manual'
                        ? tr('手动快照')
                        : tr('操作前快照')}
                    {row.records !== undefined && row.bytes !== undefined
                      ? ' · ' +
                        tr('{{count}} 条记录 · {{size}} KB', {
                          count: row.records,
                          size: Math.ceil(row.bytes / 1024),
                        })
                      : ''}
                  </div>
                </div>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    select(row);
                    setRows(null);
                  }}
                >
                  {tr('恢复此快照')}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void act(() => controller.exportLocalBackup(row.id))}
                >
                  {tr('导出此快照')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <RestoreSection
        key={selected?.id ?? ''}
        selected={selected}
        clear={() => select(null)}
        changed={() => void act()}
      />
    </section>
  );
}
