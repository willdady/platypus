import { Hono } from "hono";
import { validate } from "../validate.ts";
import { auth as mcpAuth } from "@ai-sdk/mcp";
import { db } from "../index.ts";
import { mcp as mcpTable, mcpOauthState } from "../db/schema.ts";
import { mcpOauthCallbackSchema } from "@platypus/schemas";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middleware/authentication.ts";
import { mcpConfigOrgId, userOf } from "../middleware/authorization.ts";
import type { Variables } from "../server.ts";
import { logger } from "../logger.ts";
import {
  DatabaseOAuthClientProvider,
  oauthFetchFn,
  buildOAuthCallbackUrl,
} from "../services/mcp-oauth-provider.ts";

const mcpOauthCallback = new Hono<{ Variables: Variables }>();

mcpOauthCallback.post(
  "/",
  requireAuth,
  validate("json", mcpOauthCallbackSchema),
  async (c) => {
    const { code, state } = c.req.valid("json");

    const [stateRecord] = await db
      .select()
      .from(mcpOauthState)
      .where(eq(mcpOauthState.id, state))
      .limit(1);

    if (!stateRecord) {
      return c.json({ error: "Invalid or expired OAuth state" }, 400);
    }

    if (stateRecord.userId !== userOf(c).id) {
      return c.json({ error: "OAuth state belongs to another user" }, 403);
    }

    if (stateRecord.expiresAt < new Date()) {
      await db.delete(mcpOauthState).where(eq(mcpOauthState.id, state));
      return c.json({ error: "OAuth state has expired" }, 400);
    }

    const [mcpRecord] = await db
      .select()
      .from(mcpTable)
      .where(eq(mcpTable.id, stateRecord.mcpId))
      .limit(1);

    if (!mcpRecord) {
      return c.json({ error: "MCP not found" }, 404);
    }

    if (!mcpRecord.url) {
      return c.json({ error: "MCP URL is not configured" }, 400);
    }

    if (
      stateRecord.targetUrl !== mcpRecord.url ||
      stateRecord.targetAuthType !== mcpRecord.authType
    ) {
      await db.delete(mcpOauthState).where(eq(mcpOauthState.id, state));
      return c.json(
        { error: "MCP changed while OAuth authorization was in progress" },
        409,
      );
    }

    const redirectOrgId = await mcpConfigOrgId(db, userOf(c), mcpRecord);
    if (!redirectOrgId) {
      await db.delete(mcpOauthState).where(eq(mcpOauthState.id, state));
      return c.json({ error: "You can no longer configure this MCP" }, 403);
    }

    try {
      const callbackUrl = buildOAuthCallbackUrl();
      const provider = new DatabaseOAuthClientProvider(mcpRecord, callbackUrl);
      provider.setStateForLookup(state);

      const result = await mcpAuth(provider, {
        serverUrl: mcpRecord.url,
        authorizationCode: code,
        callbackState: state,
        fetchFn: oauthFetchFn,
      });

      if (result === "AUTHORIZED") {
        return c.json({
          orgId: redirectOrgId,
          workspaceId: mcpRecord.workspaceId,
          mcpId: mcpRecord.id,
        });
      }

      return c.json({ error: "Unexpected OAuth result" }, 500);
    } catch (error) {
      logger.error({ error }, "OAuth callback error");
      return c.json({ error: "OAuth token exchange failed" }, 500);
    } finally {
      // why: the provider reads the state row during the exchange, so delete it after, not before
      await db.delete(mcpOauthState).where(eq(mcpOauthState.id, state));
    }
  },
);

export { mcpOauthCallback };
