import { startTransition, useEffect, useState } from "react";
import { useResetOnChange } from "@/hooks/use-reset-on-change";

// why: more than fill a tall screen, so what the User sees first is complete
export const MESSAGES_SHOWN_FIRST = 12;
const MESSAGES_PER_STEP = 10;

// why: a long transcript takes seconds to render whole, so its end shows at once and the rest follows while idle
export function useFirstShownMessage(agentSessionId: string, count: number) {
  const [waiting, setWaiting] = useState(Infinity);
  useResetOnChange(agentSessionId, () => setWaiting(Infinity));
  const first = Math.max(0, Math.min(waiting, count - MESSAGES_SHOWN_FIRST));

  useEffect(() => {
    if (count === 0 || waiting === 0) return;
    const showMore = () =>
      startTransition(() => setWaiting(Math.max(0, first - MESSAGES_PER_STEP)));
    // why: Safari has no requestIdleCallback
    if (typeof requestIdleCallback === "undefined") {
      const timer = setTimeout(showMore, 50);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(showMore, { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, [count, first, waiting]);

  return first;
}
