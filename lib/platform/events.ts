interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  addEventListener(
    type: 'message',
    listener: (event: { data?: unknown }) => void,
  ): void;
  removeEventListener(
    type: 'message',
    listener: (event: { data?: unknown }) => void,
  ): void;
}

type ChannelCtor = new (name: string) => BroadcastChannelLike;

export function createWorkspaceEvents(
  channelName = 'yanjian-changes-v1',
  deps: {
    Channel?: ChannelCtor | null;
    windowId?: string;
    customTarget?: EventTarget | null;
  } = {},
) {
  const Ctor =
    deps.Channel !== undefined
      ? deps.Channel
      : typeof BroadcastChannel !== 'undefined'
        ? (BroadcastChannel as unknown as ChannelCtor)
        : null;
  const target =
    deps.customTarget !== undefined
      ? deps.customTarget
      : typeof window !== 'undefined'
        ? window
        : null;
  const windowId = deps.windowId || crypto.randomUUID();
  const listeners = new Set<() => void>();

  function openChannel(): BroadcastChannelLike | null {
    if (!Ctor) return null;
    try {
      const ch = new Ctor(channelName);
      // Node BroadcastChannel keeps the event loop alive unless unrefed; browsers ignore this.
      (ch as { unref?: () => void }).unref?.();
      return ch;
    } catch {
      return null;
    }
  }

  const channel = openChannel();
  const onMessage = (event: { data?: unknown }) => {
    const data = event.data as { source?: string } | undefined;
    if (data?.source !== windowId) {
      for (const fn of listeners) fn();
    }
  };
  channel?.addEventListener('message', onMessage);

  const onLocalCustom = () => {
    for (const fn of listeners) fn();
  };
  target?.addEventListener('yanjian-local-poke', onLocalCustom);

  return {
    announce(): void {
      try {
        channel?.postMessage({ source: windowId });
      } catch {
        // Notification failure must never fail an already-committed write.
      }
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close(): void {
      channel?.removeEventListener('message', onMessage);
      target?.removeEventListener('yanjian-local-poke', onLocalCustom);
      channel?.close();
      listeners.clear();
    },
  };
}
