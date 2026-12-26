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

export type EntryFilePart = {
  type: "file";
  url: string;
  [key: string]: unknown;
};

export const isEntryFilePart = (part: unknown): part is EntryFilePart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "file" &&
  typeof (part as { url?: unknown }).url === "string";

// why: the stored and live steering part keeps a file as the Inbox entry's own file part
export const replaceSteeringPartParts = (
  currentParts: readonly unknown[],
  entryParts: unknown,
): unknown[] => {
  if (!Array.isArray(entryParts)) return [...currentParts];
  const source = entryParts as readonly unknown[];
  return currentParts.map((current, index) => {
    const entryPart = source[index];
    return isEntryFilePart(entryPart) ? { ...entryPart } : current;
  });
};
