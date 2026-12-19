import type { ModelMessage, Tool, ToolResultPart } from "ai";
import type { JSONObject, JSONValue } from "@ai-sdk/provider";
import {
  CLEARED_TOOL_RESULT_MARKER,
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  sliceWhole,
} from "@platypus/schemas";
import { logger } from "../logger.ts";
import {
  capContextText,
  fenceContextData,
  fitBoundedPrefix,
} from "./context-text.ts";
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

export const MAX_TOOL_RESULT_CHARS = DEFAULT_MAX_EXTRACTED_TEXT_CHARS;

const imageMediaType = (value: unknown): string | undefined =>
  typeof value === "string" && value.startsWith("image") ? value : undefined;

const OMITTED_TOOL_IMAGE = {
  type: "text" as const,
  text: "[Tool result image omitted: it exceeds the model image budget.]",
};

const JSON_TRUNCATION_KEY = "_truncation";

type JsonCapOptions = {
  preserve?: JSONObject;
  notice?: string;
};

const IMAGE_SENTINEL = Symbol("toolResultImage");
type ImageSentinel = { [IMAGE_SENTINEL]: unknown };
type JsonNode = JSONValue | ImageSentinel;

const isImageSentinel = (value: unknown): value is ImageSentinel =>
  typeof value === "object" && value !== null && IMAGE_SENTINEL in value;

const sentinelImage = (value: ImageSentinel): JSONValue =>
  value[IMAGE_SENTINEL] as JSONValue;

type JsonField = [string, JsonNode | undefined];

const fieldKeyChars = (key: string, array: boolean): number =>
  array ? 0 : JSON.stringify(key).length + 1;

type StringCapStyle = "fence" | "notice";

// why: the minimum JSON length needed to keep every image sentinel inside a value, including the keys and braces on its path, or null when the value has no images
const minImageChars = (value: JsonNode): number | null => {
  if (isImageSentinel(value)) return 0;
  if (value === null || typeof value !== "object") return null;
  const array = Array.isArray(value);
  const entries = array
    ? (value as JsonNode[]).map((item): [string, JsonNode] => ["", item])
    : Object.entries(value as Record<string, JsonNode>);
  let chars = 0;
  let count = 0;
  for (const [key, child] of entries) {
    const childMin = minImageChars(child);
    if (childMin === null) continue;
    chars += (count === 0 ? 0 : 1) + fieldKeyChars(key, array) + childMin;
    count += 1;
  }
  if (count === 0) return null;
  return chars + 2;
};

const fitJsonFields = (
  fields: JsonField[],
  maxChars: number,
  array = false,
  stringStyle: StringCapStyle = "fence",
): { fields: [string, JsonNode][]; chars: number } => {
  const present = fields.flatMap(([key, value]) => {
    if (value === undefined) return [];
    return [
      {
        key,
        value,
        keyChars: fieldKeyChars(key, array),
        imageChars: minImageChars(value),
      },
    ];
  });
  const mandatory = present.filter((field) => field.imageChars !== null);
  // why: every image path is reserved before fitting siblings, so no non-image field can crowd an image out; one separator per mandatory field is a safe overestimate
  const reserve = mandatory.reduce(
    (sum, field) => sum + field.keyChars + 1 + (field.imageChars ?? 0),
    0,
  );
  let spare = Math.max(0, maxChars - 2 - reserve);
  const kept: [string, JsonNode][] = [];
  let chars = 2;
  let optionalStopped = false;

  for (const field of present) {
    const separator = kept.length === 0 ? 0 : 1;
    if (field.imageChars !== null) {
      const extra = Math.max(0, spare);
      const fitted = fitJsonValue(
        field.value,
        field.imageChars + extra,
        stringStyle,
      );
      const value = fitted?.value ?? field.value;
      const used = fitted?.chars ?? field.imageChars;
      spare = Math.max(0, spare - Math.max(0, used - field.imageChars));
      kept.push([field.key, value]);
      chars += separator + field.keyChars + used;
    } else if (!optionalStopped) {
      const available = spare - field.keyChars - separator;
      const fitted =
        available >= 1
          ? fitJsonValue(field.value, available, stringStyle)
          : undefined;
      if (!fitted) {
        optionalStopped = true;
        continue;
      }
      spare = Math.max(0, spare - field.keyChars - separator - fitted.chars);
      kept.push([field.key, fitted.value]);
      chars += separator + field.keyChars + fitted.chars;
    }
  }
  return { fields: kept, chars };
};

