import { createPortal } from 'react-dom';
import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { localizeSystemMessage } from '@/lib/i18n/labels.ts';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { Button } from './ui/button.tsx';

export function ReviewUndoDock({
  onDone,
  slot,
}: {
  onDone: () => void;
  slot?: HTMLDivElement | null;
}) {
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
  // Use the mobile header's existing height. A floating panel above the
  // bottom navigation can hide an entire row of dismissal reasons.
  const dock = (
    <div className="pointer-events-none flex sm:fixed sm:inset-x-3 sm:bottom-5 sm:z-20 sm:justify-center">
      <div
        data-testid="review-undo"
        className="pointer-events-auto w-full max-w-sm bg-yj-surface text-sm sm:rounded-2xl sm:border sm:border-yj-info-line sm:px-3 sm:py-1.5 sm:shadow-lg"
      >
        <div className="flex min-h-11 items-center gap-1 sm:gap-2">
          <span
            className="sr-only min-[390px]:not-sr-only min-[390px]:min-w-0 min-[390px]:flex-1 min-[390px]:truncate min-[390px]:text-yj-ink"
            role="status"
          >
            {title} · {label}
          </span>
          <span className="shrink-0 text-xs text-yj-muted">
            {tr('可撤销 {{count}} 步', { count })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0 bg-yj-pale max-sm:min-h-[44px] max-[390px]:w-[44px] max-[390px]:px-0 sm:bg-transparent"
            disabled={busy}
            onClick={() => void act()}
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            <span className="max-[390px]:sr-only">{tr('撤销')}</span>
          </Button>
        </div>
        {error && (
          <div
            role="alert"
            className="text-yj-warn max-sm:absolute max-sm:inset-x-0 max-sm:top-full max-sm:bg-yj-surface max-sm:px-3 max-sm:pb-2 max-sm:shadow-md"
          >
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
  return slot ? createPortal(dock, slot) : dock;
}
