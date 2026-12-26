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