const fitJsonValue = (
  value: JsonNode,
  maxChars: number,
  stringStyle: StringCapStyle = "fence",
): { value: JsonNode; chars: number } | undefined => {
  if (isImageSentinel(value)) return { value, chars: 0 };
  if (maxChars < 1) return undefined;
  if (value !== null && typeof value === "object") {
    if (maxChars < 2) return undefined;
    const array = Array.isArray(value);
    const fitted = fitJsonFields(
      Object.entries(value),
      maxChars,
      array,
      stringStyle,
    );
    return {
      value: array
        ? fitted.fields.map(([, item]) => item)
        : Object.fromEntries(fitted.fields),
      chars: fitted.chars,
    };
  }

  const chars = JSON.stringify(value).length;
  if (chars <= maxChars) return { value, chars };
  if (typeof value !== "string") return undefined;
  const format =
    stringStyle === "notice"
      ? (prefix: string): string =>
          `${fenceContextData(prefix)}\n\n[truncated: tool result; kept ${prefix.length} of ${value.length} characters]`
      : fenceContextData;
  const kept = fitBoundedPrefix(value, maxChars, (prefix) =>
    JSON.stringify(format(prefix)),
  );
  if (kept.length === 0) return undefined;
  const rendered = format(kept);
  return { value: rendered, chars: JSON.stringify(rendered).length };
};

const capJsonResult = (
  value: JsonNode,
  maxChars: number,
  options?: JsonCapOptions,
  stringStyle: StringCapStyle = "fence",
): JsonNode => {
  if (maxChars < 2) return 0;
  const required = options?.preserve ?? {};
  // why: a cursor or other required field must survive intact or be omitted
  const preserved = JSON.stringify(required).length <= maxChars ? required : {};
  const notice = options?.notice ?? "[truncated: tool result]";
  const envelope = { ...preserved, [JSON_TRUNCATION_KEY]: notice };
  const envelopeChars = JSON.stringify(envelope).length;
  const payload =
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !isImageSentinel(value)
      ? (value as Record<string, JsonNode>)
      : ({ items: value } as Record<string, JsonNode>);
  const fields = Object.entries(payload).filter(
    ([key]) =>
      key !== JSON_TRUNCATION_KEY &&
      !Object.hasOwn(required, key) &&
      payload[key] !== undefined,
  ) as JsonField[];
  if (envelopeChars > maxChars) {
    const compact = { ...preserved, [JSON_TRUNCATION_KEY]: true };
    const fallback =
      JSON.stringify(compact).length <= maxChars ? compact : preserved;
    if (minImageChars(payload) !== null) {
      const preserve = Object.keys(preserved).length > 0;
      const preserveChars = JSON.stringify(preserved).length - 2;
      const fitted = fitJsonFields(
        fields,
        preserve ? Math.max(2, maxChars - preserveChars) : maxChars,
        false,
        stringStyle,
      );
      return preserve
        ? { ...Object.fromEntries(fitted.fields), ...preserved }
        : Object.fromEntries(fitted.fields);
    }
    return fallback;
  }

  // why: the payload shares the envelope's braces and needs one comma before it
  const fitted = fitJsonFields(
    fields,
    maxChars - envelopeChars + 1,
    false,
    stringStyle,
  );
  return { ...Object.fromEntries(fitted.fields), ...envelope };
};

type KindReduction = {
  value: unknown;
  imageParts: number;
};

