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

export const replyArtifact = (artifactId: string, text: string): Artifact => ({
  artifactId,
  name: "reply",
  description: "",
  parts: [a2aTextPart(text)],
  metadata: undefined,
  extensions: [],
});
