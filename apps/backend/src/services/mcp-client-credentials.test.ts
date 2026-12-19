import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { createMCPClient } from "@ai-sdk/mcp";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";
import { guardedFetch } from "../utils/egress-guard.ts";
import {
  CLIENT_CREDENTIALS_CAPABILITIES,
  clientCredentialsChanged,
  clientCredentialsFetch,
  clientCredentialsToken,
  McpClientCredentialsError,
} from "./mcp-client-credentials.ts";
import { isMcpAuthFailure, openStoredMcpClient } from "./mcp-client.ts";
import type { McpRecord } from "./mcp-oauth-provider.ts";

vi.mock("../utils/egress-guard.ts", () => ({
  guardedFetch: vi.fn(),
  checkEgress: vi.fn(() => Promise.resolve({ allowed: true })),
}));
vi.mock("@ai-sdk/mcp", () => ({ createMCPClient: vi.fn() }));

const MCP_URL = "https://mcp.example.com/v2/mcp";
const ISSUER = "https://auth.example.com/tenant";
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
      case "https://auth.example.com/.well-known/oauth-authorization-server/tenant":
        return json(200, {
          issuer: ISSUER,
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
  headers: null,
  authType: "ClientCredentials",
  oauthClientId: "client id",
  oauthClientSecret: "s3cret",
  oauthIssuer: ISSUER,
  oauthRequestedScope: null,
  oauthAccessToken: null,
  oauthTokenExpiresAt: null,
  oauthAuthorizationServer: null,
  ...extra,
});

const fetchedUrls = () => vi.mocked(guardedFetch).mock.calls.map(([u]) => u);

