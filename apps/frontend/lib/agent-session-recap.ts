import { scopedUrl, writeAt } from "./api-write";

export function startSessionRecap(
  backendUrl: string | undefined,
  scope: { orgId: string; workspaceId: string },
  agentSessionId: string,
): void {
  if (!backendUrl) return;
  const url = scopedUrl(backendUrl, `sessions/${agentSessionId}/recap`, scope);
  void writeAt(url, { method: "POST", keepalive: true });
}
