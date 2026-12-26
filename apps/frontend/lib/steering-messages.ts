import type { PlatypusUIMessage } from "@platypus/schemas";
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
