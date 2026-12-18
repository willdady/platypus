import sharp, { type Metadata } from "sharp";

// why: fixed, not keyed to a Provider — Bedrock measures its 5 MB limit on the base64 length
export const MAX_MODEL_IMAGE_LONG_EDGE = 2000;
export const MAX_MODEL_IMAGE_BASE64_BYTES = 4_718_592;

// why: quality first, then dimensions, as the cheaper way to lose bytes
const JPEG_QUALITIES = [85, 75, 65, 55, 45, 35];
const DIMENSION_FACTORS = [1, 0.8, 0.64, 0.5, 0.4, 0.3];

export type ImageReductionRefusal = "animated" | "cannot-shrink";

export type ReducedImage = { bytes: Buffer; mediaType: string };

type Dimensions = { width: number; height: number };

export type ImageReduction =
  | { status: "unchanged" }
  | ({ status: "reduced" } & ReducedImage)
  | { status: "refused"; reason: ImageReductionRefusal };

export interface ReducedImageCache {
  get(): Promise<ReducedImage | null>;
  put(image: ReducedImage): Promise<void>;
}

export const imageRefusalSentence = (
  reason: ImageReductionRefusal,
  files: string[],
): string => {
  const list = files.join(", ");
  const one = files.length === 1;
  switch (reason) {
    case "animated":
      return `${list} ${one ? "is" : "are"} an animated image too large to send to the model. Remove ${
        one ? "it" : "them"
      } or attach a still image.`;
    case "cannot-shrink":
      return `${list} ${one ? "is" : "are"} too large to send to the model, even after downscaling. Remove ${
        one ? "it" : "them"
      } or attach a smaller version.`;
  }
};

export const base64Length = (byteLength: number): number =>
  Math.ceil(byteLength / 3) * 4;

const fits = (bytes: Buffer): boolean =>
  base64Length(bytes.length) <= MAX_MODEL_IMAGE_BASE64_BYTES;

// why: tool results carry image bytes as a base64 string, raw bytes, or the AI SDK tagged data wrapper
export const decodeImageBytes = (data: unknown): Buffer | null => {
  if (typeof data === "string") return Buffer.from(data, "base64");
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (data && typeof data === "object") {
    const wrapper = data as { type?: unknown; data?: unknown };
    if (wrapper.type === "data") {
      if (typeof wrapper.data === "string") {
        return Buffer.from(wrapper.data, "base64");
      }
      if (wrapper.data instanceof Uint8Array) {
        return Buffer.from(wrapper.data);
      }
      if (wrapper.data instanceof ArrayBuffer) {
        return Buffer.from(wrapper.data);
      }
    }
  }
  return null;
};

const orientedDimensions = (info: Metadata): Dimensions | null => {
  if (info.autoOrient.width && info.autoOrient.height) {
    return {
      width: info.autoOrient.width,
      height: info.autoOrient.height,
    };
  }
  if (!info.width || !info.height) return null;
  return { width: info.width, height: info.height };
};

const dimensionsAt = (source: Dimensions, longEdge: number): Dimensions => {
  const sourceLongEdge = Math.max(source.width, source.height);
  const scale = longEdge / sourceLongEdge;
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
};

type ImageInspection = {
  info: Metadata;
  source: Dimensions;
  longEdge: number;
  needsReduction: boolean;
};

const inspectImage = async (
  bytes: Buffer,
  mediaType: string,
): Promise<ImageInspection | null> => {
  if (!mediaType.startsWith("image/")) return null;

  let info: Metadata;
  try {
    info = await sharp(bytes).metadata();
  } catch {
    // why: an image sharp cannot read is sent as-is, exactly as before
    return null;
  }
  // why: vector, and the one image type that can be routed as text instead
  if (info.format === "svg") return null;

  const source = orientedDimensions(info);
  if (!source) return null;

  const longEdge = Math.max(source.width, source.height);
  return {
    info,
    source,
    longEdge,
    needsReduction: longEdge > MAX_MODEL_IMAGE_LONG_EDGE || !fits(bytes),
  };
};

// why: a fresh attach is checked before it persists, so a bad image cannot break every turn
export const unsendableImageReason = async (
  bytes: Buffer,
  mediaType: string,
): Promise<"animated" | null> => {
  const inspection = await inspectImage(bytes, mediaType);
  if (!inspection?.needsReduction) return null;
  return (inspection.info.pages ?? 1) > 1 ? "animated" : null;
};

// why: one shared step for File parts and fsView, so both honour the image cap
export async function reduceImageForModel(
  bytes: Buffer,
  mediaType: string,
  cache?: ReducedImageCache,
): Promise<ImageReduction> {
  const inspection = await inspectImage(bytes, mediaType);
  if (!inspection?.needsReduction) {
    return { status: "unchanged" };
  }

  const { info, source, longEdge } = inspection;

  const cached = await cache?.get();
  if (cached) {
    return { status: "reduced", ...cached };
  }

  if ((info.pages ?? 1) > 1) {
    // why: flattening an animated image to one frame silently drops content
    return { status: "refused", reason: "animated" };
  }

  let encoded: ReducedImage | null;
  try {
    encoded = await encodeUnderCap(bytes, info, source, longEdge);
  } catch {
    // why: a readable header over undecodable pixels is sent as-is, like any undecodable image
    return { status: "unchanged" };
  }
  if (!encoded) {
    return { status: "refused", reason: "cannot-shrink" };
  }
  return storeReduction(encoded.bytes, encoded.mediaType, cache);
}

const encodeUnderCap = async (
  bytes: Buffer,
  info: Metadata,
  source: Dimensions,
  longEdge: number,
): Promise<ReducedImage | null> => {
  const keepPng = info.format === "png";
  const pipeline = sharp(bytes).rotate();
  const cappedLongEdge = Math.min(longEdge, MAX_MODEL_IMAGE_LONG_EDGE);

  if (keepPng) {
    const { width, height } = dimensionsAt(source, cappedLongEdge);
    const png = await pipeline
      .clone()
      .resize({ width, height, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (fits(png)) {
      return { bytes: png, mediaType: "image/png" };
    }
  }

  for (const factor of DIMENSION_FACTORS) {
    const { width, height } = dimensionsAt(
      source,
      Math.max(1, Math.round(cappedLongEdge * factor)),
    );
    // why: JPEG has no alpha, and sharp would otherwise flatten transparency onto black
    const resized = pipeline
      .clone()
      .resize({ width, height, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" });

    for (const quality of JPEG_QUALITIES) {
      const jpeg = await resized
        .clone()
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (fits(jpeg)) {
        return { bytes: jpeg, mediaType: "image/jpeg" };
      }
    }
  }

  return null;
};

const storeReduction = async (
  bytes: Buffer,
  mediaType: string,
  cache: ReducedImageCache | undefined,
): Promise<ImageReduction> => {
  if (cache) {
    try {
      await cache.put({ bytes, mediaType });
    } catch {
      // why: a failed cache write costs a re-encode next turn, never the turn
    }
  }
  return { status: "reduced", bytes, mediaType };
};
