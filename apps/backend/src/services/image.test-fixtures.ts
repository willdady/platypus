import sharp from "sharp";

// why: random noise does not compress away, and sharp is slow enough to build each once
const cache = new Map<string, Promise<Buffer>>();

const once = (key: string, build: () => Promise<Buffer>): Promise<Buffer> => {
  const existing = cache.get(key);
  if (existing) return existing;
  const built = build();
  cache.set(key, built);
  return built;
};

const noise = (width: number, height: number, channels: number): Buffer => {
  const pixels = Buffer.allocUnsafe(width * height * channels);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = Math.floor(Math.random() * 256);
  }
  return pixels;
};

export const tinyPng = (): Promise<Buffer> =>
  once("tiny-png", () =>
    sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 200, g: 30, b: 30, alpha: 1 },
      },
    })
      .png()
      .toBuffer(),
  );

export const oversizedJpeg = (): Promise<Buffer> =>
  once("oversized-jpeg", () =>
    sharp(noise(3000, 1000, 3), {
      raw: { width: 3000, height: 1000, channels: 3 },
    })
      .jpeg({ quality: 90 })
      .toBuffer(),
  );

export const oversizedOrientedJpeg = (): Promise<Buffer> =>
  once("oversized-oriented-jpeg", () =>
    sharp(noise(3000, 1000, 3), {
      raw: { width: 3000, height: 1000, channels: 3 },
    })
      .jpeg({ quality: 90 })
      .withMetadata({ orientation: 6 })
      .toBuffer(),
  );

export const bigPng = (): Promise<Buffer> =>
  once("big-png", () =>
    sharp(noise(1200, 1200, 3), {
      raw: { width: 1200, height: 1200, channels: 3 },
    })
      .png()
      .toBuffer(),
  );

export const transparentPng = (): Promise<Buffer> =>
  once("transparent-png", () => {
    const pixels = Buffer.alloc(2400 * 600 * 4, 128);
    return sharp(pixels, {
      raw: { width: 2400, height: 600, channels: 4 },
    })
      .png()
      .toBuffer();
  });

export const oversizedAnimatedGif = (): Promise<Buffer> =>
  once("oversized-animated-gif", async () => {
    // why: raw noise is far quicker to encode than two SVG turbulence renders and still clears the byte cap
    const frame = (): Promise<Buffer> =>
      sharp(noise(1200, 1200, 3), {
        raw: { width: 1200, height: 1200, channels: 3 },
      })
        .png({ compressionLevel: 0 })
        .toBuffer();
    const frames = await Promise.all([frame(), frame()]);
    return sharp(frames, { join: { animated: true } })
      .gif({ delay: [100, 100], loop: 0, effort: 1 })
      .toBuffer();
  });

// why: a transparent left half beside opaque noise too large to stay PNG, so it falls back to JPEG
export const halfTransparentNoisyPng = (): Promise<Buffer> =>
  once("half-transparent-noisy-png", () => {
    const width = 2400;
    const pixels = noise(width, 2400, 4);
    for (let i = 3; i < pixels.length; i += 4) {
      pixels[i] = (i >> 2) % width < width / 2 ? 0 : 255;
    }
    return sharp(pixels, {
      raw: { width, height: 2400, channels: 4 },
    })
      .png()
      .toBuffer();
  });
