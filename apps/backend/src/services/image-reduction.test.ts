import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  base64Length,
  MAX_MODEL_IMAGE_BASE64_BYTES,
  MAX_MODEL_IMAGE_LONG_EDGE,
  reduceImageForModel,
  unsendableImageReason,
  type ReducedImage,
  type ReducedImageCache,
} from "./image-reduction.ts";
import {
  bigPng,
  halfTransparentNoisyPng,
  oversizedAnimatedGif,
  oversizedJpeg,
  oversizedOrientedJpeg,
  tinyPng,
  transparentPng,
} from "./image.test-fixtures.ts";

const metadataOf = (bytes: Buffer) => sharp(bytes).metadata();

const memoryCache = (): ReducedImageCache & {
  stored: ReducedImage[];
} => {
  const stored: ReducedImage[] = [];
  return {
    stored,
    get: () => Promise.resolve(null),
    put: (image) => {
      stored.push(image);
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

  it("leaves an oversized image it cannot decode past the header unchanged", async () => {
    const whole = await oversizedJpeg();
    const truncated = whole.subarray(0, Math.floor(whole.length / 2));

    const result = await reduceImageForModel(truncated, "image/jpeg");

    expect(result).toEqual({ status: "unchanged" });
  });

  it("puts transparency on white when it falls back to JPEG", async () => {
    const bytes = await halfTransparentNoisyPng();

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    expect(result.mediaType).toBe("image/jpeg");
    const { width, height } = await metadataOf(result.bytes);
    // why: stats() reads its input, not the pipeline, so the strip is cut out first
    const strip = await sharp(result.bytes)
      .extract({ left: 0, top: 0, width: Math.floor(width / 3), height })
      .toBuffer();
    const { channels } = await sharp(strip).stats();
    for (const channel of channels) {
      expect(channel.mean).toBeGreaterThan(250);
    }
  });

  it("leaves a non-image media type unchanged", async () => {
    const bytes = await tinyPng();

    const result = await reduceImageForModel(bytes, "application/pdf");

    expect(result).toEqual({ status: "unchanged" });
  });

  it("leaves an oversized SVG unchanged, because it may be routed as text", async () => {
    const bytes = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1000"></svg>',
    );

    const result = await reduceImageForModel(bytes, "image/svg+xml");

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
    expect(base64Length(bytes.length)).toBeGreaterThan(
      MAX_MODEL_IMAGE_BASE64_BYTES,
    );

    const result = await reduceImageForModel(bytes, "image/png");

    expect(result.status).toBe("reduced");
    if (result.status !== "reduced") return;
    expect(base64Length(result.bytes.length)).toBeLessThanOrEqual(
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
    expect(base64Length(bytes.length)).toBeGreaterThan(
      MAX_MODEL_IMAGE_BASE64_BYTES,
    );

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

describe("unsendableImageReason", () => {
  it("names an oversized animated image before it persists", async () => {
    const bytes = await oversizedAnimatedGif();

    expect(await unsendableImageReason(bytes, "image/gif")).toBe("animated");
  });

  it("allows an image within both limits", async () => {
    const bytes = await tinyPng();

    expect(await unsendableImageReason(bytes, "image/png")).toBeNull();
  });
});
