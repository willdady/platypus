import {
  sandboxUploadSchema,
  type PlatypusUIMessage,
  type SandboxUpload,
} from "@platypus/schemas";
import type { FileUIPart, TextUIPart } from "ai";

export type SteeringMessagePart = {
  type: "steering-message";
  id: string;
  parts: Array<TextUIPart | FileUIPart>;
};

export function isSteeringMessagePart(
  part: unknown,
): part is SteeringMessagePart {
  if (typeof part !== "object" || part === null) return false;
  const candidate = part as { type?: unknown; id?: unknown; parts?: unknown };
  return (
    candidate.type === "steering-message" &&
    typeof candidate.id === "string" &&
    Array.isArray(candidate.parts)
  );
}

export function sandboxUploadOfSteeringPart(
  part: unknown,
): SandboxUpload | null {
  if (typeof part !== "object" || part === null) return null;
  const candidate = part as { type?: unknown; sandboxUpload?: unknown };
  if (candidate.type !== "text") return null;
  const parsed = sandboxUploadSchema.safeParse(candidate.sandboxUpload);
  return parsed.success ? parsed.data : null;
}

export function steeringMessageText(parts: readonly unknown[]): string {
  return parts
    .filter(
      (part) =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        sandboxUploadOfSteeringPart(part) === null,
    )
    .map((part) => (part as TextUIPart).text)
    .join("");
}

export function steeringMessageUploads(
  parts: readonly unknown[],
): SandboxUpload[] {
  return parts.flatMap((part) => {
    const upload = sandboxUploadOfSteeringPart(part);
    return upload ? [upload] : [];
  });
}

export function steeringEntryIdsFromMessages(
  messages: readonly PlatypusUIMessage[],
): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (isSteeringMessagePart(part)) ids.add(part.id);
    }
  }
  return ids;
}
