import { describe, it, expect, vi } from "vitest";
import { inlinedTextCount } from "./inlined-text";

function serve(content: string) {
  const bytes = new TextEncoder().encode(content);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes.buffer })),
  );
}

describe("inlinedTextCount", () => {
  it("counts decoded characters rather than bytes", async () => {
    serve("éé"); // why: 2 characters, 4 UTF-8 bytes

    expect(await inlinedTextCount("blob:file", 50_000)).toEqual({
      total: 2,
      included: 2,
      cap: 50_000,
    });
  });

  it("reports the cut the backend makes, without splitting a surrogate pair", async () => {
    serve("ab😀");

    expect(await inlinedTextCount("blob:file", 3)).toEqual({
      total: 4,
      included: 2,
      cap: 3,
    });
  });

  it("is undefined when the file cannot be read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    );

    expect(await inlinedTextCount("blob:file", 50_000)).toBeUndefined();
  });
});
