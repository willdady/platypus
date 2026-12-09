import type { OAuthAuthorizationServerInformation } from "@ai-sdk/mcp";
import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import { mcp as mcpTable } from "../db/schema.ts";
import { guardedFetch } from "../utils/egress-guard.ts";
import type { McpRecord } from "./mcp-oauth-provider.ts";

const EXPIRY_MARGIN_MS = 60_000;

// why: its message names no secret, so the connection test may show it
export class McpClientCredentialsError extends Error {
  readonly refused: boolean;
  constructor(message: string, { refused = false } = {}) {
    super(message);
    this.name = "McpClientCredentialsError";
    this.refused = refused;
  }
}

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, "");

const fetchJson = async (
  url: string,
  init?: Parameters<typeof guardedFetch>[1],
): Promise<{ status: number; body: Record<string, unknown> | null }> => {
  const result = await guardedFetch(url, init);
  if (!result.allowed) {
    throw new McpClientCredentialsError(
      `${new URL(url).host} is not permitted by this deployment's network policy.`,
    );
  }
  try {
    const body: unknown = JSON.parse(result.text);
    return {
      status: result.response.status,
      body:
        body && typeof body === "object"
          ? (body as Record<string, unknown>)
          : null,
    };
  } catch {
    return { status: result.response.status, body: null };
  }
};

// why: RFC 8414 / RFC 9728 put the well-known segment before the path
const wellKnown = (base: URL, name: string): string => {
  const path = base.pathname.replace(/\/+$/, "");
  return `${base.origin}/.well-known/${name}${path}`;
};

const firstMetadata = async (urls: string[]) => {
  for (const url of urls) {
    const { status, body } = await fetchJson(url);
    if (status === 200 && body) return body;
  }
  return null;
};

// why: without resource metadata the MCP spec makes the MCP origin the server
export const discoverAuthorizationServer = async (
  mcpUrl: string,
): Promise<OAuthAuthorizationServerInformation> => {
  const resource = new URL(mcpUrl);
  const resourceMetadata = await firstMetadata([
    wellKnown(resource, "oauth-protected-resource"),
    `${resource.origin}/.well-known/oauth-protected-resource`,
  ]);
  const servers = resourceMetadata?.authorization_servers;
  const serverUrl = new URL(
    Array.isArray(servers) && typeof servers[0] === "string"
      ? servers[0]
      : resource.origin,
  );

  const metadata = await firstMetadata([
    wellKnown(serverUrl, "oauth-authorization-server"),
    wellKnown(serverUrl, "openid-configuration"),
    `${withoutTrailingSlash(serverUrl.href)}/.well-known/openid-configuration`,
  ]);
  // why: RFC 8414 §3.3, metadata naming another issuer must not get the secret
  if (
    typeof metadata?.issuer !== "string" ||
    withoutTrailingSlash(metadata.issuer) !==
      withoutTrailingSlash(serverUrl.href)
  ) {
    throw new McpClientCredentialsError(
      `The authorization server metadata for ${resource.host} does not match its issuer.`,
    );
  }
  if (typeof metadata.token_endpoint !== "string") {
    throw new McpClientCredentialsError(
      `No OAuth token endpoint found for ${resource.host}.`,
    );
  }
  const grants = metadata.grant_types_supported;
  if (Array.isArray(grants) && !grants.includes("client_credentials")) {
    throw new McpClientCredentialsError(
      `The authorization server for ${resource.host} does not support client credentials.`,
    );
  }
  return {
    issuer: metadata.issuer,
    authorizationServerUrl: serverUrl.href,
    tokenEndpoint: metadata.token_endpoint,
  };
};

const formEncode = (value: string) =>
  encodeURIComponent(value).replace(/%20/g, "+");

const storedCredentials = async (mcp: McpRecord) => {
  const [row] = await db
    .select({
      oauthAccessToken: mcpTable.oauthAccessToken,
      oauthTokenExpiresAt: mcpTable.oauthTokenExpiresAt,
      oauthAuthorizationServer: mcpTable.oauthAuthorizationServer,
      oauthClientId: mcpTable.oauthClientId,
      oauthClientSecret: mcpTable.oauthClientSecret,
      oauthRequestedScope: mcpTable.oauthRequestedScope,
    })
    .from(mcpTable)
    .where(eq(mcpTable.id, mcp.id))
    .limit(1);
  return { ...mcp, ...row };
};

export const forgetClientCredentialsToken = async (mcpId: string) => {
  await db
    .update(mcpTable)
    .set({ oauthAccessToken: null, oauthTokenExpiresAt: null })
    .where(eq(mcpTable.id, mcpId));
};

export interface ClientCredentials {
  mcpUrl: string;
  clientId: string | null | undefined;
  clientSecret: string | null | undefined;
  scope?: string | null;
  server?: OAuthAuthorizationServerInformation | null;
}

export const requestClientCredentialsToken = async ({
  mcpUrl,
  clientId,
  clientSecret,
  scope,
  server: known,
}: ClientCredentials) => {
  if (!clientId || !clientSecret) {
    throw new McpClientCredentialsError(
      "OAuth client credentials need a client ID and secret.",
    );
  }
  const server = known ?? (await discoverAuthorizationServer(mcpUrl));

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    resource: mcpUrl,
  });
  if (scope) body.set("scope", scope);

  const basic = Buffer.from(
    `${formEncode(clientId)}:${formEncode(clientSecret)}`,
  ).toString("base64");
  const { status, body: answer } = await fetchJson(server.tokenEndpoint, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  const token = answer?.access_token;
  if (status !== 200 || typeof token !== "string") {
    // why: only the OAuth error fields — never echo the rest of a token response
    const reason = [answer?.error, answer?.error_description]
      .filter((part) => typeof part === "string")
      .join(": ");
    throw new McpClientCredentialsError(
      `The token request was refused (HTTP ${status}${reason ? `, ${reason}` : ""}).`,
      { refused: status >= 400 && status < 500 },
    );
  }
  const expiresIn = Number(answer?.expires_in);
  return {
    token,
    expiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(Date.now() + expiresIn * 1000)
        : null,
    scope: typeof answer?.scope === "string" ? answer.scope : null,
    server,
  };
};

export const clientCredentialsToken = async (
  record: McpRecord,
): Promise<string> => {
  // why: a session's row is read once; the token another open stored is newer
  const mcp = await storedCredentials(record);
  if (
    mcp.oauthAccessToken &&
    mcp.oauthTokenExpiresAt &&
    mcp.oauthTokenExpiresAt.getTime() - Date.now() > EXPIRY_MARGIN_MS
  ) {
    return mcp.oauthAccessToken;
  }
  if (!mcp.url) throw new Error(`MCP server '${mcp.name}' has no URL`);

  const minted = await requestClientCredentialsToken({
    mcpUrl: mcp.url,
    clientId: mcp.oauthClientId,
    clientSecret: mcp.oauthClientSecret,
    scope: mcp.oauthRequestedScope,
    server: mcp.oauthAuthorizationServer,
  });
  await db
    .update(mcpTable)
    .set({
      oauthAccessToken: minted.token,
      oauthRefreshToken: null,
      oauthTokenExpiresAt: minted.expiresAt,
      oauthScope: minted.scope,
      oauthAuthorizationServer: minted.server,
      updatedAt: new Date(),
    })
    .where(eq(mcpTable.id, mcp.id));
  return minted.token;
};
