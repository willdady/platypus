import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useBackendUrl } from "@/components/auth-provider";
import { stopAgentSessionTasks } from "@/lib/agent-session-cancel";
import type { Scope } from "@/lib/api-write";
import { useMutation } from "@/hooks/use-mutation";

type Stopping = {
  taskIds: ReadonlySet<string>;
  askedToStop: number;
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
  const taskIdsKey = taskIds.join("\n");
  const currentTaskIds = useMemo(
    () => new Set(taskIdsKey ? taskIdsKey.split("\n") : []),
    [taskIdsKey],
  );

  useEffect(() => {
    if (!stopping) return;
    const remaining = [...stopping.taskIds].filter((id) =>
      currentTaskIds.has(id),
    ).length;
    if (remaining <= stopping.taskIds.size - stopping.askedToStop) {
      setStopping(null);
    }
  }, [currentTaskIds, stopping]);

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
      setStopping({
        taskIds: requested,
        askedToStop: outcome.data.stopped,
      });
      return;
    }
    toast.error(outcome.message);
  });

  const stopAll = useCallback(() => {
    if (!agentSessionId || !scope || pending || stopping) return;
    void requestStop();
  }, [agentSessionId, pending, requestStop, scope, stopping]);

  return {
    stopAll,
    stopping: pending || stopping !== null,
  };
}
