import { afterEach, describe, it, expect, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";

describe("next.config", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("permanently redirects the old Chat docs address", async () => {
    vi.stubGlobal("AsyncLocalStorage", AsyncLocalStorage);
    vi.resetModules();
    const [{ unstable_getResponseFromNextConfig }, { default: config }] =
      await Promise.all([
        import("next/experimental/testing/server"),
        import("./next.config.mjs"),
      ]);

    const res = await unstable_getResponseFromNextConfig({
      url: "http://h/building-with-platypus/chat",
      nextConfig: config,
    });

    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(
      "http://h/building-with-platypus/sessions",
    );
  });
});
