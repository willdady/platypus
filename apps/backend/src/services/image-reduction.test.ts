import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  MAX_MODEL_IMAGE_BASE64_BYTES,
  MAX_MODEL_IMAGE_LONG_EDGE,
  reduceImageForModel,
  type ReducedImageCache,
} from "./image-reduction.ts";
import {
  bigPng,
  oversizedAnimatedGif,
  oversizedJpeg,
  oversizedOrientedJpeg,
  tinyPng,
  transparentPng,
} from "./image.test-fixtures.ts";

const base64Length = (bytes: Buffer): number => Math.ceil(bytes.length / 3) * 4;

const metadataOf = (bytes: Buffer) => sharp(bytes).metadata();

const memoryCache = (): ReducedImageCache & {
  stored: { bytes: Buffer; mediaType: string }[];
} => {
  const stored: { bytes: Buffer; mediaType: string }[] = [];
  return {
    stored,
    get: () => Promise.resolve(null),
    put: (bytes, mediaType) => {
      stored.push({ bytes, mediaType });
      return Promise.resolve();
    },
  };
};

describe("reduceImageForModel", () => {
  it("leaves an image within both limits byte-for-byte unchanged", async () => {
    const bytes = await tinyPng();

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result).toEqual({ status: "unchanged" });
  });

  it("leaves bytes it cannot decode unchanged", async () => {
    const bytes = Buffer.from("not an image");

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result).toEqual({ status: "unchanged" });
  });

  it("leaves a non-image media type unchanged", async () => {
    const bytes = await tinyPng();

    const result = await reduceImageForModel(bytes, "application/pdf");

    expect(result).toEqual({ status: "unchanged" });
  });

  it("scales a JPEG whose long edge exceeds the cap", async () => {
    const bytes = await oversizedJpeg();

    const result = await reduceImageForModel(bytes, "image/jpeg");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    const meta = await metadataOf(result.bytes);
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(
      MAX_MODEL_IMAGE_LONG_EDGE,
    );
    expect(meta.width / meta.height).toBeCloseTo(3, 2);
  });

  it("applies EXIF orientation before scaling", async () => {
    const bytes = await oversizedOrientedJpeg();

    const result = await reduceImageForModel(bytes, "image/jpeg");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    const meta = await metadataOf(result.bytes);
    expect(meta.height).toBe(MAX_MODEL_IMAGE_LONG_EDGE);
    expect(meta.width / meta.height).toBeCloseTo(1 / 3, 2);
    expect(meta.orientation ?? 1).toBe(1);
  });

  it("brings a within-dimension image inside the base64 byte cap", async () => {
    const bytes = await bigPng();
    expect(base64Length(bytes)).toBeGreaterThan(MAX_MODEL_IMAGE_BASE64_BYTES);

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    expect(base64Length(result.bytes)).toBeLessThanOrEqual(
      MAX_MODEL_IMAGE_BASE64_BYTES,
    );
  });

  it("keeps an oversized transparent PNG as PNG when it fits", async () => {
    const bytes = await transparentPng();

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    expect(result.mediaType).toBe("image/png");
    const meta = await metadataOf(result.bytes);
    expect(meta.format).toBe("png");
    expect(meta.hasAlpha).toBe(true);
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(
      MAX_MODEL_IMAGE_LONG_EDGE,
    );
  });

  it("refuses an oversized animated image instead of flattening it", async () => {
    const bytes = await oversizedAnimatedGif();
    expect(base64Length(bytes)).toBeGreaterThan(MAX_MODEL_IMAGE_BASE64_BYTES);

    const result = await reduceImageForModel(bytes, "image/gif");

    expect(result).toEqual({ status: "refused", reason: "animated" });
  });

  it("reuses a cached variant instead of encoding again", async () => {
    const bytes = await oversizedJpeg();
    const cached = { bytes: await tinyPng(), mediaType: "image/png" };
    const cache: ReducedImageCache = {
      get: () => Promise.resolve(cached),
      put: () => Promise.resolve(),
    };

    const result = await reduceImageForModel(bytes, "image/jpeg", cache);

    expect(result).toEqual({
      status: "reduced",
      bytes: cached.bytes,
      mediaType: cached.mediaType,
    });
  });

  it("stores the reduced variant in the cache", async () => {
    const bytes = await oversizedJpeg();
    const cache = memoryCache();

    const result = await reduceImageForModel(bytes, "image/jpeg", cache);

    expect(cache.stored).toHaveLength(1);
    if (result.status !== "reduced") return;
    expect(cache.stored[0]).toEqual({
      bytes: result.bytes,
      mediaType: result.mediaType,
    });
  });
});
