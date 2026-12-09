import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";
import { guardedFetch } from "../utils/egress-guard.ts";
import {
  clientCredentialsToken,
  McpClientCredentialsError,
} from "./mcp-client-credentials.ts";
import type { McpRecord } from "./mcp-oauth-provider.ts";

vi.mock("../utils/egress-guard.ts", () => ({ guardedFetch: vi.fn() }));

const MCP_URL = "https://mcp.example.com/v2/mcp";
const AS_URL = "https://auth.example.com/tenant";
const TOKEN_URL = "https://auth.example.com/oauth/token";

const json = (status: number, body: unknown) =>
  Promise.resolve({
    allowed: true as const,
    response: new Response(null, { status }),
    url: "",
    text: JSON.stringify(body),
    truncated: false,
  });

const serve = (token: Record<string, unknown> = {}) =>
  vi.mocked(guardedFetch).mockImplementation((url) => {
    switch (url) {
      case "https://mcp.example.com/.well-known/oauth-protected-resource/v2/mcp":
        return json(200, { authorization_servers: [AS_URL] });
      case "https://auth.example.com/.well-known/oauth-authorization-server/tenant":
        return json(200, {
          issuer: AS_URL,
          token_endpoint: TOKEN_URL,
          grant_types_supported: ["authorization_code", "client_credentials"],
        });
      case TOKEN_URL:
        return json(200, {
          access_token: "minted",
          expires_in: 3600,
          scope: "read",
          ...token,
        });
      default:
        return json(404, {});
    }
  });

const mcpRow = (extra: Row = {}): Row => ({
  id: "mcp-1",
  name: "Rovo",
  url: MCP_URL,
  authType: "ClientCredentials",
  oauthClientId: "client id",
  oauthClientSecret: "s3cret",
  oauthRequestedScope: null,
  oauthAccessToken: null,
  oauthTokenExpiresAt: null,
  oauthAuthorizationServer: null,
  ...extra,
});