// why: image payloads are reduced as images so a large image never slices its base64; the non-image remainder is measured and capped separately after images are reduced. A pure map avoids mutating frozen input; the memo keeps shared references consistent and breaks hidden cycles.
const reduceStructuredResult = async (
  input: unknown,
): Promise<KindReduction> => {
  let imageParts = 0;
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
      } else if (key === "type") {
        out[key] = record[key];
      } else {
        out[key] = await transform(record[key]);
      }
    }
  };

  const transform = async (node: unknown): Promise<unknown> => {
    if (typeof node === "string") return node;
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
    const out = Object.create(null) as Record<string, unknown>;
    memo.set(record, out);
    if (mediaType && (record.type === "image" || record.type === "file")) {
      const image = await sendableImageData(record, mediaType);
      if (image) {
        await fillImageRecord(record, image, out);
        return out;
      }
      if (decodeImageBytes(record.data)) {
        imageParts += 1;
        Object.assign(out, OMITTED_TOOL_IMAGE);
        return out;
      }
    }
    for (const key of Object.keys(record)) {
      out[key] =
        key === "type" || key === "mediaType" || key === "mimeType"
          ? record[key]
          : await transform(record[key]);
    }
    return out;
  };

  return { value: await transform(input), imageParts };
};

// why: matches the string and wrapper shapes decodeImageBytes accepts, returning the string payload length (the bytes counted only when the cap has room for them) or null when the value is not image data
const imageDataLength = (data: unknown): number | null => {
  if (typeof data === "string") return data.length;
  if (data instanceof Uint8Array || data instanceof ArrayBuffer) return 0;
  if (data && typeof data === "object") {
    const wrapper = data as { type?: unknown; data?: unknown };
    if (wrapper.type !== "data") return null;
    if (typeof wrapper.data === "string") return wrapper.data.length;
    if (
      wrapper.data instanceof Uint8Array ||
      wrapper.data instanceof ArrayBuffer
    )
      return 0;
  }
  return null;
};

const isImageNode = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.type !== "image" && record.type !== "file") return false;
  const mediaType =
    imageMediaType(record.mediaType) ?? imageMediaType(record.mimeType);
  return mediaType !== undefined && imageDataLength(record.data) !== null;
};

// why: image bytes have their own per-image limit, so the character cap measures an image's keys and metadata but not its data payload
const imageNodeCost = (record: Record<string, unknown>): number => {
  let json: string | undefined;
  try {
    json = JSON.stringify({ ...record, data: "" });
  } catch {
    return 0;
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
  return json?.length ?? 0;
};

const imageBytesLength = (record: Record<string, unknown>): number =>
  imageDataLength(record.data) ?? 0;

type Skeleton = {
  value: unknown;
  imageCount: number;
  imageChars: number;
  imageBytes: number;
};

const IMAGE_CORE_KEYS = ["type", "mediaType", "mimeType", "data"] as const;

const imageCore = (record: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    IMAGE_CORE_KEYS.filter((key) => key in record).map((key) => [
      key,
      record[key],
    ]),
  );

// why: an image is kept whole, so over budget only its core keys stay; other fields on it (a caption, annotations) would otherwise escape the cap
const toSkeleton = (value: unknown, coreImagesOnly = false): Skeleton => {
  if (isImageNode(value)) {
    const image = coreImagesOnly ? imageCore(value) : value;
    const sentinel: ImageSentinel = { [IMAGE_SENTINEL]: image };
    return {
      value: sentinel,
      imageCount: 1,
      imageChars: imageNodeCost(image),
      imageBytes: imageBytesLength(image),
    };
  }
  if (Array.isArray(value)) {
    let imageCount = 0;
    let imageChars = 0;
    let imageBytes = 0;
    const out = value.map((item) => {
      const child = toSkeleton(item, coreImagesOnly);
      imageCount += child.imageCount;
      imageChars += child.imageChars;
      imageBytes += child.imageBytes;
      return child.value;
    });
    return { value: out, imageCount, imageChars, imageBytes };
  }
  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Uint8Array) &&
    !(value instanceof ArrayBuffer)
  ) {
    let imageCount = 0;
    let imageChars = 0;
    let imageBytes = 0;
    const out: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const key of Object.keys(value)) {
      const child = toSkeleton(
        (value as Record<string, unknown>)[key],
        coreImagesOnly,
      );
      out[key] = child.value;
      imageCount += child.imageCount;
      imageChars += child.imageChars;
      imageBytes += child.imageBytes;
    }
    return { value: out, imageCount, imageChars, imageBytes };
  }
  return { value, imageCount: 0, imageChars: 0, imageBytes: 0 };
};

