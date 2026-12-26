import { writeEntity, type Scope, type WriteOutcome } from "./api-write";

export const AGENT_SESSION_DELETE_CONSEQUENCE =
  "Its files are deleted too. Artifacts it created are kept.";

export const AGENT_SESSION_DELETE_COUNT_FAILED_CONSEQUENCE =
  "Its files and any tasks it delegated are deleted too. Artifacts are kept.";

export function agentSessionDeleteConsequence(
  delegatedTaskCount: number,
): string {
  if (delegatedTaskCount === 0) return AGENT_SESSION_DELETE_CONSEQUENCE;
  const tasks = delegatedTaskCount === 1 ? "task" : "tasks";
  return `Its files and the ${delegatedTaskCount} ${tasks} it delegated are deleted too. Artifacts are kept.`;
}

export function deleteAgentSession(
  backendUrl: string,
  scope: Scope,
  agentSessionId: string,
): Promise<WriteOutcome<unknown>> {
  return writeEntity(backendUrl, "sessions", scope, { id: agentSessionId });
}
