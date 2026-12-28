import { useEffect, useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { Link2 } from 'lucide-react';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from './ui/button.tsx';

export default function MobileLinkDock({
  intervalMs = 3000,
}: { intervalMs?: number } = {}) {
  const controller = useController();
  const { tr } = useI18n();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!controller.supportsShareInbox) return undefined;
    let alive = true;
    const poll = async () => {
      try {
        const urls = await controller.consumeSharedUrls();
        let count = 0;
        for (const u of urls) {
          try {
            await controller.submitSharedUrl(u);
            count++;
          } catch {
            // Continue remaining links.
          }
        }
        if (alive && count > 0) {
          setMsg(tr('已把 {{count}} 条系统分享链接投入收件箱', { count }));
        }
      } catch {
        // Ignore bridge transient errors during polling.
      }
    };
    void poll();
    const timer = setInterval(poll, intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [controller, intervalMs, tr]);

  if (!controller.supportsShareInbox) return null;

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      await controller.submitSharedUrl(url);
      setUrl('');
      setMsg(tr('已投入收件箱，来源 share'));
    } catch (err) {
      setMsg(bridgeErrorText(err, tr, tr('投递失败，请检查链接')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="mobile-link-dock"
      className="mb-4 space-y-2 rounded-2xl border border-yj-line bg-yj-surface p-3.5"
      aria-label={tr('链接快速投递')}
    >
      <div className="flex items-center gap-1.5 text-sm font-medium text-yj-ink">
        <Link2 className="h-4 w-4 text-yj-link" /> {tr('链接快速投递到收件箱')}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={tr('粘贴 https:// 链接…')}
          aria-label={tr('待投递链接 URL')}
          className="h-11 min-w-0 flex-1 rounded-lg border border-yj-line bg-yj-surface px-3 text-sm text-yj-ink outline-none"
        />
        <Button
          variant="secondary"
          disabled={busy || !url.trim()}
          onClick={() => void submit()}
        >
          {busy ? tr('投递中…') : tr('投递')}
        </Button>
      </div>
      {msg && (
        <p className="text-xs text-yj-muted" role="status">
          {msg}
        </p>
      )}
    </section>
  );
}
