import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBackendUrl } from "@/components/auth-provider";
import { cancelAgentSession } from "@/lib/agent-session-cancel";
import type { Scope } from "@/lib/api-write";
import { useMutation } from "@/hooks/use-mutation";

export function useStopAgentSession({
  scope,
  agentSessionId,
  running,
  onStopped,
}: {
  scope?: Scope;
  agentSessionId?: string;
  running: boolean;
  onStopped?: () => void;
}) {
  const backendUrl = useBackendUrl();
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const runningRef = useRef(running);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  const { run: requestStop, pending } = useMutation(
    async (id: string, currentScope: Scope) => {
      const outcome = await cancelAgentSession(backendUrl, currentScope, id);
      if (outcome.outcome === "success") {
        setRequestedId(id);
        onStopped?.();
        return;
      }
      if (runningRef.current) toast.error(outcome.message);
    },
  );

  const stop = useCallback(() => {
    if (!agentSessionId || !scope || requestedId === agentSessionId) return;
    void requestStop(agentSessionId, scope);
  }, [agentSessionId, requestStop, requestedId, scope]);

  return {
    stop,
    stopPending: pending || (requestedId === agentSessionId && running),
  };
}