describe("clientCredentialsToken", () => {
  beforeEach(() => {
    resetMockDb();
    vi.mocked(guardedFetch).mockReset();
  });

  it("finds the token endpoint at the configured issuer, requests a token and stores it", async () => {
    const fake = seedDb({ mcp: [mcpRow()] });
    serve();

    expect(await clientCredentialsToken(mcpRow() as unknown as McpRecord)).toBe(
      "minted",
    );

    // why: the MCP server's own metadata never decides where the secret goes
    expect(fetchedUrls().some((url) => url.includes("mcp.example.com"))).toBe(
      false,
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
        issuer: ISSUER,
        authorizationServerUrl: ISSUER,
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
        issuer: ISSUER,
        authorizationServerUrl: ISSUER,
        tokenEndpoint: TOKEN_URL,
      },
      oauthRequestedScope: "read write",
    });
    seedDb({ mcp: [expiring] });
    serve();

    expect(await clientCredentialsToken(expiring as unknown as McpRecord)).toBe(
      "minted",
    );
    expect(fetchedUrls()).toEqual([TOKEN_URL]);
    const body = vi.mocked(guardedFetch).mock.calls[0][1]!
      .body as URLSearchParams;
    expect(body.get("scope")).toBe("read write");
  });

  it("ignores a stored endpoint that belongs to another issuer", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        issuer: "https://evil.example.com",
        authorizationServerUrl: "https://evil.example.com",
        tokenEndpoint: "https://evil.example.com/token",
      },
    });
    seedDb({ mcp: [stored] });
    serve();

    await clientCredentialsToken(stored as unknown as McpRecord);

    expect(fetchedUrls()).not.toContain("https://evil.example.com/token");
    expect(fetchedUrls()).toContain(TOKEN_URL);
  });

  it("sends nothing without an issuer", async () => {
    const stored = mcpRow({ oauthIssuer: null });
    seedDb({ mcp: [stored] });
    serve();

    const error = await clientCredentialsToken(
      stored as unknown as McpRecord,
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpClientCredentialsError);
    expect((error as Error).message).toBe(
      "OAuth client credentials need an issuer.",
    );
    expect(isMcpAuthFailure(error)).toBe(true);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it("asks for the secret, not the issuer, when only the secret is missing", async () => {
    const stored = mcpRow({ oauthClientSecret: null });
    seedDb({ mcp: [stored] });
    serve();

    const error = await clientCredentialsToken(
      stored as unknown as McpRecord,
    ).catch((e: unknown) => e);

    expect((error as Error).message).toBe(
      "Enter the client secret: a saved one is sent only for the URL, client ID and issuer it was saved with.",
    );
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it("reports a refused token request without echoing the response", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        issuer: ISSUER,
        authorizationServerUrl: ISSUER,
        tokenEndpoint: TOKEN_URL,
      },
    });
    seedDb({ mcp: [stored] });
    vi.mocked(guardedFetch).mockImplementation((url) =>
      url === TOKEN_URL
        ? json(401, { error: "invalid_client", access_token: "leak?" })
        : json(404, {}),
    );

    const error = await clientCredentialsToken(
      stored as unknown as McpRecord,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpClientCredentialsError);
    expect((error as Error).message).toBe(
      "The token request was refused (HTTP 401, invalid_client).",
    );
    expect(isMcpAuthFailure(error)).toBe(true);
  });

  it("follows no redirect: a 302 from the token endpoint is a refusal", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        issuer: ISSUER,
        authorizationServerUrl: ISSUER,
        tokenEndpoint: TOKEN_URL,
      },
    });
    seedDb({ mcp: [stored] });
    vi.mocked(guardedFetch).mockImplementation(() => json(302, {}));

    const error = await clientCredentialsToken(
      stored as unknown as McpRecord,
    ).catch((e: unknown) => e);

    expect((error as Error).message).toBe(
      "The token request was refused (HTTP 302).",
    );
    expect(isMcpAuthFailure(error)).toBe(true);
    expect(vi.mocked(guardedFetch).mock.calls).toEqual([
      [TOKEN_URL, expect.anything(), { followRedirects: false }],
    ]);
  });

  it("follows no redirect when fetching the issuer's metadata", async () => {
    seedDb({ mcp: [mcpRow()] });
    serve();

    await clientCredentialsToken(mcpRow() as unknown as McpRecord);

    for (const call of vi.mocked(guardedFetch).mock.calls) {
      expect(call[2]).toEqual({ followRedirects: false });
    }
  });

  it("treats a 5xx from the token endpoint as transient, not an auth failure", async () => {
    const stored = mcpRow({
      oauthAuthorizationServer: {
        issuer: ISSUER,
        authorizationServerUrl: ISSUER,
        tokenEndpoint: TOKEN_URL,
      },
    });
    seedDb({ mcp: [stored] });
    vi.mocked(guardedFetch).mockImplementation(() => json(503, {}));

    const error = await clientCredentialsToken(
      stored as unknown as McpRecord,
    ).catch((e: unknown) => e);
    expect((error as McpClientCredentialsError).transient).toBe(true);
    expect(isMcpAuthFailure(error)).toBe(false);
  });

  it("refuses an issuer whose metadata does not offer client credentials", async () => {
    seedDb({ mcp: [mcpRow()] });
    vi.mocked(guardedFetch).mockImplementation((url) =>
      url.includes("oauth-authorization-server/tenant")
        ? json(200, {
            issuer: ISSUER,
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
    vi.mocked(guardedFetch).mockImplementation((url) =>
      url.includes("oauth-authorization-server/tenant")
        ? json(200, {
            issuer: "https://elsewhere.example.com",
            token_endpoint: TOKEN_URL,
          })
        : json(404, {}),
    );

    await expect(
      clientCredentialsToken(mcpRow() as unknown as McpRecord),
    ).rejects.toThrow("names another issuer");
    expect(fetchedUrls()).not.toContain(TOKEN_URL);
  });

  it("stores the expiry of a token whose expires_in is a numeric string", async () => {
    const fake = seedDb({ mcp: [mcpRow()] });
    serve({ expires_in: "3600" });

    await clientCredentialsToken(mcpRow() as unknown as McpRecord);

    expect(fake.tables.mcp[0].oauthTokenExpiresAt).toBeInstanceOf(Date);
  });

  it("does not store a token on a connection edited while it was minted", async () => {
    const fake = seedDb({ mcp: [mcpRow()] });
    serve();
    const mint = vi.mocked(guardedFetch).getMockImplementation()!;
    vi.mocked(guardedFetch).mockImplementation((url, init) => {
      // why: the edit lands between reading the row and storing the token
      if (url === TOKEN_URL)
        fake.tables.mcp[0].url = "https://elsewhere.example.com/mcp";
      return mint(url, init);
    });

    expect(await clientCredentialsToken(mcpRow() as unknown as McpRecord)).toBe(
      "minted",
    );
    expect(fake.tables.mcp[0].oauthAccessToken).toBeNull();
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

const cachedRow = () =>
  mcpRow({
    oauthAccessToken: "cached",
    oauthTokenExpiresAt: new Date(Date.now() + 10 * 60_000),
  });

describe("openStoredMcpClient", () => {
  beforeEach(() => {
    resetMockDb();
    vi.mocked(guardedFetch).mockReset();
    vi.mocked(createMCPClient)
      .mockReset()
      .mockResolvedValue({} as Awaited<ReturnType<typeof createMCPClient>>);
  });

  it("sends the token through the rejection-aware fetch and declares the client-credentials extension", async () => {
    seedDb({ mcp: [cachedRow()] });

    await openStoredMcpClient(cachedRow() as unknown as McpRecord);

    expect(createMCPClient).toHaveBeenCalledWith({
      transport: {
        type: "http",
        url: MCP_URL,
        headers: { Authorization: "Bearer cached" },
        fetch: expect.any(Function) as unknown,
      },
      capabilities: CLIENT_CREDENTIALS_CAPABILITIES,
      protocolVersionDiscovery: false,
    });
  });
});

describe("clientCredentialsFetch", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    resetMockDb();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // why: the same fetch serves the open, listTools and every tool call
  it.each([401, 403])(
    "drops the token on a %i from any request",
    async (status) => {
      const fake = seedDb({ mcp: [cachedRow()] });
      fetchMock.mockResolvedValue(new Response(null, { status }));

      const response = await clientCredentialsFetch("mcp-1", "cached")(
        MCP_URL,
        { method: "POST" },
      );

      expect(response.status).toBe(status);
      expect(fake.tables.mcp[0].oauthAccessToken).toBeNull();
    },
  );

  it("keeps the token on a success", async () => {
    const fake = seedDb({ mcp: [cachedRow()] });
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await clientCredentialsFetch("mcp-1", "cached")(MCP_URL);

    expect(fake.tables.mcp[0].oauthAccessToken).toBe("cached");
  });

  it("keeps a token minted since the rejected one", async () => {
    const fake = seedDb({
      mcp: [mcpRow({ oauthAccessToken: "newer" })],
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));

    await clientCredentialsFetch("mcp-1", "cached")(MCP_URL);

    expect(fake.tables.mcp[0].oauthAccessToken).toBe("newer");
  });
});

describe("clientCredentialsChanged", () => {
  const stored = {
    oauthClientId: "id",
    oauthClientSecret: "secret",
    oauthRequestedScope: "read",
    oauthIssuer: ISSUER,
  };

  it("keeps what the form leaves out, and a blank secret", () => {
    expect(clientCredentialsChanged(stored, {})).toBe(false);
    expect(clientCredentialsChanged(stored, { oauthClientSecret: "" })).toBe(
      false,
    );
    expect(clientCredentialsChanged(stored, { oauthClientId: "id" })).toBe(
      false,
    );
  });

  it("sees an emptied scope and a new issuer, ID or secret", () => {
    expect(clientCredentialsChanged(stored, { oauthRequestedScope: "" })).toBe(
      true,
    );
    expect(
      clientCredentialsChanged(stored, {
        oauthIssuer: "https://other.example.com",
      }),
    ).toBe(true);
    expect(clientCredentialsChanged(stored, { oauthClientId: "other" })).toBe(
      true,
    );
    expect(clientCredentialsChanged(stored, { oauthClientSecret: "new" })).toBe(
      true,
    );
  });
});
