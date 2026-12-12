import sharp, { type Metadata } from "sharp";

// why: fixed, not keyed to a Provider — Bedrock measures its 5 MB limit on the base64 length
export const MAX_MODEL_IMAGE_LONG_EDGE = 2000;
export const MAX_MODEL_IMAGE_BASE64_BYTES = 4_718_592;

// why: quality first, then dimensions, as the cheaper way to lose bytes
const JPEG_QUALITIES = [85, 75, 65, 55, 45, 35];
const DIMENSION_FACTORS = [1, 0.8, 0.64, 0.5, 0.4, 0.3];

export type ImageReductionRefusal = "animated" | "too-large";

export type ImageReduction =
  | { status: "unchanged" }
  | { status: "reduced"; bytes: Buffer; mediaType: string }
  | { status: "refused"; reason: ImageReductionRefusal };

export interface ReducedImageCache {
  get(): Promise<{ bytes: Buffer; mediaType: string } | null>;
  put(bytes: Buffer, mediaType: string): Promise<void>;
}

export const base64Length = (byteLength: number): number =>
  Math.ceil(byteLength / 3) * 4;

const fits = (bytes: Buffer): boolean =>
  base64Length(bytes.length) <= MAX_MODEL_IMAGE_BASE64_BYTES;

const orientedDimensions = (
  info: Metadata,
): { width: number; height: number } | null => {
  if (info.autoOrient.width && info.autoOrient.height) {
    return {
      width: info.autoOrient.width,
      height: info.autoOrient.height,
    };
  }
  if (!info.width || !info.height) return null;
  return { width: info.width, height: info.height };
};

const dimensionsAt = (
  source: { width: number; height: number },
  longEdge: number,
): { width: number; height: number } => {
  const sourceLongEdge = Math.max(source.width, source.height);
  const scale = longEdge / sourceLongEdge;
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
};

// why: one shared step for File parts and fsView, so both honour the image cap
export async function reduceImageForModel(
  bytes: Buffer,
  mediaType: string,
  cache?: ReducedImageCache,
): Promise<ImageReduction> {
  if (!mediaType.startsWith("image/")) {
    return { status: "unchanged" };
  }

  let info: Metadata;
  try {
    info = await sharp(bytes).metadata();
  } catch {
    // why: an image sharp cannot read is sent as-is, exactly as before
    return { status: "unchanged" };
  }

  const source = orientedDimensions(info);
  if (!source) {
    return { status: "unchanged" };
  }

  const longEdge = Math.max(source.width, source.height);
  if (longEdge <= MAX_MODEL_IMAGE_LONG_EDGE && fits(bytes)) {
    return { status: "unchanged" };
  }

  const cached = await cache?.get();
  if (cached) {
    return {
      status: "reduced",
      bytes: cached.bytes,
      mediaType: cached.mediaType,
    };
  }

  if ((info.pages ?? 1) > 1) {
    // why: flattening an animated image to one frame silently drops content
    return { status: "refused", reason: "animated" };
  }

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
      return reduced(png, "image/png", cache);
    }
  }

  for (const factor of DIMENSION_FACTORS) {
    const { width, height } = dimensionsAt(
      source,
      Math.max(1, Math.round(cappedLongEdge * factor)),
    );
    const resized = pipeline.clone().resize({
      width,
      height,
      fit: "inside",
      withoutEnlargement: true,
    });

    for (const quality of JPEG_QUALITIES) {
      const jpeg = await resized
        .clone()
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (fits(jpeg)) {
        return reduced(jpeg, "image/jpeg", cache);
      }
    }
  }

  return { status: "refused", reason: "too-large" };
}

const reduced = async (
  bytes: Buffer,
  mediaType: string,
  cache: ReducedImageCache | undefined,
): Promise<ImageReduction> => {
  if (cache) {
    try {
      await cache.put(bytes, mediaType);
    } catch {
      // why: a failed cache write costs a re-encode next turn, never the turn
    }
  }
  return { status: "reduced", bytes, mediaType };
};
