import type { OAuthAuthorizationServerInformation } from "@ai-sdk/mcp";
import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import { mcp as mcpTable } from "../db/schema.ts";
import { logger } from "../logger.ts";
import { guardedFetch } from "../utils/egress-guard.ts";
import {
  isMcpAuthFailure,
  McpClientCredentialsError,
  openMcpClient,
} from "./mcp-client.ts";
import {
  buildMcpTransportConfig,
  type McpRecord,
} from "./mcp-oauth-provider.ts";

const EXPIRY_MARGIN_MS = 60_000;

// why: the SEP-1046 extension asks a client using it to declare it
export const CLIENT_CREDENTIALS_CAPABILITIES = {
  extensions: { "io.modelcontextprotocol/oauth-client-credentials": {} },
};

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, "");

const sameUrl = (a: string, b: string) =>
  withoutTrailingSlash(a) === withoutTrailingSlash(b);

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

// why: RFC 8414 puts the well-known segment before the issuer's path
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

// why: the configured issuer, never the MCP server, names where the secret goes
export const discoverAuthorizationServer = async (
  issuer: string,
): Promise<OAuthAuthorizationServerInformation> => {
  const issuerUrl = new URL(issuer);
  const metadata = await firstMetadata([
    wellKnown(issuerUrl, "oauth-authorization-server"),
    wellKnown(issuerUrl, "openid-configuration"),
    `${withoutTrailingSlash(issuerUrl.href)}/.well-known/openid-configuration`,
  ]);
  if (!metadata) {
    throw new McpClientCredentialsError(
      `No OAuth authorization server metadata found for the issuer ${issuer}.`,
    );
  }
  // why: RFC 8414 §3.3, metadata naming another issuer must not get the secret
  if (
    typeof metadata.issuer !== "string" ||
    !sameUrl(metadata.issuer, issuerUrl.href)
  ) {
    throw new McpClientCredentialsError(
      `The authorization server metadata for ${issuer} names another issuer.`,
    );
  }
  if (typeof metadata.token_endpoint !== "string") {
    throw new McpClientCredentialsError(
      `No OAuth token endpoint found for the issuer ${issuer}.`,
    );
  }
  const grants = metadata.grant_types_supported;
  if (Array.isArray(grants) && !grants.includes("client_credentials")) {
    throw new McpClientCredentialsError(
      `The issuer ${issuer} does not support client credentials.`,
    );
  }
  return {
    issuer: metadata.issuer,
    authorizationServerUrl: issuerUrl.href,
    tokenEndpoint: metadata.token_endpoint,
  };
};

const formEncode = (value: string) =>
  encodeURIComponent(value).replace(/%20/g, "+");

type ClientCredentialsFields = {
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthRequestedScope?: string;
  oauthIssuer?: string;
};

// why: as the form sends them, a field left out and a blank secret keep the saved value
export const clientCredentialsChanged = (
  stored: Pick<
    McpRecord,
    | "oauthClientId"
    | "oauthClientSecret"
    | "oauthRequestedScope"
    | "oauthIssuer"
  >,
  next: ClientCredentialsFields,
): boolean =>
  (next.oauthClientId !== undefined &&
    next.oauthClientId !== (stored.oauthClientId ?? "")) ||
  (!!next.oauthClientSecret &&
    next.oauthClientSecret !== stored.oauthClientSecret) ||
  (next.oauthRequestedScope !== undefined &&
    next.oauthRequestedScope !== (stored.oauthRequestedScope ?? "")) ||
  (next.oauthIssuer !== undefined &&
    next.oauthIssuer !== (stored.oauthIssuer ?? ""));

