import crypto from "node:crypto";
import { buffer } from "node:stream/consumers";
import type { PlatypusUIMessage } from "../types.ts";
import type { FileExtractionContext, StorageBackend } from "./types.ts";
import { getStorage } from "./index.ts";
import { logger } from "../logger.ts";
import { ValidationError } from "../errors.ts";
import { isSteeringMessagePart } from "../services/steering-message-parts.ts";
import {
  assertValidStorageKey,
  agentSessionStorageKeyPrefix,
  reducedImageStorageKey,
  type AgentSessionKeyScope,
} from "./keys.ts";
import {
  canonicalStorageKeyFromUrl,
  decodeDataUrl,
  resolvableStorageKeyFromUrl,
  servedUrlForKey,
  storageReferenceUrl,
} from "./file-reference.ts";
import {
  base64Length,
  MAX_MODEL_IMAGE_BASE64_BYTES,
  reduceImageForModel,
  type ReducedImageCache,
} from "../services/image-reduction.ts";

const STORABLE_MEDIA_TYPE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "application/pdf": "pdf",
  "application/json": "json",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/octet-stream": "bin",
};

function extensionForMediaType(mimeType: string): string {
  const extension = STORABLE_MEDIA_TYPE_EXTENSIONS[mimeType.toLowerCase()];
  if (!extension) {
    throw new ValidationError(`Unsupported file media type: ${mimeType}`);
  }
  return extension;
}

function generateStorageKey(
  context: FileExtractionContext,
  messageId: string,
  partIndex: number,
  contentHash: string,
  extension: string,
): string {
  const hash8 = contentHash.slice(0, 8);
  const key = `${agentSessionStorageKeyPrefix(context)}${messageId}/${partIndex}-${hash8}.${extension}`;
  assertValidStorageKey(key);
  return key;
}

function hashContent(data: Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export async function extractFiles(
  messages: PlatypusUIMessage[],
  context: FileExtractionContext,
): Promise<PlatypusUIMessage[]> {
  const storage = getStorage();

  const processedMessages = await Promise.all(
    messages.map(async (message, messageIndex) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- stored jsonb is typed, not validated; an older row may lack parts
      if (!message.parts || !Array.isArray(message.parts)) {
        return message;
      }

      const processedParts = await Promise.all(
        message.parts.map(async (part, partIndex) => {
          if (
            part.type !== "file" ||
            !("url" in part) ||
            typeof part.url !== "string"
          ) {
            return part;
          }

          const parsed = decodeDataUrl(part.url);
          if (!parsed) {
            return part;
          }

          try {
            const { mediaType, bytes } = parsed;
            const buffer = Buffer.from(bytes);
            const contentHash = hashContent(buffer);
            const extension = extensionForMediaType(mediaType);
            const key = generateStorageKey(
              context,
              message.id,
              partIndex,
              contentHash,
              extension,
            );

            await storage.put(key, buffer, mediaType);

            return {
              ...part,
              url: storageReferenceUrl(key),
            };
          } catch (error) {
            logger.error(
              { error, messageIndex, partIndex, context },
              "Failed to store file, leaving data URL as-is",
            );
            return part;
          }
        }),
      );

      return {
        ...message,
        parts: processedParts,
      };
    }),
  );

  return processedMessages;
}

export function rewriteStorageUrls(
  messages: PlatypusUIMessage[],
  baseUrl: string,
): PlatypusUIMessage[] {
  const rewritePart = (unknownPart: unknown): unknown => {
    if (isSteeringMessagePart(unknownPart)) {
      return {
        ...unknownPart,
        parts: unknownPart.parts.map(rewritePart),
      };
    }
    const part = unknownPart as PlatypusUIMessage["parts"][number];
    if (
      part.type !== "file" ||
      !("url" in part) ||
      typeof part.url !== "string"
    ) {
      return part;
    }

    const key = canonicalStorageKeyFromUrl(part.url);
    if (key === undefined) {
      return part;
    }

    return {
      ...part,
      url: servedUrlForKey(key, baseUrl),
    };
  };

  return messages.map((message) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- stored jsonb is typed, not validated; an older row may lack parts
    if (!message.parts || !Array.isArray(message.parts)) {
      return message;
    }

    const processedParts = message.parts.map(rewritePart);

    return {
      ...message,
      parts: processedParts as PlatypusUIMessage["parts"],
    };
  });
}

export const MAX_INLINE_FILE_BYTES = 20 * 1024 * 1024;

const dataUrlFor = (bytes: Buffer, mediaType: string): string =>
  `data:${mediaType};base64,${bytes.toString("base64")}`;

