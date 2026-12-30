"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { NewSessionButtonContext } from "@/hooks/use-new-session-button";

type Side = "start" | "end";

type HeaderActionsContextValue = {
  targets: Record<Side, HTMLElement | null>;
  setTarget: Record<Side, (target: HTMLElement | null) => void>;
};

const HeaderActionsContext = createContext<HeaderActionsContextValue | null>(
  null,
);

export function HeaderActionsProvider({ children }: { children: ReactNode }) {
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const value = useMemo(
    () => ({
      targets: { start, end },
      setTarget: { start: setStart, end: setEnd },
    }),
    [start, end],
  );
  const [newSessionButton, setNewSessionButton] = useState<HTMLElement | null>(
    null,
  );
  const newSession = useMemo(
    () => ({ newSessionButton, setNewSessionButton }),
    [newSessionButton],
  );

  return (
    <HeaderActionsContext.Provider value={value}>
      <NewSessionButtonContext.Provider value={newSession}>
        {children}
      </NewSessionButtonContext.Provider>
    </HeaderActionsContext.Provider>
  );
}

// why: page content portals its actions into this marker
export function HeaderActionsSlot({ side = "end" }: { side?: Side }) {
  const context = useContext(HeaderActionsContext);

  return (
    <div
      ref={context?.setTarget[side]}
      className="contents"
      data-testid={side === "end" ? "header-actions" : "header-start"}
    />
  );
}

// why: outside the shell there is no top bar to hold the actions
export function HeaderActionsPortal({
  side = "end",
  children,
}: {
  side?: Side;
  children: ReactNode;
}) {
  const context = useContext(HeaderActionsContext);

  const target = context?.targets[side];

  return target ? createPortal(children, target) : null;
}
