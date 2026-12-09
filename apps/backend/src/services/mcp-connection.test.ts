import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { mockDb, resetMockDb, asDb, seedDb } from "../test-utils.ts";
import { createMCPClient, auth as mcpAuth } from "@ai-sdk/mcp";
import { mcp as mcpTable } from "../db/schema.ts";
import type { McpRecord } from "./mcp-oauth-provider.ts";
import { logger } from "../logger.ts";
import { TOOL_SET_RESOLVE_TIMEOUT_MS } from "../tools/index.ts";
import {
  authorizeMcpOAuth,
  clearOAuthTokens,
  probeMcpConnection,
} from "./mcp-connection.ts";
import {
  MCP_UNREACHABLE_MESSAGE,
  MCP_URL_BLOCKED_MESSAGE,
} from "./mcp-client.ts";
import { mockLookup } from "../test-setup.ts";
import {
  forgetClientCredentialsToken,
  requestClientCredentialsToken,
} from "./mcp-client-credentials.ts";
import { resolveMcpTransportConfig } from "./mcp-oauth-provider.ts";

const someWhere = eq(mcpTable.id, "mcp-1");

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: vi.fn().mockResolvedValue({
    tools: vi.fn().mockResolvedValue({ tool1: {} }),
    close: vi.fn().mockResolvedValue(undefined),
  }),
  auth: vi.fn(),
}));

vi.mock("./mcp-client-credentials.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mcp-client-credentials.ts")>()),
  requestClientCredentialsToken: vi.fn(() =>
    Promise.resolve({ token: "minted" }),
  ),
  forgetClientCredentialsToken: vi.fn(() => Promise.resolve()),
}));

vi.mock("./mcp-oauth-provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mcp-oauth-provider.ts")>()),
  resolveMcpTransportConfig: vi.fn((mcp: { url: string }) =>
    Promise.resolve({
      type: "http",
      url: mcp.url,
      headers: { Authorization: "Bearer stored" },
    }),
  ),
}));

