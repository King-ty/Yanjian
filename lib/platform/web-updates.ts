// Registers the static shell Service Worker and surfaces non-disruptive update prompts.
// Never auto-reloads over unsynced user work; caller decides when to apply.

export function watchWebAppUpdates(
  onUpdateReady: (apply: () => void) => void,
): () => void {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return () => {};
  }

  let disposed = false;
  let applying = false;

  const buildApply = (waiting: ServiceWorker) => () => {
    if (applying || disposed) return;
    applying = true;
    const reloadOnce = () => {
      window.removeEventListener('controllerchange', reloadOnce);
      window.location.reload();
    };
    window.addEventListener('controllerchange', reloadOnce);
    waiting.postMessage({ type: 'YANJIAN_SKIP_WAITING' });
    // Fallback reload if controllerchange does not fire promptly.
    setTimeout(() => {
      window.removeEventListener('controllerchange', reloadOnce);
      if (applying) window.location.reload();
    }, 2500);
  };

  const swUrl = new URL('sw.js', document.baseURI).href;
  const scopeUrl = new URL('./', document.baseURI).href;
  const scopePath = new URL(scopeUrl).pathname;

  void navigator.serviceWorker
    .register(swUrl, { scope: scopePath })
    .then((reg) => {
      if (disposed) return;
      const checkWaiting = () => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          onUpdateReady(buildApply(reg.waiting));
        }
      };
      checkWaiting();
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) {
            checkWaiting();
          }
        });
      });
    })
    .catch(() => {
      // Service Worker optional: app works online without it.
    });

  return () => {
    disposed = true;
  };
}