const restoreImages = (value: unknown): JSONValue => {
  if (isImageSentinel(value)) return sentinelImage(value);
  if (Array.isArray(value)) return value.map(restoreImages);
  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Uint8Array) &&
    !(value instanceof ArrayBuffer)
  ) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => [
        key,
        restoreImages(child),
      ]),
    );
  }
  return value as JSONValue;
};

// why: the skeleton serialises each image sentinel as "{}", so add back the image metadata and subtract the placeholder to measure every non-image character
const nonImageLength = (skeleton: Skeleton): number => {
  const json = JSON.stringify(skeleton.value);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
  if (json === undefined) return 0;
  return json.length - 2 * skeleton.imageCount + skeleton.imageChars;
};

const capKeepingImages = (
  value: unknown,
  maxChars: number,
  options?: JsonCapOptions,
): unknown => {
  let skeleton = toSkeleton(value);
  if (skeleton.imageCount === 0) {
    const serialized = JSON.stringify(skeleton.value);
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
    if (serialized === undefined || serialized.length <= maxChars) return value;
    return restoreImages(
      capJsonResult(skeleton.value as JsonNode, maxChars, options, "notice"),
    );
  }
  if (nonImageLength(skeleton) <= maxChars) return value;
  skeleton = toSkeleton(value, true);
  let budget = maxChars - skeleton.imageChars;
  // why: count small image payloads too when there is room, so the serialised result also fits the raw budget without weakening the exemption for large images
  if (budget - skeleton.imageBytes >= 2) {
    budget -= skeleton.imageBytes;
  }
  const capped = capJsonResult(
    skeleton.value as JsonNode,
    Math.max(2, budget),
    options,
    "notice",
  );
  return restoreImages(capped);
};

export type ToolResultReshaper = (context: {
  value: unknown;
  maxChars: number;
  capDefault: (value: unknown, options?: JsonCapOptions) => Promise<unknown>;
}) => Promise<unknown>;

const toolResultReshapers = new Map<string, ToolResultReshaper>();

export const registerToolResultReshaper = (
  toolName: string,
  reshaper: ToolResultReshaper,
): void => {
  toolResultReshapers.set(toolName, reshaper);
};

const capToolResultDefault = async (
  value: unknown,
  toolName: string,
  maxChars = MAX_TOOL_RESULT_CHARS,
  jsonOptions?: JsonCapOptions,
): Promise<unknown> => {
  if (typeof value === "string") {
    return capContextText(value, maxChars, "tool result");
  }
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    // why: an unserialisable result cannot be measured or cut; pass it through like normalize does
    return value;
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for a function or symbol, though typed string
  if (text === undefined || text.length <= maxChars) return value;

  // why: tools supplying JSON options return data, including any nested historical image descriptors
  if (!jsonOptions && /"(?:mediaType|mimeType)":"image/.test(text)) {
    const reduced = await reduceStructuredResult(value);
    if (reduced.imageParts > 0) {
      logger.warn(
        {
          toolName,
          imageParts: reduced.imageParts,
          length: text.length,
          limit: maxChars,
        },
        "Tool result reduced by kind instead of truncating",
      );
      return capKeepingImages(reduced.value, maxChars, jsonOptions);
    }
  }

  logger.warn(
    { toolName, length: text.length, limit: maxChars },
    "Tool result truncated",
  );
  const parsed = JSON.parse(text) as JSONValue;
  return capJsonResult(parsed, maxChars, jsonOptions);
};

