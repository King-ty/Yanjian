import { createContext, useContext } from 'react';

export interface DemoModeValue {
  active: boolean;
  enter: () => Promise<void>;
  exit: () => void;
}

export const DemoModeContext = createContext<DemoModeValue>({
  active: false,
  enter: async () => {},
  exit: () => {},
});

export function useDemoMode(): DemoModeValue {
  return useContext(DemoModeContext);
}
