import { AlertTriangle } from 'lucide-react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { useState } from 'react';
import type { ConflictResolution } from '../lib/domain/types.ts';
import { Input, Textarea } from './ui/input.tsx';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from './ui/button.tsx';
import type { TrFn } from '@/lib/i18n/index.ts';

function brief(v: unknown, tr: TrFn): string {
  if (v === null || v === undefined) return tr('（无 / 已删除）');
  if (typeof v === 'string') return v.slice(0, 200) || tr('（空字符串）');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.title === 'string')
      return (o.title + '（' + String(o.reason ?? o.topic ?? '') + '）').slice(0, 200);
    if (typeof o.reason === 'string')
      return (
        tr('状态：') + String(o.status) + tr('，理由：') + (o.reason || tr('（无）'))
      );
  }
  return JSON.stringify(v).slice(0, 200);
}

export default function ConflictsWorkspace() {
  const controller = useController();
  const state = useControllerState();
  const { tr } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editText, setEditText] = useState('');
  const [editError, setEditError] = useState('');
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});

  const runResolve = async (id: string, choice: ConflictResolution) => {
    setActionErrors((prev) => ({ ...prev, [id]: '' }));
    try {
      await controller.actions.resolveConflict(id, choice);
    } catch (err) {
      setActionErrors((prev) => ({ ...prev, [id]: bridgeErrorText(err, tr) }));
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-wide text-yj-ink">
          {tr('冲突审阅')}
        </h1>
        <p className="mt-1 text-sm text-yj-muted">
          {tr(
            '多设备或外部写入同时改动同一处时，研笺不会静默覆盖。无冲突的改动已照常同步，冲突项暂保留双方版本等你裁决。',
          )}
        </p>
        {state.githubConnected &&
          !state.autoSyncEnabled &&
          (state.conflicts.length > 0 || state.pendingEdits > 0) && (
            <p className="mt-1 text-sm text-yj-muted">
              {tr('已关闭自动同步。裁决先保存在本机，点击顶部的“待同步”即可上传。')}
            </p>
          )}
      </div>

      {state.conflicts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-yj-line px-4 py-12 text-center text-yj-muted">
          {tr('当前没有待解决的冲突')}
        </div>
      ) : (
        <ul className="space-y-3">
          {state.conflicts.map((c) => (
            <li
              key={c.id}
              className="rounded-2xl border border-yj-amber-line bg-yj-surface p-4"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-yj-amber">
                <AlertTriangle className="h-4 w-4" />
                {c.collection === 'records'
                  ? tr('正式库记录')
                  : c.collection === 'decisions'
                    ? tr('候选审核决策')
                    : c.collection}
                <code className="font-normal text-xs text-yj-muted">{c.entityId}</code>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-yj-line bg-yj-soft p-3">
                  <div className="text-xs font-medium text-yj-muted">
                    {tr('本机版本')}
                  </div>
                  <p className="mt-1 break-words text-sm text-yj-ink">
                    {brief(c.local, tr)}
                  </p>
                </div>
                <div className="rounded-xl border border-yj-line bg-yj-soft p-3">
                  <div className="text-xs font-medium text-yj-muted">
                    {tr('远端版本')}
                  </div>
                  <p className="mt-1 break-words text-sm text-yj-ink">
                    {brief(c.remote, tr)}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  onClick={() => void runResolve(c.id, 'local')}
                >
                  {state.autoSyncEnabled && state.githubConnected
                    ? tr('采用本机版本并同步')
                    : tr('采用本机版本')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void runResolve(c.id, 'remote')}
                >
                  {tr('采用远端版本')}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditError('');
                    if (editingId === c.id) {
                      setEditingId(null);
                      return;
                    }
                    setEditingId(c.id);
                    if (c.collection === 'records') {
                      const baseR = c.local || c.remote;
                      setEditTitle(baseR?.title || '');
                      setEditText(baseR?.body || '');
                    } else if (c.collection === 'decisions') {
                      setEditTitle('');
                      setEditText((c.local || c.remote)?.reason || '');
                    } else {
                      setEditTitle('');
                      setEditText('');
                    }
                  }}
                >
                  {tr('手动编辑合并')}
                </Button>
              </div>
              {actionErrors[c.id] && (
                <p className="mt-2 text-xs text-yj-warn">{actionErrors[c.id]}</p>
              )}
              {editingId === c.id && (
                <div className="mt-3 space-y-2 rounded-xl border border-yj-line bg-yj-soft p-3">
                  {c.collection === 'records' && (
                    <Input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder={tr('记录标题')}
                    />
                  )}
                  <Textarea
                    rows={5}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    placeholder={
                      c.collection === 'decisions'
                        ? tr('忽略理由（≤40字）')
                        : tr('合并后的正文')
                    }
                  />
                  {editError && <p className="text-xs text-yj-warn">{editError}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        setEditError('');
                        try {
                          if (c.collection === 'records') {
                            const baseR = c.local || c.remote || c.base;
                            if (!baseR) throw new Error(tr('缺少记录基础字段'));
                            await controller.actions.resolveConflict(c.id, {
                              record: { ...baseR, title: editTitle, body: editText },
                            });
                          } else if (c.collection === 'decisions') {
                            const d = c.local || c.remote;
                            await controller.actions.resolveConflict(
                              c.id,
                              d
                                ? { decision: { ...d, reason: editText.slice(0, 40) } }
                                : 'local',
                            );
                          } else {
                            throw new Error(tr('该类型冲突请使用上方选边按钮解决'));
                          }
                          setEditingId(null);
                        } catch (err) {
                          setEditError(
                            err instanceof Error ? err.message : String(err),
                          );
                        }
                      }}
                    >
                      {tr('保存合并结果')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                    >
                      {tr('取消')}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
