import { describe, it, expect } from "vitest";
import type { Tool } from "ai";
import sharp from "sharp";
import {
  capToolResult,
  MAX_TOOL_RESULT_CHARS,
  normalizeToolResult,
  normalizeToolResults,
} from "./tool-result.ts";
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
    expect(text.text?.slice(0, MAX_TOOL_RESULT_CHARS)).toBe(
      "a".repeat(MAX_TOOL_RESULT_CHARS),
    );
    expect(text.text).toContain("[truncated:");
    expect(text.text).not.toContain("TAIL_MARKER");
  });

  it("does not let a metadata-only image descriptor bypass the text cap", async () => {
    const value = {
      report: `${"y".repeat(MAX_TOOL_RESULT_CHARS + 50)}TAIL_MARKER`,
      icon: { type: "image", mediaType: "image/png" },
    };
    const capped = (await capToolResult(value, "tool")) as { report: string };
    expect(capped.report.slice(0, MAX_TOOL_RESULT_CHARS)).toBe(
      "y".repeat(MAX_TOOL_RESULT_CHARS),
    );
    expect(capped.report).toContain("[truncated:");
    expect(capped.report).not.toContain("TAIL_MARKER");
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
