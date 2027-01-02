import { taskResultIdsFromParts } from "./task-result.ts";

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

export const deliveredInboxEntryIdsFromParts = (parts: unknown): string[] => [
  ...steeringEntryIdsFromParts(parts),
  ...taskResultIdsFromParts(parts),
];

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

export type EntrySandboxUploadPart = {
  type: "data-sandbox-upload";
  data: unknown;
  [key: string]: unknown;
};

export const isEntrySandboxUploadPart = (
  part: unknown,
): part is EntrySandboxUploadPart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "data-sandbox-upload" &&
  "data" in part;

const isTextPart = (
  part: unknown,
): part is { type: "text"; [key: string]: unknown } =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "text";

export const isSteeringSandboxUploadNotePart = (
  part: unknown,
): part is { type: "text"; sandboxUpload: unknown } =>
  isTextPart(part) && "sandboxUpload" in part;

// why: a stored steering upload is marked on a text note, so the summary can put back the data part a Turn converts to the same note
export const restoreSteeringSandboxUploads = (
  parts: readonly unknown[],
): unknown[] =>
  parts.map((part) => {
    if (isSteeringMessagePart(part)) {
      return {
        ...part,
        parts: restoreSteeringSandboxUploads(part.parts),
      };
    }
    if (isSteeringSandboxUploadNotePart(part)) {
      return { type: "data-sandbox-upload", data: part.sandboxUpload };
    }
    return part;
  });

// why: the stored and live steering part keeps files as the entry's own file part and marks a sandbox upload note
export const replaceSteeringPartParts = (
  currentParts: readonly unknown[],
  entryParts: unknown,
): unknown[] => {
  if (!Array.isArray(entryParts)) return [...currentParts];
  const source = entryParts as readonly unknown[];
  return currentParts.map((current, index) => {
    const entryPart = source[index];
    if (isEntryFilePart(entryPart)) return { ...entryPart };
    if (isEntrySandboxUploadPart(entryPart) && isTextPart(current)) {
      return { ...current, sandboxUpload: entryPart.data };
    }
    return current;
  });
};