const storedCredentials = async (mcp: McpRecord) => {
  const [row] = await db
    .select({
      oauthAccessToken: mcpTable.oauthAccessToken,
      oauthTokenExpiresAt: mcpTable.oauthTokenExpiresAt,
      oauthAuthorizationServer: mcpTable.oauthAuthorizationServer,
      oauthClientId: mcpTable.oauthClientId,
      oauthClientSecret: mcpTable.oauthClientSecret,
      oauthRequestedScope: mcpTable.oauthRequestedScope,
      oauthIssuer: mcpTable.oauthIssuer,
    })
    .from(mcpTable)
    .where(eq(mcpTable.id, mcp.id))
    .limit(1);
  return { ...mcp, ...row };
};

const forgetClientCredentialsToken = async (mcpId: string) => {
  await db
    .update(mcpTable)
    .set({ oauthAccessToken: null, oauthTokenExpiresAt: null })
    .where(eq(mcpTable.id, mcpId));
};

export interface ClientCredentials {
  mcpUrl: string;
  issuer: string | null | undefined;
  clientId: string | null | undefined;
  clientSecret: string | null | undefined;
  scope?: string | null;
  cachedServer?: OAuthAuthorizationServerInformation | null;
}

export const requestClientCredentialsToken = async ({
  mcpUrl,
  issuer,
  clientId,
  clientSecret,
  scope,
  cachedServer,
}: ClientCredentials) => {
  if (!issuer) {
    throw new McpClientCredentialsError(
      "OAuth client credentials need an issuer.",
    );
  }
  if (!clientId) {
    throw new McpClientCredentialsError(
      "OAuth client credentials need a client ID.",
    );
  }
  if (!clientSecret) {
    // why: the usual cause is a saved secret withheld from a changed URL, client ID or issuer
    throw new McpClientCredentialsError(
      "Enter the client secret: a saved one is sent only for the URL, client ID and issuer it was saved with.",
    );
  }
  const server =
    cachedServer?.issuer && sameUrl(cachedServer.issuer, issuer)
      ? cachedServer
      : await discoverAuthorizationServer(issuer);

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    resource: mcpUrl,
  });
  if (scope) body.set("scope", scope);

  const basic = Buffer.from(
    `${formEncode(clientId)}:${formEncode(clientSecret)}`,
  ).toString("base64");
  const { status, body: tokenResponse } = await fetchJson(
    server.tokenEndpoint,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    },
  );

  const token = tokenResponse?.access_token;
  if (status !== 200 || typeof token !== "string") {
    // why: only the OAuth error fields — never echo the rest of a token response
    const reason = [tokenResponse?.error, tokenResponse?.error_description]
      .filter((part) => typeof part === "string")
      .join(": ");
    throw new McpClientCredentialsError(
      `The token request was refused (HTTP ${status}${reason ? `, ${reason}` : ""}).`,
      { transient: status >= 500 },
    );
  }
  const expiresIn = Number(tokenResponse?.expires_in);
  return {
    token,
    expiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(Date.now() + expiresIn * 1000)
        : null,
    scope:
      typeof tokenResponse?.scope === "string" ? tokenResponse.scope : null,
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
    issuer: mcp.oauthIssuer,
    clientId: mcp.oauthClientId,
    clientSecret: mcp.oauthClientSecret,
    scope: mcp.oauthRequestedScope,
    cachedServer: mcp.oauthAuthorizationServer,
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

// why: the one way a saved MCP is opened, so the token is minted, declared and dropped in one place
export const openStoredMcpClient = async (mcp: McpRecord) => {
  if (mcp.authType !== "ClientCredentials") {
    return openMcpClient(buildMcpTransportConfig(mcp));
  }
  const token = await clientCredentialsToken(mcp);
  try {
    return await openMcpClient(
      buildMcpTransportConfig(mcp, token),
      CLIENT_CREDENTIALS_CAPABILITIES,
    );
  } catch (error) {
    // why: a rejected token would otherwise be reused until it expires
    if (isMcpAuthFailure(error)) {
      await forgetClientCredentialsToken(mcp.id).catch((forgetError: unknown) =>
        logger.warn(
          { error: forgetError, mcpId: mcp.id },
          "Failed to drop an MCP's rejected client-credentials token",
        ),
      );
    }
    throw error;
  }
};
