import type { PlatypusUIMessage } from "../types.ts";
import {
  isSteeringMessagePart,
  isSteeringSandboxUploadNotePart,
} from "./steering-message-parts.ts";
import { isTaskResultPart, taskResultDisplayText } from "./task-result.ts";

export type MessageSpeaker = "user" | "assistant";

export type MessagePiece = {
  speaker: MessageSpeaker;
  parts: PlatypusUIMessage["parts"];
};

export const pieceText = (parts: PlatypusUIMessage["parts"]): string =>
  parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");

type StoredMessageForPieces = {
  role: PlatypusUIMessage["role"];
  parts: readonly unknown[];
};

const speakerOf = (role: PlatypusUIMessage["role"]): MessageSpeaker =>
  role === "assistant" ? "assistant" : "user";

// why: one place decides which stored parts speak with another speaker
const specialPieceOf = (
  part: unknown,
): { speaker: MessageSpeaker; parts: readonly unknown[] } | undefined => {
  if (isSteeringMessagePart(part)) {
    return {
      speaker: "user",
      parts: part.parts.filter(
        (nested) => !isSteeringSandboxUploadNotePart(nested),
      ),
    };
  }
  // why: a task result is the Agent's result, never the User's words, so facts are never learned from it
  if (isTaskResultPart(part)) {
    return {
      speaker: "assistant",
      parts: [{ type: "text", text: taskResultDisplayText(part.data) }],
    };
  }
  return undefined;
};

export const splitStoredMessage = (
  message: StoredMessageForPieces,
): MessagePiece[] => {
  const speaker = speakerOf(message.role);
  const pieces: MessagePiece[] = [];
  let current: unknown[] = [];

  const flush = () => {
    if (current.length === 0) return;
    pieces.push({
      speaker,
      parts: current as PlatypusUIMessage["parts"],
    });
    current = [];
  };

  if (!Array.isArray(message.parts)) {
    return [{ speaker, parts: [] }];
  }

  for (const part of message.parts) {
    const special = specialPieceOf(part);
    if (!special) {
      current.push(part);
      continue;
    }
    flush();
    pieces.push({
      speaker: special.speaker,
      parts: [...special.parts] as PlatypusUIMessage["parts"],
    });
  }
  flush();

  if (pieces.length === 0) {
    return [{ speaker, parts: [] }];
  }
  return pieces;
};
