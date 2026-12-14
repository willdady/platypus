import { createMCPClient, type MCPClientConfig } from "@ai-sdk/mcp";
import { checkEgress } from "../utils/egress-guard.ts";
import { env } from "../env.ts";
import { logger } from "../logger.ts";
import {
  CLIENT_CREDENTIALS_CAPABILITIES,
  clientCredentialsFetch,
  clientCredentialsToken,
  McpClientCredentialsError,
} from "./mcp-client-credentials.ts";
import {
  buildMcpTransportConfig,
  type McpRecord,
} from "./mcp-oauth-provider.ts";

export const MCP_URL_BLOCKED_MESSAGE =
  "This MCP URL is not permitted by this deployment's network policy.";

export const MCP_UNREACHABLE_MESSAGE =
  "Could not connect to the MCP server. Check its URL, and that this deployment's network policy permits it.";

export class McpEgressBlockedError extends Error {
  constructor() {
    super("MCP URL refused by network policy");
    this.name = "McpEgressBlockedError";
  }
}

// why: refused credentials, or none it can accept, won't pass on a retry; returns the error saying so
export const mcpAuthFailure = (error: unknown): Error | null => {
  for (let e = error; e instanceof Error; e = e.cause) {
    if (e.name === "UnauthorizedError") return e;
    if (e instanceof McpClientCredentialsError) return e.transient ? null : e;
    const { statusCode } = e as { statusCode?: unknown };
    if (
      e.name === "MCPClientError" &&
      (statusCode === 401 || statusCode === 403)
    )
      return e;
  }
  return null;
};

export const isMcpAuthFailure = (error: unknown): boolean =>
  mcpAuthFailure(error) !== null;

export const mcpUrlPermitted = async (
  url: string,
  mcpId?: string,
): Promise<boolean> => {
  const verdict = await checkEgress(url, {
    allowLoopback: env().EGRESS_ALLOW_LOOPBACK_MCP,
  });
  if (!verdict.allowed) {
    logger.warn(
      { mcpId, reason: verdict.reason },
      "Refused an MCP URL by network policy",
    );
  }
  return verdict.allowed;
};

export const openMcpClient = async (
  transport: MCPClientConfig["transport"] & { url: string },
  capabilities?: MCPClientConfig["capabilities"],
) => {
  if (!(await mcpUrlPermitted(transport.url))) {
    throw new McpEgressBlockedError();
  }
  return createMCPClient({
    transport,
    capabilities,
    protocolVersionDiscovery: false,
  });
};

// why: the one way a saved MCP of any auth type is opened
export const openStoredMcpClient = async (mcp: McpRecord) => {
  if (mcp.authType !== "ClientCredentials") {
    return openMcpClient(buildMcpTransportConfig(mcp));
  }
  const token = await clientCredentialsToken(mcp);
  return openMcpClient(
    {
      ...buildMcpTransportConfig(mcp, token),
      fetch: clientCredentialsFetch(mcp.id, token),
    },
    CLIENT_CREDENTIALS_CAPABILITIES,
  );
};
