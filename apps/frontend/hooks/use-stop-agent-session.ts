import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBackendUrl } from "@/components/auth-provider";
import { scopedPath, writeAt, type Scope } from "@/lib/api-write";
import { joinUrl } from "@/lib/utils";

export function useStopAgentSession({
  scope,
  agentSessionId,
  running,
  onStopped,
}: {
  scope: Scope;
  agentSessionId: string;
  running: boolean;
  onStopped?: () => void;
}) {
  const backendUrl = useBackendUrl();
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const runningRef = useRef(running);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  const stop = useCallback(async () => {
    if (!agentSessionId || requestedId === agentSessionId) return;
    setRequestedId(agentSessionId);
    const outcome = await writeAt(
      joinUrl(
        backendUrl || "",
        `${scopedPath("sessions", scope)}/${agentSessionId}/cancel`,
      ),
      { method: "POST" },
    );
    if (outcome.outcome === "success") {
      onStopped?.();
      return;
    }
    setRequestedId((current) => (current === agentSessionId ? null : current));
    if (runningRef.current) toast.error(outcome.message);
  }, [agentSessionId, backendUrl, onStopped, requestedId, scope]);

  return {
    stop,
    stopPending: requestedId === agentSessionId && running,
  };
}