export const capToolResult = async (
  value: unknown,
  toolName: string,
  maxChars = MAX_TOOL_RESULT_CHARS,
): Promise<unknown> => {
  const reshaper = toolResultReshapers.get(toolName);
  if (reshaper) {
    return reshaper({
      value,
      maxChars,
      capDefault: (next, options) =>
        capToolResultDefault(next, toolName, maxChars, options),
    });
  }
  return capToolResultDefault(value, toolName, maxChars);
};

const mapToolResults = (
  tools: Record<string, Tool>,
  transform: (result: unknown, toolName: string) => unknown,
  stream = false,
): Record<string, Tool> =>
  wrapToolExecutes(tools, (runExecute, tool, name) => (args, options) => {
    const result = runExecute.call(tool, args, options);
    if (stream && tool.toModelOutput) return result;
    const mapResult = (value: unknown): unknown => {
      if (!isAsyncIterable(value)) return transform(value, name);
      if (!stream) return value;
      return (async function* () {
        for await (const part of value) yield await transform(part, name);
      })();
    };
    return isThenable(result) ? result.then(mapResult) : mapResult(result);
  });

export const normalizeToolResults = (
  tools: Record<string, Tool>,
): Record<string, Tool> => mapToolResults(tools, normalizeToolResult);

export const capToolResults = (
  tools: Record<string, Tool>,
  maxChars = MAX_TOOL_RESULT_CHARS,
): Record<string, Tool> =>
  mapToolResults(
    tools,
    (result, name) => capToolResult(result, name, maxChars),
    true,
  );

