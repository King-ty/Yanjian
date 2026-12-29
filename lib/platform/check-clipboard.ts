// Called only by an explicit Copy gesture. Never inspect the existing clipboard.
export async function copyCheckText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    /* Some WebViews expose the API but disallow access. */
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  field.readOnly = true;
  const prior = document.activeElement;
  try {
    document.body.appendChild(field);
    field.focus();
    field.select();
    field.setSelectionRange(0, text.length);
    if (!document.execCommand?.('copy')) throw new Error('Clipboard unavailable');
  } finally {
    field.remove();
    if (prior instanceof HTMLElement) prior.focus();
  }
}