const reducedImageCacheFor = (
  storage: StorageBackend,
  key: string,
): ReducedImageCache => ({
  get: async () => {
    try {
      const cached = await storage.get(reducedImageStorageKey(key));
      if (!cached) return null;
      if (base64Length(cached.data.length) > MAX_MODEL_IMAGE_BASE64_BYTES) {
        logger.warn(
          { key },
          "Reduced image variant over the image cap, re-encoding",
        );
        return null;
      }
      return { bytes: cached.data, mediaType: cached.contentType };
    } catch (error) {
      logger.warn({ error, key }, "Failed to read the reduced image variant");
      return null;
    }
  },
  put: ({ bytes, mediaType }) =>
    storage.put(reducedImageStorageKey(key), bytes, mediaType),
});

const mapMessageParts = async (
  parts: unknown[],
  mapPart: (part: unknown) => Promise<unknown>,
): Promise<unknown[]> => {
  const mapped = await Promise.all(
    parts.map(async (part): Promise<unknown> => {
      if (isSteeringMessagePart(part)) {
        return {
          ...part,
          parts: await mapMessageParts(part.parts, mapPart),
        };
      }
      return mapPart(part);
    }),
  );
  return mapped;
};

const reduceDataUrlPart = async <T extends { url: string }>(
  part: T,
): Promise<T> => {
  if (!part.url.startsWith("data:image/")) return part;
  const decoded = decodeDataUrl(part.url);
  if (!decoded) return part;
  const reduction = await reduceImageForModel(
    Buffer.from(decoded.bytes),
    decoded.mediaType,
  );
  return reduction.status === "reduced"
    ? { ...part, url: dataUrlFor(reduction.bytes, reduction.mediaType) }
    : part;
};

// why: a model fetching a /files/ URL has no session cookie, so the bytes are inlined instead
export async function inlineFileUrls(
  messages: PlatypusUIMessage[],
  backendOrigin: string,
  scope: AgentSessionKeyScope,
): Promise<PlatypusUIMessage[]> {
  const storage = getStorage();

  return Promise.all(
    messages.map(async (message) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- stored jsonb is typed, not validated; an older row may lack parts
      if (!message.parts || !Array.isArray(message.parts)) {
        return message;
      }

      const processedParts = await mapMessageParts(
        message.parts,
        async (unknownPart) => {
          const part = unknownPart as PlatypusUIMessage["parts"][number];
          if (
            part.type !== "file" ||
            !("url" in part) ||
            typeof part.url !== "string"
          ) {
            return part;
          }

          const url = part.url;

          // why: on the turn it is attached a file is still a data URL, not yet stored
          if (url.startsWith("data:")) return reduceDataUrlPart(part);

          const candidate = resolvableStorageKeyFromUrl(url, backendOrigin);
          if (!candidate) {
            return part;
          }

          if (!candidate.valid) {
            logger.warn(
              { key: candidate.key },
              "Rejected invalid storage key during inlining",
            );
            return part;
          }

          if (!candidate.key.startsWith(agentSessionStorageKeyPrefix(scope))) {
            logger.warn(
              { key: candidate.key },
              "Rejected storage key outside this Session during inlining",
            );
            return part;
          }

          const key = candidate.key;

          try {
            const partMediaType =
              "mediaType" in part && typeof part.mediaType === "string"
                ? part.mediaType
                : undefined;
            const isImagePart = partMediaType?.startsWith("image/") === true;
            const cache = reducedImageCacheFor(storage, key);
            if (isImagePart) {
              const cached = await cache.get();
              if (cached && cached.bytes.length <= MAX_INLINE_FILE_BYTES) {
                return {
                  ...part,
                  url: dataUrlFor(cached.bytes, cached.mediaType),
                };
              }
            }

            const result = await storage.getStream(key);
            if (!result) {
              logger.warn({ key }, "File not found in storage during inlining");
              return part;
            }

            if (result.contentLength > MAX_INLINE_FILE_BYTES) {
              result.stream.destroy();
              logger.warn(
                { key, size: result.contentLength },
                "File too large to inline, leaving as-is",
              );
              return part;
            }

            const data = await buffer(result.stream);
            const reduction = await reduceImageForModel(
              data,
              result.contentType,
              isImagePart
                ? {
                    get: () => Promise.resolve(null),
                    put: (image) => cache.put(image),
                  }
                : cache,
            );
            // why: a fresh attach is refused at the gate, so a refused image here predates it and goes as it always did
            const bytes =
              reduction.status === "reduced" ? reduction.bytes : data;
            const mediaType =
              reduction.status === "reduced"
                ? reduction.mediaType
                : result.contentType;
            return { ...part, url: dataUrlFor(bytes, mediaType) };
          } catch (error) {
            logger.error(
              { error, key },
              "Failed to inline file URL, leaving as-is",
            );
            return part;
          }
        },
      );

      return {
        ...message,
        parts: processedParts as PlatypusUIMessage["parts"],
      };
    }),
  );
}

// why: call only once the rows are gone; a failure then strands an object, never a row
export async function deleteStoredPrefix(prefix: string): Promise<void> {
  try {
    await getStorage().deletePrefix(prefix);
  } catch (error) {
    logger.error({ error, prefix }, "Failed to delete files from storage");
  }
}
