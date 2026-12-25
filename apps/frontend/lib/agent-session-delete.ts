import { writeEntity, type Scope, type WriteOutcome } from "./api-write";

export const AGENT_SESSION_DELETE_CONSEQUENCE =
  "Its files are deleted too. Artifacts it created are kept.";

export function deleteAgentSession(
  backendUrl: string,
  scope: Scope,
  agentSessionId: string,
): Promise<WriteOutcome<unknown>> {
  return writeEntity(backendUrl, "sessions", scope, { id: agentSessionId });
}
