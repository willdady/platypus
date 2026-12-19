import { describe, it, expect } from "vitest";
import type { Tool } from "ai";
import sharp from "sharp";
import {
  capToolResult,
  MAX_TOOL_RESULT_CHARS,
  normalizeToolResult,
  normalizeToolResults,
} from "./tool-result.ts";
import { MAX_MODEL_IMAGE_BASE64_BYTES } from "./image-reduction.ts";
import { oversizedJpeg, bigPng } from "./image.test-fixtures.ts";

describe("normalizeToolResult", () => {
  it("round-trips a JSON-safe value", () => {
    expect(normalizeToolResult({ a: 1, b: [true, "x"] })).toEqual({
      a: 1,
      b: [true, "x"],
    });
  });

  it("passes through a value JSON.stringify cannot serialise instead of throwing", () => {
    const big = 10n;
    expect(normalizeToolResult(big)).toBe(big);

    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    expect(normalizeToolResult(cyclic)).toBe(cyclic);
  });

  it("passes through a function or symbol when stringify yields undefined", () => {
    const fn = () => 1;
    expect(normalizeToolResult(fn)).toBe(fn);
    const sym = Symbol("s");
    expect(normalizeToolResult(sym)).toBe(sym);
  });

  it("keeps the wrapped tool call resolving when its result is not serialisable", async () => {
    const tools = normalizeToolResults({
      big: {
        execute: () => Promise.resolve({ count: 10n }),
      } as unknown as Tool,
    });
    const execute = tools.big.execute as unknown as (
      args: unknown,
    ) => Promise<unknown>;
    await expect(execute({})).resolves.toEqual({ count: 10n });
  });
});

