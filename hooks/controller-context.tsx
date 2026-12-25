import { createContext, useContext, useSyncExternalStore } from 'react';
import type { AppFacade, ControllerState } from '@/lib/app/app-facade.ts';

export const ControllerContext = createContext<AppFacade | null>(null);

export function useController(): AppFacade {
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