describe("clientCredentialsToken", () => {
  beforeEach(() => {
    resetMockDb();
    vi.mocked(guardedFetch).mockReset();
  });

  it("discovers the token endpoint, requests a token and stores it", async () => {
    const fake = seedDb({ mcp: [mcpRow()] });
    serve();

    expect(await clientCredentialsToken(mcpRow() as unknown as McpRecord)).toBe(
      "minted",
    );

    const tokenCall = vi
      .mocked(guardedFetch)
      .mock.calls.find(([url]) => url === TOKEN_URL)!;
    const init = tokenCall[1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from("client+id:s3cret").toString("base64")}`,
    );
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: "client_credentials",
      resource: MCP_URL,
    });
    expect(fake.tables.mcp[0]).toMatchObject({
      oauthAccessToken: "minted",
      oauthTokenExpiresAt: expect.any(Date) as unknown,
      oauthScope: "read",
      oauthAuthorizationServer: {
        issuer: AS_URL,
        authorizationServerUrl: AS_URL,
        tokenEndpoint: TOKEN_URL,
      },
    });
  });

  it("reuses a stored token until shortly before it expires", async () => {
    const valid = mcpRow({
      oauthAccessToken: "cached",
      oauthTokenExpiresAt: new Date(Date.now() + 10 * 60_000),
    });
    seedDb({ mcp: [valid] });

    expect(await clientCredentialsToken(valid as unknown as McpRecord)).toBe(
      "cached",
    );
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it("requests a new token at the stored endpoint once the old one nears expiry", async () => {
    const expiring = mcpRow({
      oauthAccessToken: "old",
      oauthTokenExpiresAt: new Date(Date.now() + 30_000),
      oauthAuthorizationServer: {
        authorizationServerUrl: AS_URL,
        tokenEndpoint: TOKEN_URL,
      },
      oauthRequestedScope: "read write",
    });
    seedDb({ mcp: [expiring] });
    serve();

    expect(await clientCredentialsToken(expiring as unknown as McpRecord)).toBe(
      "minted",
    );
    const urls = vi.mocked(guardedFetch).mock.calls.map(([url]) => url);
    expect(urls).toEqual([TOKEN_URL]);
    const body = vi.mocked(guardedFetch).mock.calls[0][1]!
      .body as URLSearchParams;
    expect(body.get("scope")).toBe("read write");
  });

  it("reports a refused token request without echoing the response", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        authorizationServerUrl: AS_URL,
        tokenEndpoint: TOKEN_URL,
      },
    });
    seedDb({ mcp: [stored] });
    vi.mocked(guardedFetch).mockImplementation((url) =>
      url === TOKEN_URL
        ? json(401, { error: "invalid_client", access_token: "leak?" })
        : json(404, {}),
    );
    const record = stored as unknown as McpRecord;

    const error = await clientCredentialsToken(record).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpClientCredentialsError);
    expect((error as Error).message).toBe(
      "The token request was refused (HTTP 401, invalid_client).",
    );
  });

  it("refuses a server whose metadata does not offer client credentials", async () => {
    seedDb({ mcp: [mcpRow()] });
    vi.mocked(guardedFetch).mockImplementation((url) =>
      url === "https://mcp.example.com/.well-known/oauth-authorization-server"
        ? json(200, {
            issuer: "https://mcp.example.com",
            token_endpoint: TOKEN_URL,
            grant_types_supported: ["authorization_code"],
          })
        : json(404, {}),
    );

    await expect(
      clientCredentialsToken(mcpRow() as unknown as McpRecord),
    ).rejects.toThrow("does not support client credentials");
  });

  it("does not send the secret to metadata that names another issuer", async () => {
    seedDb({ mcp: [mcpRow()] });
    vi.mocked(guardedFetch).mockImplementation((url) => {
      if (url.includes("oauth-protected-resource/v2/mcp")) {
        return json(200, { authorization_servers: [AS_URL] });
      }
      if (url.includes("oauth-authorization-server/tenant")) {
        return json(200, {
          issuer: "https://elsewhere.example.com",
          token_endpoint: TOKEN_URL,
        });
      }
      return json(404, {});
    });

    await expect(
      clientCredentialsToken(mcpRow() as unknown as McpRecord),
    ).rejects.toThrow("does not match its issuer");
    expect(
      vi.mocked(guardedFetch).mock.calls.map(([url]) => url),
    ).not.toContain(TOKEN_URL);
  });

  it("marks a 4xx token answer as refused credentials", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        authorizationServerUrl: AS_URL,
        tokenEndpoint: TOKEN_URL,
      },
    });
    seedDb({ mcp: [stored] });
    vi.mocked(guardedFetch).mockImplementation(() =>
      json(401, { error: "invalid_client" }),
    );
    const record = stored as unknown as McpRecord;

    const error = await clientCredentialsToken(record).catch((e: unknown) => e);
    expect((error as McpClientCredentialsError).refused).toBe(true);
  });

  it("stores the expiry of a token whose expires_in is a numeric string", async () => {
    const fake = seedDb({ mcp: [mcpRow()] });
    serve({ expires_in: "3600" });

    await clientCredentialsToken(mcpRow() as unknown as McpRecord);

    expect(fake.tables.mcp[0].oauthTokenExpiresAt).toBeInstanceOf(Date);
  });

  it("uses a token stored since the caller read its row", async () => {
    seedDb({
      mcp: [
        mcpRow({
          oauthAccessToken: "stored-meanwhile",
          oauthTokenExpiresAt: new Date(Date.now() + 10 * 60_000),
        }),
      ],
    });

    expect(await clientCredentialsToken(mcpRow() as unknown as McpRecord)).toBe(
      "stored-meanwhile",
    );
    expect(guardedFetch).not.toHaveBeenCalled();
  });
});
