import type { PlatypusUIMessage } from "@platypus/schemas";

export function delegatedSessionIdFor(
  metadata: unknown,
  toolCallId: string,
): string | undefined {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const mapping = (metadata as { delegatedSessions?: unknown })
    .delegatedSessions;
  if (typeof mapping !== "object" || mapping === null) return undefined;
  const id = (mapping as Record<string, unknown>)[toolCallId];
  return typeof id === "string" && id ? id : undefined;
}

export function delegatedSessionIdsFromMessages(
  messages: readonly PlatypusUIMessage[],
): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    const mapping = message.metadata?.delegatedSessions;
    if (!mapping) continue;
    for (const id of Object.values(mapping)) {
      if (typeof id === "string" && id.length > 0) ids.add(id);
    }
  }
  return ids;
}
