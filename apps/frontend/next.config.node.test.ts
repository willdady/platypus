import { describe, it, expect, vi } from "vitest";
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

  it("permanently redirects the old addresses to Sessions", async () => {
    expect(await nextConfig.redirects?.()).toEqual([
      {
        source: "/:orgId/workspace/:workspaceId/chat/:agentSessionId",
        destination: "/:orgId/workspace/:workspaceId/sessions/:agentSessionId",
        permanent: true,
      },
      {
        source: "/:orgId/workspace/:workspaceId/chat",
        destination: "/:orgId/workspace/:workspaceId/sessions",
        permanent: true,
      },
    ]);
  });

  it("lets Next apply BASE_PATH to the redirects and keep the query string", async () => {
    vi.resetModules();
    vi.stubEnv("BASE_PATH", "/platypus-app");
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "");

    const { default: based } = await import("./next.config");

    expect(based.basePath).toBe("/platypus-app");
    expect(based.env?.NEXT_PUBLIC_BASE_PATH).toBe("/platypus-app");
    // why: Next prefixes basePath and carries the query string itself
    expect(await based.redirects?.()).toEqual([
      {
        source: "/:orgId/workspace/:workspaceId/chat/:agentSessionId",
        destination: "/:orgId/workspace/:workspaceId/sessions/:agentSessionId",
        permanent: true,
      },
      {
        source: "/:orgId/workspace/:workspaceId/chat",
        destination: "/:orgId/workspace/:workspaceId/sessions",
        permanent: true,
      },
    ]);
  });
});
