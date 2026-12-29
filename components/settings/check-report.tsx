import { useState } from 'react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import type { ReportPreview } from '@/lib/app/check-report.ts';
import { Button } from '../ui/button.tsx';

export function CheckReport() {
  const controller = useController();
  const state = useControllerState();
  const { tr } = useI18n();
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [approved, setApproved] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<void>, success: string, failure: string) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await fn();
      setMessage(success);
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  const clear = () => {
    setApproved(false);
    setPreview(null);
    setSent(false);
    setError('');
    setMessage('');
  };
  return (
    <div className="space-y-3 text-sm" data-testid="check-report">
      {!preview ? (
        <Button
          variant="secondary"
          disabled={busy}
          type="button"
          data-testid="report-preview"
          onClick={() =>
            void act(
              async () => {
                const { checks, lastSuccessAt } = controller.getNotificationState();
                setPreview(await controller.previewChecks({ checks, lastSuccessAt }));
              },
              '',
              tr('暂时无法生成诊断报告'),
            )
          }
        >
          {tr('预览诊断报告')}
        </Button>
      ) : (
        <div className="space-y-3 rounded-xl border border-yj-line bg-yj-surface p-3">
          <p className="text-sm text-yj-body">
            {tr('仅包含平台、版本、时间和检查结果。以下内容可复制、保存或提交。')}
          </p>
          <textarea
            data-testid="report-text"
            className="w-full rounded-lg border border-yj-line bg-yj-soft p-2 font-mono text-xs text-yj-body"
            readOnly
            aria-label={tr('诊断报告预览')}
            rows={8}
            value={preview.text}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              variant="secondary"
              data-testid="report-copy"
              onClick={() =>
                void act(
                  preview.copy,
                  tr('报告已复制'),
                  tr('复制失败，请选中预览内容手动复制'),
                )
              }
            >
              {tr('复制报告')}
            </Button>
            <Button
              type="button"
              disabled={busy}
              variant="secondary"
              data-testid="report-save"
              onClick={() =>
                void act(
                  preview.save,
                  tr('已请求保存报告'),
                  tr('未保存报告，请重试或复制内容'),
                )
              }
            >
              {tr('保存报告')}
            </Button>
          </div>
          {preview.submit && state.githubConnected && !sent && (
            <>
              <label className="flex min-h-11 items-start gap-2 text-xs leading-relaxed text-yj-body">
                <input
                  className="mt-1"
                  type="checkbox"
                  data-testid="report-consent"
                  disabled={busy}
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                {tr(
                  '我已核对预览，同意提交到当前私库。即使删除文件，Git 历史仍可能保留这份报告。',
                )}
              </label>
              <Button
                type="button"
                data-testid="report-submit"
                disabled={!approved || busy || state.syncing}
                onClick={() => {
                  const send = preview.submit;
                  if (!send || !approved || sent) return;
                  void act(
                    async () => {
                      await send();
                      setSent(true);
                    },
                    tr('报告已提交到私库'),
                    tr('提交未确认。可保存到本机，或核对权限和网络后重试。'),
                  );
                }}
              >
                {tr('提交到当前私库')}
              </Button>
            </>
          )}
          <Button
            className="ml-1"
            type="button"
            variant="ghost"
            disabled={busy}
            data-testid="report-close"
            onClick={clear}
          >
            {tr('关闭预览')}
          </Button>
        </div>
      )}
      {message && (
        <p role="status" className="text-xs text-yj-success">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-yj-warn">
          {error}
        </p>
      )}
    </div>
  );
}
