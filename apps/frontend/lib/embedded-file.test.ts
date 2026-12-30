import { afterEach, describe, expect, it, vi } from "vitest";
import { isEmbeddedText, openEmbeddedText } from "./embedded-file";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("embedded files", () => {
  it("opens an HTML upload as plain text, never as a page", () => {
    vi.useFakeTimers();
    const create = vi.fn<(blob: Blob) => string>(() => "blob:x");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const html = "<script>alert('é')</script>";
    const bytes = new TextEncoder().encode(html);

    openEmbeddedText(
      `data:text/html;base64,${btoa(String.fromCharCode(...bytes))}`,
    );

    expect(open).toHaveBeenCalledWith("blob:x", "_blank", "noopener");
    const blob = create.mock.calls[0][0];
    expect(blob.type).toBe("text/plain;charset=utf-8");
    expect(blob.size).toBe(bytes.length);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });

  it("treats only text types as openable", () => {
    expect(isEmbeddedText("data:text/markdown;base64,YQ==")).toBe(true);
    expect(isEmbeddedText("data:image/svg+xml;base64,YQ==")).toBe(false);
    expect(isEmbeddedText("https://files/spec.pdf")).toBe(false);
  });
});
