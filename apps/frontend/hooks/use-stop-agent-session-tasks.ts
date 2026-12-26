import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useBackendUrl } from "@/components/auth-provider";
import { stopAgentSessionTasks } from "@/lib/agent-session-cancel";
import type { Scope } from "@/lib/api-write";
import { useMutation } from "@/hooks/use-mutation";

type Stopping = {
  taskIds: ReadonlySet<string>;
};

export function useStopAgentSessionTasks({
  scope,
  agentSessionId,
  taskIds,
  onStarted,
  onStopped,
}: {
  scope?: Scope;
  agentSessionId?: string;
  taskIds: readonly string[];
  onStarted?: () => void;
  onStopped?: () => void;
}) {
  const backendUrl = useBackendUrl();
  const [stopping, setStopping] = useState<Stopping | null>(null);
  const currentTaskIds = new Set(taskIds);
  const stoppingActive =
    stopping !== null &&
    [...stopping.taskIds].some((id) => currentTaskIds.has(id));

  const { run: requestStop, pending } = useMutation(async () => {
    if (!agentSessionId || !scope) return;
    onStarted?.();
    const requested = new Set(taskIds);
    const outcome = await stopAgentSessionTasks(
      backendUrl,
      scope,
      agentSessionId,
    );
    if (outcome.outcome === "success") {
      onStopped?.();
      // why: only a failed cancel leaves a task running that this press will not stop
      setStopping(outcome.data.failed > 0 ? null : { taskIds: requested });
      return;
    }
    toast.error(outcome.message);
  });

  const stopAll = useCallback(() => {
    if (!agentSessionId || !scope || pending || stoppingActive) return;
    void requestStop();
  }, [agentSessionId, pending, requestStop, scope, stoppingActive]);

  return {
    stopAll,
    stopping: pending || stoppingActive,
  };
}