const baseMcp: McpRecord = {
  id: "mcp-1",
  name: "My Server",
  slug: "my-server",
  url: "http://mcp.example.com",
  headers: null,
  authType: "None",
  bearerToken: null,
  oauthClientId: null,
  oauthClientSecret: null,
  oauthClientDynamicallyRegistered: false,
  oauthAuthorizationServer: null,
  oauthRequestedScope: null,
  lastKnownToolListing: null,
  lastKnownToolListingFetchedAt: null,
  lastFetchFailedAt: null,
  oauthAccessToken: null,
  oauthRefreshToken: null,
  oauthTokenExpiresAt: null,
  oauthScope: null,
  organizationId: null,
  workspaceId: "ws-1",
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("mcp-connection", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockDb.where.mockReturnValue(mockDb);
  });

  describe("probeMcpConnection", () => {
    it("connects and namespaces tool names under the given name", async () => {
      const result = await probeMcpConnection(
        {
          url: "http://mcp.example.com",
          authType: "None",
          name: "My Server",
        } as never,
        null,
      );
      expect(result).toEqual({
        success: true,
        toolNames: ["my_server__tool1"],
        invalidToolNames: [],
      });
    });

    it("adds a Bearer Authorization header for Bearer auth", async () => {
      await probeMcpConnection(
        {
          url: "http://mcp.example.com",
          authType: "Bearer",
          bearerToken: "secret-token",
        } as never,
        null,
      );

      const call = vi.mocked(createMCPClient).mock.calls[0]?.[0] as {
        transport: { headers?: Record<string, string> };
        protocolVersionDiscovery?: boolean;
      };
      expect(call.transport.headers).toEqual(
        expect.objectContaining({ Authorization: "Bearer secret-token" }),
      );
    });

    it("opens with the legacy initialize handshake, since server/discover throws on servers with modern serving disabled", async () => {
      await probeMcpConnection(
        { url: "http://mcp.example.com", authType: "None" } as never,
        null,
      );

      expect(vi.mocked(createMCPClient)).toHaveBeenCalledWith(
        expect.objectContaining({ protocolVersionDiscovery: false }),
      );
    });

    it("returns a 404 result when the OAuth mcpId has no resolved row", async () => {
      const result = await probeMcpConnection(
        { authType: "OAuth", mcpId: "mcp-1" } as never,
        null,
      );
      expect(result).toEqual({
        success: false,
        error: "MCP not found",
        status: 404,
      });
    });

    it("returns a 400 result when the resolved OAuth row has no access token", async () => {
      const result = await probeMcpConnection(
        { authType: "OAuth", mcpId: "mcp-1" } as never,
        { ...baseMcp, authType: "OAuth", oauthAccessToken: null },
      );
      expect(result).toEqual({
        success: false,
        error: "MCP not yet authorized. Click Authorize first.",
        status: 400,
      });
    });

    describe("client credentials", () => {
      const savedClient = {
        ...baseMcp,
        authType: "ClientCredentials" as const,
        oauthClientId: "saved-client",
        oauthClientSecret: "saved-secret",
        oauthRequestedScope: "read",
      };
      const form = (over: Record<string, unknown> = {}) =>
        ({
          url: "http://mcp.example.com",
          authType: "ClientCredentials",
          oauthClientId: "saved-client",
          oauthRequestedScope: "read",
          ...over,
        }) as never;
      const sentHeaders = () =>
        (
          vi.mocked(createMCPClient).mock.calls[0]?.[0] as {
            transport: { headers?: Record<string, string> };
          }
        ).transport.headers;

      it("tests an unsaved MCP with the credentials in the form", async () => {
        const result = await probeMcpConnection(
          form({
            oauthClientId: "form-client",
            oauthClientSecret: "form-secret",
            oauthRequestedScope: "",
            name: "My Server",
          }),
          null,
        );

        expect(result.success).toBe(true);
        expect(requestClientCredentialsToken).toHaveBeenCalledWith({
          mcpUrl: "http://mcp.example.com",
          clientId: "form-client",
          clientSecret: "form-secret",
          scope: "",
        });
        expect(sentHeaders()).toEqual(
          expect.objectContaining({ Authorization: "Bearer minted" }),
        );
      });

      it("tests an unchanged saved MCP the way it runs, with its stored token", async () => {
        await probeMcpConnection(form(), savedClient);

        expect(resolveMcpTransportConfig).toHaveBeenCalledWith(savedClient);
        expect(requestClientCredentialsToken).not.toHaveBeenCalled();
      });

      it("reuses the saved secret for edited scopes at the saved URL", async () => {
        await probeMcpConnection(
          form({ oauthRequestedScope: "read write" }),
          savedClient,
        );

        expect(requestClientCredentialsToken).toHaveBeenCalledWith(
          expect.objectContaining({
            clientId: "saved-client",
            clientSecret: "saved-secret",
            scope: "read write",
          }),
        );
      });

      it.each([
        ["a different URL", { url: "https://elsewhere.example.com/mcp" }],
        ["a different client ID", { oauthClientId: "other-client" }],
        ["an emptied client ID", { oauthClientId: "" }],
      ])("never sends the saved secret for %s", async (_label, over) => {
        await probeMcpConnection(form(over), savedClient);

        expect(requestClientCredentialsToken).toHaveBeenCalledWith(
          expect.objectContaining({ clientSecret: null }),
        );
      });

      it("drops the stored token only when the test used it", async () => {
        vi.mocked(createMCPClient).mockRejectedValueOnce(
          Object.assign(new Error("denied"), {
            name: "MCPClientError",
            statusCode: 401,
          }),
        );
        await probeMcpConnection(form(), savedClient);
        expect(forgetClientCredentialsToken).toHaveBeenCalledWith("mcp-1");

        vi.mocked(forgetClientCredentialsToken).mockClear();
        vi.mocked(createMCPClient).mockRejectedValueOnce(
          Object.assign(new Error("denied"), {
            name: "MCPClientError",
            statusCode: 401,
          }),
        );
        await probeMcpConnection(
          form({ oauthClientSecret: "new-secret" }),
          savedClient,
        );
        expect(forgetClientCredentialsToken).not.toHaveBeenCalled();
      });
    });

    it("closes the client and reports a generic error on a failed connection", async () => {
      const close = vi.fn().mockResolvedValue(undefined);
      vi.mocked(createMCPClient).mockResolvedValueOnce({
        tools: vi.fn().mockRejectedValue(new Error("boom")),
        close,
      } as never);
      const result = await probeMcpConnection(
        { url: "http://mcp.example.com", authType: "None" } as never,
        null,
      );

      expect(result).toEqual({
        success: false,
        error: MCP_UNREACHABLE_MESSAGE,
        status: 400,
      });
      expect(close).toHaveBeenCalled();
    });

    it("still reports the original error when closing the client also fails", async () => {
      const closeError = new Error("close failed");
      vi.mocked(createMCPClient).mockResolvedValueOnce({
        tools: vi.fn().mockRejectedValue("server said no"),
        close: vi.fn().mockRejectedValue(closeError),
      } as never);

      const result = await probeMcpConnection(
        { url: "http://mcp.example.com", authType: "None" } as never,
        null,
      );

      expect(result).toEqual({
        success: false,
        error: MCP_UNREACHABLE_MESSAGE,
        status: 400,
      });
      await vi.waitFor(() =>
        expect(logger.error).toHaveBeenCalledWith(
          { error: closeError },
          "Error closing MCP client",
        ),
      );
    });

    it("reports a server that never answers within the open timeout, and closes it", async () => {
      const close = vi.fn().mockResolvedValue(undefined);
      vi.mocked(createMCPClient).mockResolvedValueOnce({
        tools: vi.fn(() => new Promise(() => {})),
        close,
      } as never);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const probing = probeMcpConnection(
          { url: "http://mcp.example.com", authType: "None" } as never,
          null,
        );
        await vi.advanceTimersByTimeAsync(TOOL_SET_RESOLVE_TIMEOUT_MS);
        expect(await probing).toEqual({
          success: false,
          error: MCP_UNREACHABLE_MESSAGE,
          status: 400,
        });
        expect(close).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("reports only the status of an HTTP error from a server that answered", async () => {
      const answered = Object.assign(
        new Error(
          "MCP HTTP Transport Error: POSTing to endpoint (HTTP 405): <html>internal page</html>",
        ),
        { name: "MCPClientError", statusCode: 405 },
      );
      vi.mocked(createMCPClient).mockRejectedValueOnce(answered);

      expect(
        await probeMcpConnection(
          { url: "http://mcp.example.com", authType: "None" } as never,
          null,
        ),
      ).toEqual({
        success: false,
        error: "The MCP server responded with HTTP 405.",
        status: 400,
      });
    });

    it("shows the message of a JSON-RPC error, whose numeric code is not a Node system error code", async () => {
      vi.mocked(createMCPClient).mockRejectedValueOnce(
        Object.assign(new Error("Method not found"), {
          name: "MCPClientError",
          code: -32601,
        }),
      );

      expect(
        await probeMcpConnection(
          { url: "http://mcp.example.com", authType: "None" } as never,
          null,
        ),
      ).toEqual({ success: false, error: "Method not found", status: 400 });
    });

    it("reports a closed port and an unresolvable host identically", async () => {
      vi.mocked(createMCPClient).mockRejectedValueOnce(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
          }),
        }),
      );
      const closed = await probeMcpConnection(
        { url: "http://mcp.example.com:9", authType: "None" } as never,
        null,
      );
      mockLookup.mockRejectedValueOnce(new Error("getaddrinfo ENOTFOUND"));
      const unresolvable = await probeMcpConnection(
        { url: "http://nx.example.com", authType: "None" } as never,
        null,
      );

      expect(closed).toEqual(unresolvable);
      expect(closed).toEqual({
        success: false,
        error: MCP_UNREACHABLE_MESSAGE,
        status: 400,
      });
    });

    it.each([
      ["the metadata service", "http://169.254.169.254/mcp"],
      ["a host resolving to it", "http://internal.example/mcp"],
      ["loopback", "http://127.0.0.1:8080/mcp"],
    ])("refuses %s without connecting", async (_label, url) => {
      expect(
        await probeMcpConnection({ url, authType: "None" } as never, null),
      ).toEqual({
        success: false,
        error: MCP_UNREACHABLE_MESSAGE,
        status: 400,
      });
      expect(createMCPClient).not.toHaveBeenCalled();
    });

    it("connects to loopback when EGRESS_ALLOW_LOOPBACK_MCP is set", async () => {
      vi.stubEnv("EGRESS_ALLOW_LOOPBACK_MCP", "true");
      try {
        expect(
          await probeMcpConnection(
            { url: "http://localhost:8080/mcp", authType: "None" } as never,
            null,
          ),
        ).toMatchObject({ success: true });
        expect(createMCPClient).toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("clears a stored MCP's recorded fetch failure on success", async () => {
      const result = await probeMcpConnection(
        {
          url: "http://mcp.example.com",
          authType: "None",
          mcpId: "mcp-1",
          name: "My Server",
        } as never,
        { ...baseMcp, lastFetchFailedAt: new Date() },
      );
      expect(result).toMatchObject({ success: true });
      expect(mockDb.set).toHaveBeenCalledWith({ lastFetchFailedAt: null });
    });

    it("leaves the recorded failure when the test used unsaved connection edits", async () => {
      await probeMcpConnection(
        {
          url: "http://other.example.com",
          authType: "None",
          mcpId: "mcp-1",
          name: "My Server",
        } as never,
        { ...baseMcp, lastFetchFailedAt: new Date() },
      );
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("does not write when the stored MCP has no recorded failure", async () => {
      await probeMcpConnection(
        {
          url: "http://mcp.example.com",
          authType: "None",
          mcpId: "mcp-1",
          name: "My Server",
        } as never,
        baseMcp,
      );
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe("clearOAuthTokens", () => {
    it("nulls the oauth token columns for the given where clause", async () => {
      mockDb.returning.mockResolvedValueOnce([{ id: "mcp-1" }]);

      await clearOAuthTokens(asDb(mockDb), someWhere, {
        dropRegisteredClient: false,
      });

      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          oauthAccessToken: null,
          oauthRefreshToken: null,
          oauthTokenExpiresAt: null,
          oauthScope: null,
          oauthAuthorizationServer: null,
        }),
      );
    });

    it("drops the registered client and the tokens in one transaction, so no row keeps tokens without their client", async () => {
      mockDb.returning.mockResolvedValueOnce([{ id: "mcp-1" }]);

      await clearOAuthTokens(asDb(mockDb), someWhere, {
        dropRegisteredClient: true,
      });

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockDb.update).toHaveBeenCalledTimes(2);
    });
  });

  describe("authorizeMcpOAuth", () => {
    it("refuses a URL the egress guard blocks, before any metadata fetch", async () => {
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth", url: "http://169.254.169.254/mcp" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );
      expect(result).toEqual({
        kind: "error",
        message: MCP_URL_BLOCKED_MESSAGE,
        status: 400,
      });
      expect(mcpAuth).not.toHaveBeenCalled();
    });

    it("errors when the resolved row's auth type is not OAuth", async () => {
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "None" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );
      expect(result).toEqual({
        kind: "error",
        message: "MCP auth type is not OAuth",
        status: 400,
      });
    });

    it("errors when the resolved row has no URL configured", async () => {
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth", url: null },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );
      expect(result).toEqual({
        kind: "error",
        message: "MCP URL is not configured",
        status: 400,
      });
    });

    it("clears stored tokens first when force is set, then reports the redirect", async () => {
      vi.mocked(mcpAuth).mockImplementationOnce(
        (provider: { redirectToAuthorization: (url: URL) => void }) => {
          provider.redirectToAuthorization(
            new URL("https://provider.example.com/authorize?x=1"),
          );
          return Promise.resolve("REDIRECT");
        },
      );
      mockDb.returning.mockResolvedValueOnce([
        { ...baseMcp, authType: "OAuth" },
      ]);
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: true, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({ oauthAccessToken: null, oauthScope: null }),
      );
      expect(mockDb.where).toHaveBeenCalledWith(someWhere);
      expect(result).toEqual({
        kind: "redirect",
        authorizationUrl: "https://provider.example.com/authorize?x=1",
      });
    });

    it("reports 404 without signing in when the MCP is gone before the force clear", async () => {
      mockDb.returning.mockResolvedValueOnce([]);

      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: true, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(result).toEqual({
        kind: "error",
        message: "MCP not found",
        status: 404,
      });
      expect(mcpAuth).not.toHaveBeenCalled();
    });

    it.each([
      ["drops a dynamically registered client", true, null],
      ["keeps an Operator-entered client", false, "client-1"],
    ])(
      "on force, %s, judged by the row as stored, not as loaded",
      async (_label, dynamicallyRegistered, clientId) => {
        vi.mocked(mcpAuth).mockResolvedValueOnce("AUTHORIZED");
        const signedIn = {
          ...baseMcp,
          authType: "OAuth" as const,
          oauthAccessToken: "a",
          oauthClientId: "client-1",
          oauthClientSecret: "secret-1",
        };
        const fake = seedDb({
          mcp: [
            {
              ...signedIn,
              oauthClientDynamicallyRegistered: dynamicallyRegistered,
            },
            {
              ...signedIn,
              id: "mcp-2",
              oauthClientDynamicallyRegistered: true,
            },
          ],
        });

        await authorizeMcpOAuth(
          fake.handle as Parameters<typeof authorizeMcpOAuth>[0],
          {
            ...signedIn,
            oauthClientDynamicallyRegistered: !dynamicallyRegistered,
          },
          {
            force: true,
            clearTokensWhere: eq(mcpTable.id, "mcp-1"),
            userId: "user-1",
          },
        );

        const [mine, other] = fake.tables.mcp;
        expect(mine).toMatchObject({
          oauthAccessToken: null,
          oauthClientId: clientId,
          oauthClientDynamicallyRegistered: false,
        });
        expect(other).toMatchObject({
          oauthAccessToken: "a",
          oauthClientId: "client-1",
        });
      },
    );

    it("reports alreadyAuthorized without clearing tokens when not forced", async () => {
      vi.mocked(mcpAuth).mockResolvedValueOnce("AUTHORIZED");
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(mockDb.update).not.toHaveBeenCalled();
      expect(result).toEqual({ kind: "alreadyAuthorized" });
    });

    it("reports a 500 error when the SDK asks for a redirect but none was captured", async () => {
      vi.mocked(mcpAuth).mockResolvedValueOnce("REDIRECT");

      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(result).toEqual({
        kind: "error",
        message: "Failed to generate authorization URL",
        status: 500,
      });
    });

    it("reports a generic 500 error when the SDK throws a non-Error", async () => {
      vi.mocked(mcpAuth).mockRejectedValueOnce("nope");

      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(result).toEqual({
        kind: "error",
        message: "OAuth authorization failed",
        status: 500,
      });
    });

    it("reports a 500 error when the SDK throws", async () => {
      vi.mocked(mcpAuth).mockRejectedValueOnce(new Error("network down"));
      const result = await authorizeMcpOAuth(
        asDb(mockDb),
        { ...baseMcp, authType: "OAuth" },
        { force: false, clearTokensWhere: someWhere, userId: "user-1" },
      );

      expect(result).toEqual({
        kind: "error",
        message: "network down",
        status: 500,
      });
    });
  });
});
