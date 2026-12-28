import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { Button } from './ui/button.tsx';

export function ReviewUndoDock({ onDone }: { onDone: () => void }) {
  const controller = useController();
  const { undo } = useControllerState();
  const { tr } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!undo) return null;
  const { key, label, kind, count } = undo;
  const blocked = error === '内容或关联已有修改，已保留当前版本';
  const title = {
    accept: tr('已收录'),
    dismiss: tr('已忽略'),
    append: tr('已追加观点'),
    reason: tr('已修改理由'),
    restore: tr('已恢复候选'),
  }[kind];
  async function act(skip = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (skip) await controller.actions.skipUndo(key);
      else await controller.actions.undoReview(key);
      onDone();
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-20 flex justify-center sm:bottom-5">
      <div
        data-testid="review-undo"
        className="pointer-events-auto w-full max-w-sm rounded-2xl border border-yj-info-line bg-yj-surface px-3 py-1.5 text-sm shadow-lg"
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-yj-ink" role="status">
            {title} · {label}
          </span>
          <span className="shrink-0 text-xs text-yj-muted">
            {tr('可撤销 {{count}} 步', { count })}
          </span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act()}>
            <Undo2 className="h-4 w-4" />
            {tr('撤销')}
          </Button>
        </div>
        {error && (
          <div role="alert" className="text-yj-warn">
            {localizeSystemMessage(error, tr)}
            {blocked && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void act(true)}
              >
                {tr('跳过这一步')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
