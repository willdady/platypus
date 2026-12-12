import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import type { CappedFilePart } from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";
import { classifyFilePart } from "./file-classification.ts";
import {
  extractDocumentText,
  type ExtractedText,
  type ExtractionResult,
} from "./file-extraction.ts";
import {
  decodeDataUrl,
  isUnresolvedReference,
} from "../storage/file-reference.ts";
import { sliceWhole } from "../utils/storable.ts";

type FilePart = {
  type: "file";
  mediaType?: string;
  filename?: string;
  url?: string;
};

const isFilePart = (part: unknown): part is FilePart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "file";

type FileRejectionReason =
  "unsupported" | Exclude<ExtractionResult["status"], "ok">;

export type FileRejection = { file: string; reason: FileRejectionReason };

const rejectionSentence = (
  reason: FileRejectionReason,
  files: string[],
): string => {
  const list = files.join(", ");
  const one = files.length === 1;
  switch (reason) {
    case "unsupported":
      return one
        ? `This model can't read the attached file "${list}". Remove it, or switch to a model that accepts it.`
        : `This model can't read these attached files: ${list}. Remove them, or switch to a model that accepts them.`;
    case "unextractable":
      return `No readable text could be extracted from ${list} — ${
        one
          ? "it may be a scanned or image-only document"
          : "they may be scanned or image-only documents"
      }. Remove ${one ? "it" : "them"} or attach a text-based version.`;
    case "too-large":
      return `${list} ${one ? "is" : "are"} too large to extract text from. Remove ${
        one ? "it" : "them"
      } or attach a smaller version.`;
  }
};

export class FileValidationError extends Error {
  readonly files: string[];
  readonly rejections: FileRejection[];

  constructor(rejections: FileRejection[]) {
    const byReason = new Map<FileRejectionReason, string[]>();
    for (const { file, reason } of rejections) {
      byReason.set(reason, [...(byReason.get(reason) ?? []), file]);
    }
    super(
      [...byReason]
        .map(([reason, files]) => rejectionSentence(reason, files))
        .join(" "),
    );
    this.name = "FileValidationError";
    this.files = rejections.map((r) => r.file);
    this.rejections = rejections;
  }
}

export const messagesHaveFileParts = (messages: PlatypusUIMessage[]): boolean =>
  messages.some(
    (message) => Array.isArray(message.parts) && message.parts.some(isFilePart),
  );

export const assertFilePartsSupported = async (
  messages: PlatypusUIMessage[],
  passthroughFileTypes: string[],
): Promise<void> => {
  const rejections: FileRejection[] = [];
  for (const message of messages) {
    if (!Array.isArray(message.parts)) continue;
    for (const part of message.parts) {
      if (!isFilePart(part)) continue;
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
      const label = part.filename || "attachment";
      const outcome = classifyFilePart(part, passthroughFileTypes);

      if (outcome === "reject") {
        rejections.push({ file: label, reason: "unsupported" });
        continue;
      }
      if (outcome !== "extract") continue;

      const url = typeof part.url === "string" ? part.url : "";
      const bytes = decodeDataUrl(url)?.bytes;
      if (!bytes) continue;

      const extracted = await extractDocumentText(bytes, part, {
        maxChars: DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
      });
      if (extracted.status !== "ok") {
        rejections.push({ file: label, reason: extracted.status });
      }
    }
  }
  if (rejections.length > 0) {
    throw new FileValidationError(rejections);
  }
};

