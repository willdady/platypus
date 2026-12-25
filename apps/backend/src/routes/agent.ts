import { Hono } from "hono";
import { validate } from "../validate.ts";
import { db } from "../index.ts";
import { agentCreateSchema, agentUpdateSchema } from "@platypus/schemas";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { pinAgent, pinnedAgentIds, unpinAgent } from "../services/agent-pin.ts";
import {
  hiddenAgentIds,
  hideAgent,
  unhideAgent,
} from "../services/agent-hidden.ts";
import { agentWorkspaceActivity } from "../services/agent-workspace-activity.ts";
import type { Variables } from "../server.ts";
import {
  archiveAgent as archiveAgentRow,
  createAgent as createAgentRow,
  listArchivedAgents,
  updateAgent as updateAgentRow,
  restoreAgent as restoreAgentRow,
  setAgentAvatar,
  clearAgentAvatar,
  validatePrimaryPair,
} from "../services/agent.ts";
import { ValidationError } from "../errors.ts";
import { findNonSharedReferences } from "../services/agent-scope-validation.ts";
import { promoteScoped } from "../services/promote.ts";
import { listScoped, requireScoped } from "../services/scoped-resource.ts";
import { agentResponse } from "../services/scoped-response.ts";
import { avatarBodyLimit } from "./avatar-body-limit.ts";
import { backendBaseUrl } from "../base-urls.ts";

const agent = new Hono<{ Variables: Variables }>();

agent.post(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  validate("json", agentCreateSchema),
  async (c) => {
    const data = c.req.valid("json");
    const scope = workspaceScopeOf(c);
    const baseUrl = backendBaseUrl();

    const result = await createAgentRow(scope, data);
    if ("error" in result) {
      return c.json({ error: result.error }, 400);
    }
    return c.json(agentResponse(result.row, "workspace", baseUrl), 201);
  },
);

agent.get(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const baseUrl = backendBaseUrl();
    const ctx = workspaceScopeOf(c);

    if (c.req.query("archived") === "true") {
      return c.json({
        results: await listArchivedAgents(
          { kind: "workspace", ctx },
          baseUrl,
        ),
      });
    }

    const [scoped, pinned, hidden, activity] = await Promise.all([
      listScoped(db, "agent", ctx),
      pinnedAgentIds(ctx.workspaceId),
      hiddenAgentIds(ctx.workspaceId),
      agentWorkspaceActivity(ctx.workspaceId),
    ]);
    const results = scoped.map(({ row, scope }) => ({
      ...agentResponse(row, scope, baseUrl),
      isPinned: pinned.has(row.id),
      isHidden: hidden.has(row.id),
      lastActiveAt: activity.get(row.id)?.lastActiveAt ?? null,
      isRunning: activity.get(row.id)?.isRunning ?? false,
    }));
    return c.json({ results });
  },
);

agent.get(
  "/:agentId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const agentId = c.req.param("agentId");
    const baseUrl = backendBaseUrl();

    const found = await requireScoped(
      db,
      "agent",
      agentId,
      workspaceScopeOf(c),
    );
    return c.json(agentResponse(found.row, found.scope, baseUrl));
  },
);

agent.put(
  "/:agentId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  validate("json", agentUpdateSchema),
  async (c) => {
    const agentId = c.req.param("agentId");
    const data = c.req.valid("json");
    const scope = workspaceScopeOf(c);
    const baseUrl = backendBaseUrl();

    const result = await updateAgentRow(
      { kind: "workspace", ctx: scope },
      agentId,
      data,
    );
    if ("error" in result) {
      return c.json({ error: result.error }, 400);
    }
    return c.json(agentResponse(result.row, "workspace", baseUrl), 200);
  },
);

agent.put(
  "/:agentId/pin",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await pinAgent(workspaceScopeOf(c), c.req.param("agentId"));
    return c.json({ message: "Agent pinned" });
  },
);

agent.delete(
  "/:agentId/pin",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await unpinAgent(workspaceScopeOf(c), c.req.param("agentId"));
    return c.json({ message: "Agent unpinned" });
  },
);

agent.put(
  "/:agentId/hidden",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await hideAgent(workspaceScopeOf(c), c.req.param("agentId"));
    return c.json({ message: "Agent hidden" });
  },
);

agent.delete(
  "/:agentId/hidden",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await unhideAgent(workspaceScopeOf(c), c.req.param("agentId"));
    return c.json({ message: "Agent unhidden" });
  },
);

agent.post(
  "/:agentId/avatar",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  avatarBodyLimit,
  async (c) => {
    const body = await c.req.parseBody();
    const row = await setAgentAvatar(
      { kind: "workspace", ctx: workspaceScopeOf(c) },
      c.req.param("agentId"),
      body["file"],
    );
    return c.json(agentResponse(row, "workspace", backendBaseUrl()));
  },
);

agent.delete(
  "/:agentId/avatar",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const row = await clearAgentAvatar(
      { kind: "workspace", ctx: workspaceScopeOf(c) },
      c.req.param("agentId"),
    );
    return c.json(agentResponse(row, "workspace", backendBaseUrl()));
  },
);

agent.put(
  "/:agentId/archive",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await archiveAgentRow(
      { kind: "workspace", ctx: workspaceScopeOf(c) },
      c.req.param("agentId"),
    );
    return c.json({ message: "Agent archived" });
  },
);

agent.delete(
  "/:agentId/archive",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    await restoreAgentRow(
      { kind: "workspace", ctx: workspaceScopeOf(c) },
      c.req.param("agentId"),
    );
    return c.json({ message: "Agent restored" });
  },
);

agent.post(
  "/:agentId/promote",
  requireAuth,
  requireOrgAccess(["admin"]),
  requireWorkspaceAccess,
  async (c) => {
    const { orgId, workspaceId } = workspaceScopeOf(c);
    const agentId = c.req.param("agentId");
    const baseUrl = backendBaseUrl();

    const outcome = await promoteScoped(db, {
      type: "agent",
      id: agentId,
      orgId,
      workspaceId,
      guard: async (existing) => {
        const blockers = await findNonSharedReferences(orgId, {
          providerId: existing.providerId,
          fallbackProviderId: existing.fallbackProviderId,
          skillIds: existing.skillIds,
          subAgentIds: existing.subAgentIds,
          toolSetIds: existing.toolSetIds,
        });
        if (blockers.length > 0) return blockers;

        // why: promotion is a scope change, so the primary pair is checked with no unchanged-reference exemption
        const primaryError = await validatePrimaryPair(
          { kind: "organization", orgId },
          { providerId: existing.providerId, modelId: existing.modelId },
        );
        if (primaryError) throw new ValidationError(primaryError.error);
        return blockers;
      },
    });

    if (!outcome.ok) {
      return c.json(
        { error: outcome.message, blockers: outcome.blockers },
        422,
      );
    }
    return c.json(agentResponse(outcome.row, "organization", baseUrl), 200);
  },
);

export { agent };
