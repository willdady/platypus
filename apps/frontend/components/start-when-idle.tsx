"use client";

import { startTransition, useEffect, useState, type ReactNode } from "react";
import { useIsHydrating } from "@/hooks/use-is-hydrating";

const LEAVE_AS_SENT = { __html: "" };

// why: on a page load React keeps the server's HTML here as it is, so the composer starts first
export function StartWhenIdle({ children }: { children: ReactNode }) {
  const isHydrating = useIsHydrating();
  const [isWaiting, setIsWaiting] = useState(isHydrating);

  useEffect(() => {
    if (!isWaiting) return;
    const start = () => startTransition(() => setIsWaiting(false));
    // why: Safari has no requestIdleCallback
    if (typeof requestIdleCallback === "undefined") {
      const timer = setTimeout(start, 50);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(start, { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, [isWaiting]);

  if (isWaiting && typeof window !== "undefined") {
    return (
      <div
        key="sent"
        className="contents"
        suppressHydrationWarning
        dangerouslySetInnerHTML={LEAVE_AS_SENT}
      />
    );
  }
  return (
    <div key="started" className="contents">
      {children}
    </div>
  );
}
