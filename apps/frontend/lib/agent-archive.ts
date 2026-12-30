import type { WriteOutcome } from "@/lib/api-write";
import { scopedUrl, writeAt, type Scope } from "@/lib/api-write";

export const ARCHIVED_AGENTS_ENTITY = "agents?archived=true";

export function archiveAgent(
  backendUrl: string,
  scope: Scope,
  agentId: string,
): Promise<WriteOutcome<{ message: string }>> {
  return writeAt(scopedUrl(backendUrl, `agents/${agentId}/archive`, scope), {
    method: "PUT",
    revalidateKeys: [scopedUrl(backendUrl, "agents", scope)],
  });
}

export function restoreAgent(
  backendUrl: string,
  scope: Scope,
  agentId: string,
): Promise<WriteOutcome<{ message: string }>> {
  return writeAt(scopedUrl(backendUrl, `agents/${agentId}/archive`, scope), {
    method: "DELETE",
    revalidateKeys: [scopedUrl(backendUrl, "agents", scope)],
  });
}
