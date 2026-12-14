import type { LanguageModelMiddleware } from "ai";
import type {
  LanguageModelV4FilePart,
  LanguageModelV4Message,
  LanguageModelV4Prompt,
  LanguageModelV4TextPart,
} from "@ai-sdk/provider";
import { decodeImageBytes, reduceImageForModel } from "./image-reduction.ts";

export const MOVED_FILE_PLACEHOLDER =
  "(file attached in the following user message)";

// why: a file a provider built-in tool returns travels the same image cap as an attached file
const reduceMovedImage = async (
  file: LanguageModelV4FilePart,
): Promise<LanguageModelV4FilePart> => {
  if (
    typeof file.mediaType !== "string" ||
    !file.mediaType.startsWith("image")
  ) {
    return file;
  }
  const bytes = decodeImageBytes(file.data);
  if (!bytes) return file;
  const reduction = await reduceImageForModel(bytes, file.mediaType);
  if (reduction.status !== "reduced") return file;
  return {
    ...file,
    mediaType: reduction.mediaType,
    data: { type: "data", data: reduction.bytes },
  };
};

export const moveToolResultFiles = async (
  prompt: LanguageModelV4Prompt,
): Promise<LanguageModelV4Prompt> => {
  const hasFile = prompt.some(
    (m) =>
      m.role === "tool" &&
      m.content.some(
        (p) =>
          p.type === "tool-result" &&
          p.output.type === "content" &&
          p.output.value.some((v) => v.type === "file"),
      ),
  );
  if (!hasFile) return prompt;

  const out: LanguageModelV4Message[] = [];
  let moved: Array<LanguageModelV4TextPart | LanguageModelV4FilePart> = [];
  let callNumber = 0;

  for (let i = 0; i < prompt.length; i++) {
    const message = prompt[i];
    if (!message) continue;
    if (message.role !== "tool") {
      out.push(message);
      continue;
    }

    const content: typeof message.content = [];
    for (const part of message.content) {
      if (part.type !== "tool-result") {
        content.push(part);
        continue;
      }
      callNumber++;
      if (part.output.type !== "content") {
        content.push(part);
        continue;
      }

      const value: typeof part.output.value = [];
      for (const item of part.output.value) {
        if (item.type !== "file") {
          value.push(item);
          continue;
        }
        const file = await reduceMovedImage(item);
        moved.push(
          {
            type: "text",
            text: `File from tool result \`${part.toolName}\` (call ${callNumber}): \`${file.filename ?? "file"}\``,
          },
          file,
        );
        value.push({ type: "text", text: MOVED_FILE_PLACEHOLDER });
      }
      content.push({ ...part, output: { ...part.output, value } });
    }

    out.push({ ...message, content });
    if (prompt[i + 1]?.role !== "tool") {
      if (moved.length > 0) {
        out.push({ role: "user", content: moved });
      }
      moved = [];
      callNumber = 0;
    }
  }
  return out;
};

export const toolResultFilesMiddleware: LanguageModelMiddleware = {
  transformParams: async ({ params }) => ({
    ...params,
    prompt: await moveToolResultFiles(params.prompt),
  }),
};