const fence = (content: string): string => {
  const longestRun = Math.max(
    0,
    ...[...content.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const ticks = "`".repeat(Math.max(3, longestRun + 1));
  return `${ticks}\n${content}\n${ticks}`;
};

const truncationNotice = (
  kind: "file" | "extracted text",
  included: number,
  total: number,
): string =>
  `\n\n[${kind} truncated: first ${included} of ${total} characters]`;

const annotateInlinedText = (
  filename: string | undefined,
  content: string,
  maxChars: number,
): FileTextForModel => {
  const truncated = content.length > maxChars;
  const text = truncated ? sliceWhole(content, maxChars) : content;
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
  const label = filename || "attachment";
  const notice = truncated
    ? truncationNotice("file", text.length, content.length)
    : "";
  return {
    text: `[file: ${label}]\n\n${fence(text)}${notice}`,
    ...(truncated
      ? {
          capped: {
            label,
            includedChars: text.length,
            totalChars: content.length,
          },
        }
      : {}),
  };
};

const annotateExtractedText = (
  filename: string | undefined,
  extracted: ExtractedText,
): FileTextForModel => {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
  const label = filename || "attachment";
  const notice = extracted.truncated
    ? truncationNotice(
        "extracted text",
        extracted.text.length,
        extracted.totalChars,
      )
    : "";
  return {
    text: `[extracted text from ${label}]\n\n${fence(extracted.text)}${notice}`,
    ...(extracted.truncated
      ? {
          capped: {
            label,
            includedChars: extracted.text.length,
            totalChars: extracted.totalChars,
          },
        }
      : {}),
  };
};

const omittedFilePlaceholder = (
  filename: string | undefined,
  reason: "unavailable" | FileRejectionReason,
) => {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
  const label = filename || "attachment";
  const text = {
    unavailable: `[file unavailable: ${label}]`,
    unextractable: `[no readable text could be extracted from ${label} — it may be a scanned or image-only document]`,
    "too-large": `[document too large to extract text from: ${label}]`,
    unsupported: `[unsupported file omitted: ${label}]`,
  }[reason];
  return { type: "text" as const, text };
};

// why: the cut rides out with the text, so the turn never re-extracts to report it
export type FileTextForModel = { text: string; capped?: CappedFilePart };

export const fileTextForModel = async (
  bytes: Uint8Array,
  file: { mediaType?: string; filename?: string },
  outcome: "text" | "extract",
  options: { maxExtractedTextChars: number },
): Promise<FileTextForModel> => {
  if (outcome === "text") {
    return annotateInlinedText(
      file.filename,
      new TextDecoder().decode(bytes),
      options.maxExtractedTextChars,
    );
  }
  const extracted = await extractDocumentText(bytes, file, {
    maxChars: options.maxExtractedTextChars,
  });
  return extracted.status === "ok"
    ? annotateExtractedText(file.filename, extracted)
    : { text: omittedFilePlaceholder(file.filename, extracted.status).text };
};

export type NormalizedFileParts = {
  messages: PlatypusUIMessage[];
  // why: in send order, every File part this turn's model saw only a prefix of
  cappedFileParts: CappedFilePart[];
};

export const normalizeFileParts = async (
  messages: PlatypusUIMessage[],
  passthroughFileTypes: string[],
  options: { maxExtractedTextChars: number },
): Promise<NormalizedFileParts> => {
  const normalized = await Promise.all(
    messages.map(async (message) => {
      if (!Array.isArray(message.parts))
        return { message, cappedFileParts: [] as CappedFilePart[] };
      const parts = await Promise.all(
        message.parts.map(
          async (part): Promise<{ part: unknown; capped?: CappedFilePart }> => {
            if (!isFilePart(part)) return { part };

            const url = typeof part.url === "string" ? part.url : "";
            const bytes = decodeDataUrl(url)?.bytes;
            const unfetchable = isUnresolvedReference(url);

            const outcome = classifyFilePart(part, passthroughFileTypes, bytes);

            if (outcome === "passthrough") {
              return {
                part: unfetchable
                  ? omittedFilePlaceholder(part.filename, "unavailable")
                  : part,
              };
            }

            if (outcome === "text" || outcome === "extract") {
              if (!bytes)
                return {
                  part: omittedFilePlaceholder(part.filename, "unavailable"),
                };
              const forModel = await fileTextForModel(
                bytes,
                part,
                outcome,
                options,
              );
              return {
                part: { type: "text" as const, text: forModel.text },
                ...(forModel.capped ? { capped: forModel.capped } : {}),
              };
            }

            return {
              part: omittedFilePlaceholder(part.filename, "unsupported"),
            };
          },
        ),
      );
      return {
        message: {
          ...message,
          parts: parts.map(({ part }) => part) as NonNullable<
            PlatypusUIMessage["parts"]
          >,
        },
        cappedFileParts: parts.flatMap(({ capped }) =>
          capped ? [capped] : [],
        ),
      };
    }),
  );

  return {
    messages: normalized.map(({ message }) => message),
    cappedFileParts: normalized.flatMap(
      ({ cappedFileParts }) => cappedFileParts,
    ),
  };
};
