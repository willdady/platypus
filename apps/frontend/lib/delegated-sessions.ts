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