const capModelOutput = async (
  output: ToolResultPart["output"],
  toolName: string,
  maxChars: number,
): Promise<ToolResultPart["output"]> => {
  switch (output.type) {
    case "text":
    case "error-text":
      if (output.value === CLEARED_TOOL_RESULT_MARKER) return output;
      return {
        ...output,
        value: capContextText(output.value, maxChars, "tool result"),
      };
    case "json":
    case "error-json":
      if (typeof output.value === "string") {
        return JSON.stringify(output.value).length <= maxChars
          ? output
          : { ...output, value: capJsonResult(output.value, maxChars) };
      }
      return {
        ...output,
        value: (await capToolResult(
          output.value,
          toolName,
          maxChars,
        )) as typeof output.value,
      };
    case "content": {
      const contentParts = output.value;
      type ContentPart = (typeof contentParts)[number];
      type FileContentPart = Extract<ContentPart, { type: "file" }>;
      type PreparedPart =
        | {
            kind: "text";
            text: string;
            apply: (next: string) => ContentPart;
          }
        | { kind: "omitted-image" }
        | { kind: "other"; part: ContentPart };

      const prepared: PreparedPart[] = await Promise.all(
        contentParts.map(async (part): Promise<PreparedPart> => {
          if ("text" in part) {
            return {
              kind: "text",
              text: part.text,
              apply: (text) => ({ ...part, text }),
            };
          }
          if (
            "data" in part &&
            typeof part.data === "object" &&
            "type" in part.data &&
            part.data.type === "text"
          ) {
            const textPart = part.data;
            const mediaType =
              "mediaType" in part ? part.mediaType : "text/plain";
            return {
              kind: "text",
              text: textPart.text,
              apply: (text): FileContentPart => ({
                ...(part as FileContentPart),
                mediaType,
                data: { ...textPart, text },
              }),
            };
          }
          if (
            "mediaType" in part &&
            imageMediaType(part.mediaType) &&
            "data" in part
          ) {
            const bytes = decodeImageBytes(part.data);
            if (!bytes) return { kind: "other", part };
            const image = await reduceImageForModel(bytes, part.mediaType);
            if (image.status === "reduced") {
              const reduced: FileContentPart = {
                type: "file",
                mediaType: image.mediaType,
                data: { type: "data", data: image.bytes },
                ...("providerOptions" in part && part.providerOptions
                  ? { providerOptions: part.providerOptions }
                  : {}),
              };
              return { kind: "other", part: reduced };
            }
            if (
              image.status === "refused" ||
              base64Length(bytes.length) > MAX_MODEL_IMAGE_BASE64_BYTES
            ) {
              return { kind: "omitted-image" };
            }
            return { kind: "other", part };
          }
          return { kind: "other", part };
        }),
      );

      const originalLength = prepared.reduce(
        (sum, entry) => sum + (entry.kind === "text" ? entry.text.length : 0),
        0,
      );
      const omittedImages = prepared.filter(
        (entry) => entry.kind === "omitted-image",
      ).length;
      const maxBudget = Math.max(0, maxChars);
      const perOmittedLength = OMITTED_TOOL_IMAGE.text.length;
      let omittedAllowed = Math.min(
        omittedImages,
        Math.floor(maxBudget / perOmittedLength),
      );
      const omittedChars = omittedAllowed * perOmittedLength;
      const userTextBudget = maxBudget - omittedChars;
      const maxNoticeLength =
        `[truncated: tool result content; kept ${originalLength} of ${originalLength} characters]`
          .length;
      const reserveNotice = originalLength > userTextBudget;
      let remaining = reserveNotice
        ? Math.max(0, userTextBudget - maxNoticeLength)
        : userTextBudget;
      let keptTotal = 0;

      const takeText = (text: string): string | undefined => {
        if (!reserveNotice) {
          remaining -= text.length;
          keptTotal += text.length;
          return text;
        }
        if (remaining <= 0) return undefined;
        if (text.length <= remaining) {
          remaining -= text.length;
          keptTotal += text.length;
          return text;
        }
        if (fenceContextData("").length > remaining) {
          remaining = 0;
          return undefined;
        }
        const kept = fitBoundedPrefix(text, remaining, (candidate) =>
          fenceContextData(candidate),
        );
        if (kept.length === 0) {
          remaining = 0;
          return undefined;
        }
        const fenced = fenceContextData(kept);
        remaining -= fenced.length;
        keptTotal += kept.length;
        return fenced;
      };

      const value: ContentPart[] = [];
      for (const entry of prepared) {
        if (entry.kind === "text") {
          const text = takeText(entry.text);
          if (text !== undefined) value.push(entry.apply(text));
        } else if (entry.kind === "omitted-image") {
          if (omittedAllowed > 0) {
            omittedAllowed -= 1;
            value.push(OMITTED_TOOL_IMAGE);
          }
        } else {
          value.push(entry.part);
        }
      }
      if (keptTotal < originalLength) {
        const noticeText = `[truncated: tool result content; kept ${keptTotal} of ${originalLength} characters]`;
        const notice = {
          type: "text" as const,
          text:
            noticeText.length > userTextBudget
              ? sliceWhole(noticeText, Math.max(0, userTextBudget))
              : noticeText,
        };
        if (notice.text) value.push(notice);
      }
      return { ...output, value };
    }
    case "execution-denied":
      return output.reason === undefined
        ? output
        : {
            ...output,
            reason: capContextText(
              output.reason,
              maxChars,
              "tool execution denial",
            ),
          };
  }
};

export const capModelToolResults = (
  messages: ModelMessage[],
  maxChars: number,
): Promise<ModelMessage[]> =>
  Promise.all(
    messages.map(async (message): Promise<ModelMessage> => {
      if (message.role !== "tool" && message.role !== "assistant")
        return message;
      if (typeof message.content === "string") return message;
      const capPart = async <Part extends { type: string }>(
        part: Part,
      ): Promise<Part> => {
        if (part.type !== "tool-result") return part;
        const result = part as Part & ToolResultPart;
        return {
          ...result,
          output: await capModelOutput(
            result.output,
            result.toolName,
            maxChars,
          ),
        };
      };
      const content = await Promise.all(
        (message.content as ReadonlyArray<{ type: string }>).map(capPart),
      );
      return { ...message, content } as ModelMessage;
    }),
  );
