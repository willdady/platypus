import {
  Role,
  type Artifact,
  type Message,
  type Part,
  type Task,
} from "@a2a-js/sdk";

export const a2aTextPart = (text: string): Part => ({
  content: { $case: "text", value: text },
  metadata: undefined,
  filename: "",
  mediaType: "text/plain",
});

export const taskAgentTextMessage = (
  task: Pick<Task, "id" | "contextId">,
  messageId: string,
  text: string,
): Message => ({
  messageId,
  contextId: task.contextId,
  taskId: task.id,
  role: Role.ROLE_AGENT,
  parts: [a2aTextPart(text)],
  metadata: undefined,
  extensions: [],
  referenceTaskIds: [],
});

const A2A_REPLY_TEXT_SEPARATOR = "\n\n";

export type ReplyTextPart = { type: string; text?: string };

export const a2aReplyTextSeparator = (
  hasPriorText: boolean,
  text: string,
): string => (hasPriorText && text.length > 0 ? A2A_REPLY_TEXT_SEPARATOR : "");

export const joinA2aReplyText = (parts: readonly ReplyTextPart[]): string => {
  // why: parts is stored JSON, so a corrupt row must fail loudly rather than be walked as a string
  if (!Array.isArray(parts)) {
    throw new TypeError("A reply's parts must be an array");
  }
  let text = "";
  // why: Array.isArray narrows a readonly array to any[], so re-assert the element type
  const list: readonly ReplyTextPart[] = parts;
  for (const part of list) {
    if (part.type !== "text" || typeof part.text !== "string") continue;
    const separator = a2aReplyTextSeparator(text.length > 0, part.text);
    text += separator + part.text;
  }
  return text;
};

export const replyArtifact = (artifactId: string, text: string): Artifact => ({
  artifactId,
  name: "reply",
  description: "",
  parts: [a2aTextPart(text)],
  metadata: undefined,
  extensions: [],
});
