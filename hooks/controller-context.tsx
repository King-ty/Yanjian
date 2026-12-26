import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ControllerState } from '@/lib/app/app-facade.ts';
import type { Controller } from '@/lib/app/notification-coordinator.ts';

export const ControllerContext = createContext<Controller | null>(null);

export function useController(): Controller {
  const ctx = useContext(ControllerContext);
  if (!ctx) throw new Error('ControllerContext missing');
  return ctx;
}

export function useControllerState(): ControllerState {
  const controller = useController();
  return useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
}
