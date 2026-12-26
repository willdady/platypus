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
}: {
  scope?: Scope;
  agentSessionId?: string;
  taskIds: readonly string[];
  onStarted?: () => void;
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
      // why: a partial stop leaves a task running that this count cannot track, so let the User try again now
      setStopping(
        outcome.data.stopped >= requested.size ? { taskIds: requested } : null,
      );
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
