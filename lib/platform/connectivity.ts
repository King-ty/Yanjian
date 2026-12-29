// A presentation hint only. Never use navigator.onLine to block a real request.
export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function watchConnectivity(check: () => void): () => void {
  window.addEventListener('online', check);
  window.addEventListener('offline', check);
  return () => {
    window.removeEventListener('online', check);
    window.removeEventListener('offline', check);
  };
}
