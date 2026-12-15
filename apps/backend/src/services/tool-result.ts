import type { Tool } from "ai";
import { sliceWhole } from "@platypus/schemas";
import { logger } from "../logger.ts";
import {
  isAsyncIterable,
  isThenable,
  wrapToolExecutes,
} from "../utils/tool-execution.ts";
import {
  base64Length,
  decodeImageBytes,
  MAX_MODEL_IMAGE_BASE64_BYTES,
  reduceImageForModel,
} from "./image-reduction.ts";

export const normalizeToolResult = (value: unknown): unknown => {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    // why: a value the serialiser rejects (bigint, cycle) is passed through rather than failing the whole tool call
    return value;
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
  if (json === undefined) return value;
  return JSON.parse(json);
};

export const MAX_TOOL_RESULT_CHARS = 200_000;

export const truncatedToolResultMarker = (length: number): string =>
  `[truncated: this tool result was ${length} characters long; only the first ${MAX_TOOL_RESULT_CHARS} were kept.]`;

const imageMediaType = (value: unknown): string | undefined =>
  typeof value === "string" && value.startsWith("image") ? value : undefined;

const capLongText = (value: string): string =>
  value.length <= MAX_TOOL_RESULT_CHARS
    ? value
    : `${sliceWhole(value, MAX_TOOL_RESULT_CHARS)}\n${truncatedToolResultMarker(value.length)}`;

type KindReduction = {
  value: unknown;
  imageParts: number;
  cappedStrings: number;
};

// why: image payloads are reduced as images and long text fields are cut per field, so a large image never slices its base64 and unrelated text still obeys the cap. A pure map avoids mutating frozen input; the memo keeps shared references consistent and breaks hidden cycles.
const reduceStructuredResult = async (
  input: unknown,
): Promise<KindReduction> => {
  let imageParts = 0;
  let cappedStrings = 0;
  const memo = new WeakMap<object, unknown>();

  const mediaKeyOf = (
    record: Record<string, unknown>,
  ): "mediaType" | "mimeType" | undefined =>
    imageMediaType(record.mediaType)
      ? "mediaType"
      : imageMediaType(record.mimeType)
        ? "mimeType"
        : undefined;

  // why: an image that cannot be sent as an image (refused, undecodable and over the model image budget) is not exempt from the text cap, so its fields are capped like any other
  const sendableImageData = async (
    record: Record<string, unknown>,
    mediaType: string,
  ): Promise<{ data: unknown; mediaType?: string } | null> => {
    const bytes = decodeImageBytes(record.data);
    if (!bytes) return null;
    const reduction = await reduceImageForModel(bytes, mediaType);
    if (reduction.status === "reduced") {
      const isMcpImageEnvelope =
        record.type === "image" && typeof record.data === "string";
      return {
        data: isMcpImageEnvelope
          ? reduction.bytes.toString("base64")
          : { type: "data", data: reduction.bytes },
        mediaType: reduction.mediaType,
      };
    }
    if (base64Length(bytes.length) <= MAX_MODEL_IMAGE_BASE64_BYTES) {
      return { data: record.data };
    }
    return null;
  };

  const fillImageRecord = async (
    record: Record<string, unknown>,
    image: { data: unknown; mediaType?: string },
    out: Record<string, unknown>,
  ): Promise<void> => {
    imageParts += 1;
    for (const key of Object.keys(record)) {
      if (key === "data") {
        out[key] = image.data;
      } else if (key === "mediaType" || key === "mimeType") {
        out[key] = image.mediaType ?? record[key];
      } else {
        out[key] = await transform(record[key]);
      }
    }
  };

  const transform = async (node: unknown): Promise<unknown> => {
    if (typeof node === "string") {
      if (node.length > MAX_TOOL_RESULT_CHARS) {
        cappedStrings += 1;
        return capLongText(node);
      }
      return node;
    }
    if (node instanceof Uint8Array) return node;
    if (Array.isArray(node)) {
      const cached = memo.get(node);
      if (cached !== undefined) return cached;
      const out: unknown[] = [];
      memo.set(node, out);
      for (const item of node) out.push(await transform(item));
      return out;
    }
    if (!node || typeof node !== "object") return node;
    const cached = memo.get(node);
    if (cached !== undefined) return cached;
    const record = node as Record<string, unknown>;
    const mediaKey = mediaKeyOf(record);
    const mediaType = mediaKey ? String(record[mediaKey]) : undefined;
    const out: Record<string, unknown> = {};
    memo.set(record, out);
    if (mediaType && (record.type === "image" || record.type === "file")) {
      const image = await sendableImageData(record, mediaType);
      if (image) {
        await fillImageRecord(record, image, out);
        return out;
      }
    }
    for (const key of Object.keys(record)) {
      out[key] = await transform(record[key]);
    }
    return out;
  };

  return { value: await transform(input), imageParts, cappedStrings };
};

export const capToolResult = async (
  value: unknown,
  toolName: string,
): Promise<unknown> => {
  if (typeof value === "string") {
    if (value.length <= MAX_TOOL_RESULT_CHARS) return value;
    logger.warn(
      { toolName, length: value.length, limit: MAX_TOOL_RESULT_CHARS },
      "Tool result truncated",
    );
    return capLongText(value);
  }

  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    // why: an unserialisable result cannot be measured or cut; pass it through like normalize does
    return value;
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
  if (text === undefined || text.length <= MAX_TOOL_RESULT_CHARS) return value;

  const reduced = await reduceStructuredResult(value);
  if (reduced.imageParts > 0) {
    logger.warn(
      {
        toolName,
        imageParts: reduced.imageParts,
        cappedStrings: reduced.cappedStrings,
        length: text.length,
        limit: MAX_TOOL_RESULT_CHARS,
      },
      "Tool result reduced by kind instead of truncating",
    );
    return reduced.value;
  }

  logger.warn(
    { toolName, length: text.length, limit: MAX_TOOL_RESULT_CHARS },
    "Tool result truncated",
  );
  return capLongText(text);
};

const mapToolResults = (
  tools: Record<string, Tool>,
  transform: (result: unknown, toolName: string) => unknown,
): Record<string, Tool> =>
  wrapToolExecutes(tools, (runExecute, tool, name) => (args, options) => {
    const result = runExecute.call(tool, args, options);
    if (isThenable(result)) return result.then((r) => transform(r, name));
    if (isAsyncIterable(result)) return result;
    return transform(result, name);
  });

export const normalizeToolResults = (
  tools: Record<string, Tool>,
): Record<string, Tool> => mapToolResults(tools, normalizeToolResult);

export const capToolResults = (
  tools: Record<string, Tool>,
): Record<string, Tool> => mapToolResults(tools, capToolResult);
