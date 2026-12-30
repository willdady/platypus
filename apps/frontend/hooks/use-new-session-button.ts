import { createContext, useContext } from "react";

// why: the command menu presses the header's own button, so a disabled one (an empty Session) makes Enter do nothing
export const NewSessionButtonContext = createContext<{
  newSessionButton: HTMLElement | null;
  setNewSessionButton?: (button: HTMLElement | null) => void;
}>({ newSessionButton: null });

export function useNewSessionButton() {
  return useContext(NewSessionButtonContext);
}
