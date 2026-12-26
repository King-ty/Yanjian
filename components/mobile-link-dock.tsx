import { useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import { useController } from '@/hooks/controller-context.tsx';
import { Button } from './ui/button.tsx';
import { toErrorMessage } from '@/lib/utils/error.ts';

export default function MobileLinkDock({
  intervalMs = 3000,
}: { intervalMs?: number } = {}) {
  const controller = useController();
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
        if (alive && count > 0) setMsg(`已把 ${count} 条系统分享链接投入收件箱`);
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
  }, [controller, intervalMs]);

  if (!controller.supportsShareInbox) return null;

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      await controller.submitSharedUrl(url);
      setUrl('');
      setMsg('已投入收件箱，来源 share');
    } catch (err) {
      setMsg(toErrorMessage(err, '投递失败，请检查链接'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="mobile-link-dock"
      className="mb-4 space-y-2 rounded-2xl border border-yj-line bg-white p-3.5"
      aria-label="链接快速投递"
    >
      <div className="flex items-center gap-1.5 text-sm font-medium text-yj-ink">
        <Link2 className="h-4 w-4 text-yj-blue" /> 链接快速投递到收件箱
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="粘贴 https:// 链接…"
          aria-label="待投递链接 URL"
          className="h-11 min-w-0 flex-1 rounded-lg border border-yj-line px-3 text-sm text-yj-ink outline-none"
        />
        <Button
          variant="secondary"
          disabled={busy || !url.trim()}
          onClick={() => void submit()}
        >
          {busy ? '投递中…' : '投递'}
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
