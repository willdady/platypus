export type SteeringMessagePart = {
  type: "steering-message";
  id: string;
  parts: unknown[];
};

export const isSteeringMessagePart = (
  part: unknown,
): part is SteeringMessagePart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "steering-message" &&
  typeof (part as { id?: unknown }).id === "string" &&
  Array.isArray((part as { parts?: unknown }).parts);

export const steeringEntryIdsFromParts = (parts: unknown): string[] => {
  if (!Array.isArray(parts)) return [];
  const ids: string[] = [];
  for (const part of parts) {
    if (isSteeringMessagePart(part)) ids.push(part.id);
  }
  return ids;
};
