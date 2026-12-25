import { createContext, useContext } from "react";

export const SidePanelCoversSessionContext = createContext(false);

export function useSidePanelCoversSession(): boolean {
  return useContext(SidePanelCoversSessionContext);
}
