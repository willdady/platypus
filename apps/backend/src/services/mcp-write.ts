import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import type { SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../index.ts";
import { mcp as mcpTable } from "../db/schema.ts";
import {
  MCP_CLIENT_CREDENTIALS_REQUIRED_MESSAGE,
  type mcpCreateSchema,
  type mcpUpdateSchema,
} from "@platypus/schemas";
import type { ScopeContext } from "../scope.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import { MCP_URL_BLOCKED_MESSAGE, mcpUrlPermitted } from "./mcp-client.ts";
import { scrubDeletedResourceReference } from "./agent-references.ts";
import {
  OAUTH_CLIENT_CLEAR_FIELDS,
  OAUTH_TOKEN_CLEAR_FIELDS,
  oauthFieldChanged,
} from "./mcp-oauth-provider.ts";
import { clientCredentialsChanged } from "./mcp-client-credentials.ts";
import { assertMcpSlugAvailable, deriveMcpSlug } from "./mcp-namespace.ts";
import {
  orgScopedWhere,
  requireOrgScoped,
  requireSharedDeletable,
  requireWorkspaceMutable,
  workspaceScopedWhere,
} from "./scoped-resource.ts";
import { oneRow } from "../db/one-row.ts";

export type McpRow = typeof mcpTable.$inferSelect;

export type McpCreateFields = z.infer<typeof mcpCreateSchema>;

export type McpUpdateFields = z.infer<typeof mcpUpdateSchema>;

export type McpScope =
  | { kind: "workspace"; ctx: ScopeContext }
  | { kind: "organization"; orgId: string };

const assertMcpUrlPermitted = async (
  url: string | null | undefined,
  mcpId?: string,
) => {
  if (url && !(await mcpUrlPermitted(url, mcpId))) {
    throw new ValidationError(MCP_URL_BLOCKED_MESSAGE);
  }
};

export async function createMcp(
  scope: McpScope,
  fields: McpCreateFields,
): Promise<McpRow> {
  await assertMcpUrlPermitted(fields.url);
  const orgId = scope.kind === "workspace" ? scope.ctx.orgId : scope.orgId;
  const slug = deriveMcpSlug(fields.name);
  await assertMcpSlugAvailable(slug, { orgId });

  const row = oneRow(
    await db
      .insert(mcpTable)
      .values({
        id: nanoid(),
        ...fields,
        slug,
        ...(scope.kind === "workspace"
          ? { workspaceId: scope.ctx.workspaceId, organizationId: null }
          : { organizationId: scope.orgId, workspaceId: null }),
      })
      .returning(),
  );
  return row;
}

const CONNECTION_FIELDS = [
  "url",
  "headers",
  "authType",
  "bearerToken",
  "oauthClientId",
  "oauthClientSecret",
  "oauthRequestedScope",
  "oauthIssuer",
] as const satisfies ReadonlyArray<keyof McpUpdateFields & keyof McpRow>;

const oauthResetPatch = (existing: McpRow, fields: McpUpdateFields) => {
  // why: a saved client belongs to its server and its grant; kept, its secret would go elsewhere
  const grantChanged =
    fields.authType !== existing.authType &&
    (fields.authType === "ClientCredentials" ||
      existing.authType === "ClientCredentials");
  if (existing.url !== fields.url || grantChanged) {
    return {
      ...OAUTH_TOKEN_CLEAR_FIELDS,
      ...OAUTH_CLIENT_CLEAR_FIELDS,
      ...(fields.oauthClientId !== undefined && {
        oauthClientId: fields.oauthClientId,
      }),
      ...(fields.oauthClientSecret !== undefined && {
        oauthClientSecret: fields.oauthClientSecret,
      }),
    };
  }
  // why: a saved secret goes only to the client and issuer it was saved for
  const clientChanged =
    oauthFieldChanged(fields.oauthClientId, existing.oauthClientId) ||
    oauthFieldChanged(fields.oauthIssuer, existing.oauthIssuer);
  if (!clientChanged) {
    // why: a token minted for other credentials or scopes must not outlive them
    return (existing.authType === "ClientCredentials" &&
      clientCredentialsChanged(existing, fields)) ||
      (existing.authType === "OAuth" &&
        oauthFieldChanged(
          fields.oauthRequestedScope,
          existing.oauthRequestedScope,
        ))
      ? OAUTH_TOKEN_CLEAR_FIELDS
      : {};
  }
  return {
    ...OAUTH_TOKEN_CLEAR_FIELDS,
    oauthClientDynamicallyRegistered: false,
    ...(fields.oauthClientSecret === undefined && { oauthClientSecret: null }),
  };
};

const CLIENT_CREDENTIALS_FIELDS = [
  "oauthClientId",
  "oauthClientSecret",
  "oauthIssuer",
] as const;

// why: an update may leave out a kept client ID or secret, so the row it would save is checked
const assertClientCredentialsComplete = (
  row: Pick<McpRow, "authType" | (typeof CLIENT_CREDENTIALS_FIELDS)[number]>,
) => {
  if (row.authType !== "ClientCredentials") return;
  const missing = CLIENT_CREDENTIALS_FIELDS.filter((field) => !row[field]);
  if (missing.length > 0) {
    throw new ValidationError(
      MCP_CLIENT_CREDENTIALS_REQUIRED_MESSAGE,
      missing.map((field) => ({
        path: [field],
        message: "Required for client credentials",
      })),
    );
  }
};

export async function updateMcp(
  scope: McpScope,
  mcpId: string,
  fields: McpUpdateFields,
): Promise<McpRow> {
  let where: SQL;
  let existing: McpRow;
  let orgId: string;

  if (scope.kind === "workspace") {
    const { row } = await requireWorkspaceMutable(db, "mcp", mcpId, scope.ctx);
    where = workspaceScopedWhere("mcp", mcpId, scope.ctx.workspaceId);
    existing = row;
    orgId = scope.ctx.orgId;
  } else {
    const row = await requireOrgScoped(db, "mcp", mcpId, scope.orgId);
    where = orgScopedWhere("mcp", mcpId, scope.orgId);
    existing = row;
    orgId = scope.orgId;
  }

  // why: the form sends a blank field as "", which a NULL column already means
  const connectionChanged = CONNECTION_FIELDS.some(
    (field) =>
      fields[field] !== undefined &&
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- "" and null both mean none
      !isDeepStrictEqual(fields[field] || null, existing[field] || null),
  );

  if (fields.url !== existing.url) {
    await assertMcpUrlPermitted(fields.url, mcpId);
  }
  const reset = oauthResetPatch(existing, fields);
  assertClientCredentialsComplete({ ...existing, ...fields, ...reset });
  const slug = deriveMcpSlug(fields.name);
  await assertMcpSlugAvailable(slug, { orgId }, mcpId);

  const [row] = await db
    .update(mcpTable)
    .set({
      ...fields,
      slug,
      ...reset,
      ...(connectionChanged && {
        lastKnownToolListing: null,
        lastKnownToolListingFetchedAt: null,
        lastFetchFailedAt: null,
      }),
      updatedAt: new Date(),
    })
    .where(where)
    .returning();

  if (!row) {
    throw new NotFoundError("MCP not found");
  }
  return row;
}

export async function deleteMcp(scope: McpScope, mcpId: string): Promise<void> {
  if (scope.kind === "workspace") {
    await requireWorkspaceMutable(db, "mcp", mcpId, scope.ctx);
    const where = workspaceScopedWhere("mcp", mcpId, scope.ctx.workspaceId);

    await db.transaction(async (tx) => {
      const rows = await tx.delete(mcpTable).where(where).returning();
      if (rows.length > 0) {
        await scrubDeletedResourceReference(tx, "toolSetIds", mcpId);
      }
    });
    return;
  }

  await requireSharedDeletable(db, "mcp", mcpId);

  const result = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(mcpTable)
      .where(orgScopedWhere("mcp", mcpId, scope.orgId))
      .returning();
    if (rows.length > 0) {
      await scrubDeletedResourceReference(tx, "toolSetIds", mcpId);
    }
    return rows;
  });
  if (result.length === 0) {
    throw new NotFoundError("MCP not found");
  }
}
