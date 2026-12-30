import { afterEach, describe, it, expect, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";
import rootPackage from "../../package.json";
import nextConfig from "./next.config";
import { ARTIFACT_FRAME_HOST_CSP } from "./lib/artifact-frame";

async function headerFor(name: string) {
  const rules = (await nextConfig.headers?.()) ?? [];
  const everyPage = rules.find((rule) => rule.source === "/:path*");
  return everyPage?.headers.find((header) => header.key === name)?.value;
}

describe("next.config", () => {
  it("doesn't advertise the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("refuses to be framed by another site", async () => {
    expect(await headerFor("Content-Security-Policy")).toBe(
      `frame-ancestors 'self'; ${ARTIFACT_FRAME_HOST_CSP}`,
    );
    expect(await headerFor("X-Frame-Options")).toBe("SAMEORIGIN");
  });

  it("forbids its own frames from navigating anywhere", async () => {
    expect(await headerFor("Content-Security-Policy")).toContain(
      "frame-src 'none'",
    );
  });

  it("stops MIME sniffing and keeps paths out of cross-origin referrers", async () => {
    expect(await headerFor("X-Content-Type-Options")).toBe("nosniff");
    expect(await headerFor("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("bakes the release version in at build, with no .env.local", () => {
    expect(nextConfig.env?.APP_VERSION).toBe(rootPackage.version);
  });

  describe("old Chat address redirects", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it.each([
      {
        base: "",
        path: "/o/workspace/w/chat/c1?agentId=x",
        destination: "/o/workspace/w/sessions/c1?agentId=x",
      },
      {
        base: "",
        path: "/o/workspace/w/chat",
        destination: "/o/workspace/w/sessions",
      },
      {
        base: "",
        path: "/o/workspace/w/chat?agentId=x",
        destination: "/o/workspace/w/sessions?agentId=x",
      },
      {
        base: "/platypus-app",
        path: "/platypus-app/o/workspace/w/chat/c1?agentId=x",
        destination: "/platypus-app/o/workspace/w/sessions/c1?agentId=x",
      },
      {
        base: "/platypus-app",
        path: "/platypus-app/o/workspace/w/chat",
        destination: "/platypus-app/o/workspace/w/sessions",
      },
      {
        base: "/platypus-app",
        path: "/platypus-app/o/workspace/w/chat?agentId=x",
        destination: "/platypus-app/o/workspace/w/sessions?agentId=x",
      },
    ])(
      "permanently redirects $path with base '$base'",
      async ({ base, path, destination }) => {
        vi.stubGlobal("AsyncLocalStorage", AsyncLocalStorage);
        vi.resetModules();
        vi.stubEnv("BASE_PATH", base);
        const [{ unstable_getResponseFromNextConfig }, { default: config }] =
          await Promise.all([
            import("next/experimental/testing/server"),
            import("./next.config"),
          ]);

        const res = await unstable_getResponseFromNextConfig({
          url: `http://h${path}`,
          nextConfig: config,
        });

        expect(res.status).toBe(308);
        expect(res.headers.get("location")).toBe(`http://h${destination}`);
      },
    );
  });
});
