import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

// Keep keyboard navigation in the list after the focused review button disappears.
// Touch gestures leave the scroll position and focus up to the browser.
export function useReviewFocus() {
  const root = useRef<HTMLDivElement>(null);
  const pending = useRef<{
    control: HTMLElement;
    card: Element;
    sibling: Element | null;
  } | null>(null);
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || !['Enter', ' '].includes(event.key)) return;
    const control = event.target as HTMLElement;
    const card = control.closest('[data-candidate-id]');
    if (card && (event.key === 'Enter' || control.tagName === 'BUTTON')) {
      pending.current = {
        control,
        card,
        sibling: card.nextElementSibling ?? card.previousElementSibling,
      };
    }
  };
  useLayoutEffect(() => {
    const last = pending.current;
    if (!last || last.control.isConnected) return;
    pending.current = null;
    if (root.current?.querySelector(':focus')) return;
    const target = last.card.isConnected ? last.card : last.sibling;
    const next = target?.isConnected
      ? target.querySelector<HTMLElement>('button')
      : null;
    const active =
      next ??
      root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    active?.focus({ preventScroll: true });
    active?.scrollIntoView?.({ block: 'nearest' });
  });
  return {
    ref: root,
    onKeyDownCapture,
    onFocusCapture: () => {
      pending.current = null;
    },
  };
}
