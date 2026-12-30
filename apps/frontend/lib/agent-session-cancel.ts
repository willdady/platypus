import {
  scopedPath,
  writeAt,
  type Scope,
  type WriteOutcome,
} from "./api-write";
import { joinUrl } from "./utils";

export type CancelAgentSessionResponse = {
  message: string;
  returned?: unknown;
};

export function cancelAgentSession(
  backendUrl: string | undefined,
  scope: Scope,
  agentSessionId: string,
): Promise<WriteOutcome<CancelAgentSessionResponse>> {
  return writeAt(
    joinUrl(
      backendUrl || "",
      `${scopedPath("sessions", scope)}/${agentSessionId}/cancel`,
    ),
    { method: "POST" },
  );
}

export type StopAgentSessionTasksResponse = {
  stopped: number;
  failed: number;
};

export function stopAgentSessionTasks(
  backendUrl: string | undefined,
  scope: Scope,
  agentSessionId: string,
): Promise<WriteOutcome<StopAgentSessionTasksResponse>> {
  return writeAt(
    joinUrl(
      backendUrl || "",
      `${scopedPath("sessions", scope)}/${agentSessionId}/tasks/cancel`,
    ),
    { method: "POST" },
  );
}
