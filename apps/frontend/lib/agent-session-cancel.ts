import {
  scopedPath,
  writeAt,
  type Scope,
  type WriteOutcome,
} from "./api-write";
import { joinUrl } from "./utils";

export function cancelAgentSession(
  backendUrl: string | undefined,
  scope: Scope,
  agentSessionId: string,
): Promise<WriteOutcome<unknown>> {
  return writeAt(
    joinUrl(
      backendUrl || "",
      `${scopedPath("sessions", scope)}/${agentSessionId}/cancel`,
    ),
    { method: "POST" },
  );
}
