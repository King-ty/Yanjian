import { createContext, useContext } from 'react';

export interface DemoModeValue {
  active: boolean;
  enter: () => Promise<void>;
  reset: () => Promise<void>;
  exit: () => void;
}

export const DemoModeContext = createContext<DemoModeValue>({
  active: false,
  enter: async () => {},
  reset: async () => {},
  exit: () => {},
});

export function useDemoMode(): DemoModeValue {
  return useContext(DemoModeContext);
}
