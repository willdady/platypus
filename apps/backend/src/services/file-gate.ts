import {
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  sliceWhole,
} from "@platypus/schemas";
import type { CappedFilePart } from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";
import { isSteeringMessagePart } from "./steering-message-parts.ts";
import { classifyFilePart } from "./file-classification.ts";
import { fenceContextData, fitBoundedPrefix } from "./context-text.ts";
import {
  extractDocumentText,
  type ExtractedText,
  type ExtractionResult,
} from "./file-extraction.ts";
import {
  decodeDataUrl,
  isUnresolvedReference,
} from "../storage/file-reference.ts";
import {
  imageRefusalSentence,
  unsendableImageReason,
} from "./image-reduction.ts";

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
  "unsupported" | "animated" | Exclude<ExtractionResult["status"], "ok">;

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
        ? `This model can't read the attached file "${list}". Remove it, or use an Agent whose model accepts it.`
        : `This model can't read these attached files: ${list}. Remove them, or use an Agent whose model accepts them.`;
    case "animated":
      return imageRefusalSentence("animated", files);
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

      const url = typeof part.url === "string" ? part.url : "";
      const bytes =
        outcome === "extract" ||
        (outcome === "passthrough" && part.mediaType.startsWith("image/"))
          ? decodeDataUrl(url)?.bytes
          : undefined;

      if (outcome === "passthrough") {
        if (bytes) {
          const reason = await unsendableImageReason(
            Buffer.from(bytes),
            part.mediaType,
          );
          if (reason) {
            rejections.push({ file: label, reason });
          }
        }
        continue;
      }
      if (outcome !== "extract" || !bytes) continue;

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

const truncationNotice = (
  kind: "file" | "extracted text",
  { includedChars, totalChars }: CappedFilePart,
): string =>
  `\n\n[${kind} truncated: first ${includedChars} of ${totalChars} characters]`;

const boundFileAnnotation = (
  text: string,
  maxChars: number,
  render: (kept: string, truncated: boolean) => FileTextForModel,
  alreadyTruncated = false,
): FileTextForModel => {
  const minimal = render("", true);
  const label = minimal.capped?.label ?? "attachment";
  const totalChars = minimal.capped?.totalChars ?? text.length;
  if (maxChars <= 0) {
    return {
      text: "",
      capped: { label, includedChars: 0, totalChars },
    };
  }
  const full = render(text, alreadyTruncated);
  if (!alreadyTruncated && full.text.length <= maxChars) return full;
  if (minimal.text.length <= maxChars) {
    const kept = fitBoundedPrefix(
      text,
      maxChars,
      (candidate) =>
        render(candidate, alreadyTruncated || candidate.length < text.length)
          .text,
    );
    return render(kept, alreadyTruncated || kept.length < text.length);
  }
  const rawNotice = `[file truncated: first 0 of ${totalChars} characters]`;
  return {
    text: sliceWhole(rawNotice, maxChars),
    capped: { label, includedChars: 0, totalChars },
  };
};

const annotateInlinedText = (
  filename: string | undefined,
  content: string,
  maxChars: number,
): FileTextForModel => {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
  const label = filename || "attachment";
  return boundFileAnnotation(content, maxChars, (kept, truncated) => {
    const capped = truncated
      ? { label, includedChars: kept.length, totalChars: content.length }
      : undefined;
    const notice = capped ? truncationNotice("file", capped) : "";
    return {
      text: `[file: ${label}]\n\n${fenceContextData(kept, true)}${notice}`,
      ...(capped ? { capped } : {}),
    };
  });
};

const annotateExtractedText = (
  filename: string | undefined,
  extracted: ExtractedText,
  maxChars: number,
): FileTextForModel => {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty filename is labelled too
  const label = filename || "attachment";
  return boundFileAnnotation(
    extracted.text,
    maxChars,
    (kept, truncated) => {
      const capped = truncated
        ? {
            label,
            includedChars: kept.length,
            totalChars: extracted.totalChars,
          }
        : undefined;
      const notice = capped ? truncationNotice("extracted text", capped) : "";
      return {
        text: `[extracted text from ${label}]\n\n${fenceContextData(kept, true)}${notice}`,
        ...(capped ? { capped } : {}),
      };
    },
    extracted.truncated,
  );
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
    animated: `[animated image omitted: ${label}]`,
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
    ? annotateExtractedText(
        file.filename,
        extracted,
        options.maxExtractedTextChars,
      )
    : { text: omittedFilePlaceholder(file.filename, extracted.status).text };
};

export type NormalizedFileParts = {
  messages: PlatypusUIMessage[];
  // why: in send order, every File part this turn's model saw only a prefix of
  cappedFileParts: CappedFilePart[];
};

type MessagePart = NonNullable<PlatypusUIMessage["parts"]>[number];

type NormalizedPart = {
  part: MessagePart;
  cappedFileParts: CappedFilePart[];
};

const normalizePart = async (
  part: MessagePart,
  passthroughFileTypes: string[],
  options: { maxExtractedTextChars: number },
): Promise<NormalizedPart> => {
  if (isSteeringMessagePart(part)) {
    const nested = await Promise.all(
      part.parts.map((nestedPart) =>
        normalizePart(nestedPart as MessagePart, passthroughFileTypes, options),
      ),
    );
    return {
      part: {
        ...part,
        parts: nested.map(({ part: nestedPart }) => nestedPart),
      } as MessagePart,
      cappedFileParts: nested.flatMap(({ cappedFileParts }) => cappedFileParts),
    };
  }

  if (!isFilePart(part)) return { part, cappedFileParts: [] };

  const url = typeof part.url === "string" ? part.url : "";
  const bytes = decodeDataUrl(url)?.bytes;
  const unfetchable = isUnresolvedReference(url);

  const outcome = classifyFilePart(part, passthroughFileTypes, bytes);

  if (outcome === "passthrough") {
    return {
      part: unfetchable
        ? omittedFilePlaceholder(part.filename, "unavailable")
        : part,
      cappedFileParts: [],
    };
  }

  if (outcome === "text" || outcome === "extract") {
    if (!bytes)
      return {
        part: omittedFilePlaceholder(part.filename, "unavailable"),
        cappedFileParts: [],
      };
    const forModel = await fileTextForModel(bytes, part, outcome, options);
    return {
      part: { type: "text" as const, text: forModel.text },
      cappedFileParts: forModel.capped ? [forModel.capped] : [],
    };
  }

  return {
    part: omittedFilePlaceholder(part.filename, "unsupported"),
    cappedFileParts: [],
  };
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
        message.parts.map((part) =>
          normalizePart(part, passthroughFileTypes, options),
        ),
      );
      return {
        message: {
          ...message,
          parts: parts.map(({ part }) => part),
        },
        cappedFileParts: parts.flatMap(
          ({ cappedFileParts }) => cappedFileParts,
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
