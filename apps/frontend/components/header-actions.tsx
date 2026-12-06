"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type HeaderActionsContextValue = {
  target: HTMLElement | null;
  setTarget: (target: HTMLElement | null) => void;
};

const HeaderActionsContext = createContext<HeaderActionsContextValue | null>(
  null,
);

export function HeaderActionsProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ target, setTarget }), [target]);

  return (
    <HeaderActionsContext.Provider value={value}>
      {children}
    </HeaderActionsContext.Provider>
  );
}

// why: page content portals its actions into this marker
export function HeaderActionsSlot() {
  const context = useContext(HeaderActionsContext);

  return (
    <div
      ref={context?.setTarget}
      className="contents"
      data-testid="header-actions"
    />
  );
}

// why: outside the shell there is no top bar to hold the actions
export function HeaderActionsPortal({ children }: { children: ReactNode }) {
  const context = useContext(HeaderActionsContext);

  return context?.target ? createPortal(children, context.target) : null;
}