describe("capToolResult", () => {
  it("charges JSON escaping against the text budget", async () => {
    const maxChars = 512;
    const capped = await capToolResult(
      { report: '"\\'.repeat(1_000) },
      "read",
      maxChars,
    );
    const serialized = JSON.stringify(capped);
    expect(serialized).toContain("[truncated:");
    expect(serialized.length).toBeLessThanOrEqual(maxChars);
  });

  it.each([1, 2, 20, 40, 100])(
    "keeps a structured result inside a %i-character budget",
    async (maxChars) => {
      const input = [
        { ["🦆".repeat(50)]: 1_000_000_000, message: "x".repeat(200) },
        true,
      ];
      const capped = await capToolResult(input, "read", maxChars);
      const serialized = JSON.stringify(capped);
      expect(serialized.length).toBeLessThanOrEqual(maxChars);
      if (maxChars >= 20) expect(capped).toHaveProperty("_truncation");
    },
  );
  it("passes through an unserialisable value instead of throwing", async () => {
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    await expect(capToolResult(cyclic, "t")).resolves.toBe(cyclic);
  });

  it("reduces an oversized base64 image as an image instead of slicing the base64", async () => {
    const jpeg = await oversizedJpeg();
    const originalBase64 = jpeg.toString("base64");
    expect(originalBase64.length).toBeGreaterThan(MAX_TOOL_RESULT_CHARS);

    const value = {
      content: [
        {
          type: "image",
          data: originalBase64,
          mimeType: "image/jpeg",
        },
      ],
    };

    const capped = await capToolResult(value, "mcp_view");
    expect(typeof capped).toBe("object");
    expect(capped).not.toBeNull();
    const imagePart = (capped as { content: Array<Record<string, unknown>> })
      .content[0];
    expect(imagePart.type).toBe("image");
    expect(typeof imagePart.data).toBe("string");
    const reduced = Buffer.from(imagePart.data as string, "base64");
    expect(reduced.length).toBeLessThan(jpeg.length);
    // why: metadata() resolves even for a truncated image; a full decode proves the base64 is complete
    await expect(sharp(reduced).toBuffer()).resolves.toBeDefined();
    // why: the result stays a structured image, never the truncated-text marker
    expect(JSON.stringify(capped)).not.toContain("truncated:");
  });

  it("keeps mediaType and mimeType consistent when a file part is re-encoded", async () => {
    const png = await bigPng();
    const value = {
      content: [
        {
          type: "file",
          mimeType: "image/png",
          mediaType: "image/png",
          data: png,
          filename: "big.png",
        },
      ],
    };
    const capped = (await capToolResult(value, "tool")) as {
      content: Array<Record<string, unknown>>;
    };
    const part = capped.content[0];
    // why: the bytes may move PNG -> JPEG, so neither stale PNG label may survive alongside the new type
    expect(part.mediaType).toBe("image/jpeg");
    expect(part.mimeType).toBe(part.mediaType);
    const data = part.data as { type: string; data: Uint8Array };
    expect(data.type).toBe("data");
    await expect(
      sharp(Buffer.from(data.data)).toBuffer(),
    ).resolves.toBeDefined();
  });

  it("reduces the same image object referenced more than once", async () => {
    const jpeg = await oversizedJpeg();
    const image = {
      type: "image" as const,
      data: jpeg.toString("base64"),
      mimeType: "image/jpeg",
    };
    const value = { a: image, b: image };
    const capped = (await capToolResult(value, "tool")) as {
      a: { data: string };
      b: { data: string };
    };
    expect(capped.a.data.length).toBeLessThan(jpeg.toString("base64").length);
    expect(capped.b.data).toBe(capped.a.data);
  });

  it("still cuts an oversized sibling text field when the result also has an image", async () => {
    const longText = `${"a".repeat(MAX_TOOL_RESULT_CHARS + 50)}TAIL_MARKER`;
    const value = {
      content: [
        { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
        { type: "text", text: longText },
      ],
    };
    const capped = (await capToolResult(value, "tool")) as {
      content: Array<{ type: string; text?: string; data?: string }>;
    };
    const image = capped.content[0];
    const text = capped.content[1];
    expect(image.data).toBe("aGVsbG8=");
    expect(typeof text.text).toBe("string");
    expect(text.text!.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
    expect(text.text).toContain("a".repeat(MAX_TOOL_RESULT_CHARS - 256));
    expect(text.text).toContain("[truncated:");
    expect(text.text).not.toContain("TAIL_MARKER");
  });

  it("caps a result with an image and a large number array within the budget and keeps the image", async () => {
    const budget = 2_000;
    const image = {
      type: "image" as const,
      data: "aGVsbG8=",
      mimeType: "image/png",
    };
    const numbers = Array.from({ length: 20_000 }, (_, index) => index);
    const capped = (await capToolResult(
      { content: [image, ...numbers] },
      "tool",
      budget,
    )) as { content: unknown[] };
    expect(capped.content[0]).toMatchObject({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    });
    const withoutImageBytes = JSON.stringify(capped, (key, value: unknown) =>
      key === "data" ? "" : value,
    );
    expect(withoutImageBytes.length).toBeLessThanOrEqual(budget);
  });

  it("caps fields on an image record other than its data and keeps the image", async () => {
    const budget = 2_000;
    const image = {
      type: "image" as const,
      data: "aGVsbG8=",
      mimeType: "image/png",
      caption: "x".repeat(200_000),
    };
    const capped = (await capToolResult(
      { content: [image] },
      "tool",
      budget,
    )) as {
      content: unknown[];
    };
    expect(capped.content[0]).toMatchObject({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    });
    const withoutImageBytes = JSON.stringify(capped, (key, value: unknown) =>
      key === "data" ? "" : value,
    );
    expect(withoutImageBytes.length).toBeLessThanOrEqual(budget);
  });

  it("keeps an image's other fields when the result fits", async () => {
    const image = {
      type: "image" as const,
      data: "aGVsbG8=",
      mimeType: "image/png",
      caption: "a chart",
    };
    const value = { content: [image], note: "y".repeat(3_000) };
    const capped = (await capToolResult(value, "tool", 10_000)) as {
      content: unknown[];
    };
    expect(capped.content[0]).toEqual(image);
  });

  it("caps a result with an image and many small objects within the budget and keeps the image", async () => {
    const budget = 2_000;
    const image = {
      type: "image" as const,
      data: "aGVsbG8=",
      mimeType: "image/png",
    };
    const objects = Array.from({ length: 10_000 }, (_, index) => ({
      id: index,
      label: `item-${index}`,
    }));
    const capped = (await capToolResult(
      { content: [image], items: objects },
      "tool",
      budget,
    )) as { content: unknown[] };
    expect(capped.content[0]).toMatchObject({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    });
    const withoutImageBytes = JSON.stringify(capped, (key, value: unknown) =>
      key === "data" ? "" : value,
    );
    expect(withoutImageBytes.length).toBeLessThanOrEqual(budget);
  });

  it("keeps text under budget unchanged when an oversized image is reduced", async () => {
    const jpeg = await oversizedJpeg();
    const value = {
      content: [
        {
          type: "image",
          data: jpeg.toString("base64"),
          mimeType: "image/jpeg",
        },
        { type: "text", text: "short text that fits" },
      ],
    };
    const capped = (await capToolResult(value, "tool")) as {
      content: Array<{ type: string; text?: string; data?: string }>;
    };
    expect(capped.content[0]?.type).toBe("image");
    expect(capped.content[1]?.text).toBe("short text that fits");
    expect(JSON.stringify(capped)).not.toContain("_truncation");
  });

  it("does not let a metadata-only image descriptor bypass the text cap", async () => {
    const value = {
      report: `${"y".repeat(MAX_TOOL_RESULT_CHARS + 50)}TAIL_MARKER`,
      icon: { type: "image", mediaType: "image/png" },
    };
    const capped = await capToolResult(value, "tool");
    expect(JSON.stringify(capped)).toContain("[truncated:");
    expect(JSON.stringify(capped).length).toBeLessThanOrEqual(
      MAX_TOOL_RESULT_CHARS,
    );
    expect(JSON.stringify(capped)).not.toContain("TAIL_MARKER");
  });

  it("passes an undecodable image within the model image budget through whole", async () => {
    const data = "A".repeat(MAX_TOOL_RESULT_CHARS + 100_000);
    const value = {
      content: [{ type: "image", data, mimeType: "image/png" }],
    };
    const capped = (await capToolResult(value, "tool")) as {
      content: { data: string }[];
    };
    expect(capped.content[0]?.data).toBe(data);
  });

  it("caps an undecodable image over the model image budget instead of passing it whole", async () => {
    const data = "A".repeat(MAX_MODEL_IMAGE_BASE64_BYTES + 400_000);
    const value = {
      content: [{ type: "image", data, mimeType: "image/png" }],
    };
    const capped = await capToolResult(value, "tool");
    expect(capped).toEqual({
      content: [
        {
          type: "text",
          text: "[Tool result image omitted: it exceeds the model image budget.]",
        },
      ],
    });
    expect(JSON.stringify(capped).length).toBeLessThan(300);
  });

  it("still caps an unsendable image beside a reduced one", async () => {
    const jpeg = await oversizedJpeg();
    const junk = "A".repeat(MAX_MODEL_IMAGE_BASE64_BYTES + 400_000);
    const value = {
      content: [
        {
          type: "image",
          data: jpeg.toString("base64"),
          mimeType: "image/jpeg",
        },
        { type: "image", data: junk, mimeType: "image/png" },
      ],
    };
    const capped = (await capToolResult(value, "tool")) as {
      content: { type: string; data: string }[];
    };
    expect(capped.content[0]?.type).toBe("image");
    expect(capped.content[0]?.data.length).toBeLessThan(
      jpeg.toString("base64").length,
    );
    expect(capped.content[1]).toEqual({
      type: "text",
      text: "[Tool result image omitted: it exceeds the model image budget.]",
    });
  });

  it("leaves a frozen image-bearing result transformed rather than throwing", async () => {
    const jpeg = await oversizedJpeg();
    const value = Object.freeze({
      content: Object.freeze([
        Object.freeze({
          type: "image",
          data: jpeg.toString("base64"),
          mimeType: "image/jpeg",
        }),
      ]),
    });
    await expect(capToolResult(value, "tool")).resolves.toBeDefined();
  });

  it("leaves an image result within the cap as the exact same value", async () => {
    const value = {
      content: [{ type: "image", data: "aGVsbG8=", mimeType: "image/png" }],
    };
    await expect(capToolResult(value, "t")).resolves.toBe(value);
  });

  it("still cuts an oversized text-only result into a notice string", async () => {
    const text = "x".repeat(MAX_TOOL_RESULT_CHARS + 50);
    const cut = await capToolResult(text, "t");
    expect(typeof cut).toBe("string");
    expect(cut as string).toContain("[truncated:");
  });
});
