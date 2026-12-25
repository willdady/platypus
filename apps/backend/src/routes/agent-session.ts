import { Hono } from "hono";
import { validate } from "../validate.ts";
import { db } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import { ConflictError, UpstreamError } from "../errors.ts";
import {
  agentSessionActiveLeafSchema,
  agentSessionCompactSchema,
  turnSubmitSchema,
  paginationQuerySchema,
} from "@platypus/schemas";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { requireOwned, ownedWhere } from "../services/workspace-resource.ts";
import {
  requireAgentSessionAgent,
  requireDeletableAgentSession,
  requireWritableAgentSession,
} from "../services/agent-session-write-guard.ts";
import { isA2aAgentSession } from "../services/a2a-task-state.ts";
import type { Variables } from "../server.ts";
import { rewriteStorageUrls, deleteStoredPrefix } from "../storage/utils.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { backendBaseUrl } from "../base-urls.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { AGENT_SESSION_BUSY_MESSAGE } from "../runs/sinks/agent-session-sink.ts";
import { startTurn } from "../services/turn-start.ts";
import { normalizeWebToolParts } from "../runs/web-tool-normalize.ts";
import {
  deleteMessage,
  loadActivePath,
  switchActivePath,
  type StoredAgentSessionMessage,
} from "../services/agent-session-messages.ts";
import {
  compactTranscript,
  loadAgentSessionSummaries,
  summaryAnchorIndex,
} from "../services/agent-session-summary.ts";
import { lastActiveAtOf } from "../services/agent-session-activity.ts";
import { oneRow } from "../db/one-row.ts";
import {
  agentSessionLabelForLoaded,
  agentSessionLabelTextFromLookup,
  loadAgentSessionLabels,
  type AgentSessionLabelEntry,
} from "../services/agent-session-label.ts";

const servedMessages = (
  messages: StoredAgentSessionMessage[],
  origin: string,
) =>
  normalizeWebToolParts(
    rewriteStorageUrls(
      messages.map(({ createdAt: _createdAt, ...message }) => message),
      origin,
    ),
  );

const agentSessionResponse = (
  agentSession: typeof agentSessionTable.$inferSelect,
  label: AgentSessionLabelEntry,
) => {
  const {
    memorySnapshot: _memorySnapshot,
    lastTurnAt: _lastTurnAt,
    runHeartbeatAt: _runHeartbeatAt,
    runClaim: _runClaim,
    memoryCursorId: _memoryCursorId,
    activeLeafId: _activeLeafId,
    a2aTokenId: _a2aTokenId,
    a2aEndpointId,
    a2aClientName: _a2aClientName,
    triggerRunId: _triggerRunId,
    ...response
  } = agentSession;
  return {
    ...response,
    lastActiveAt: lastActiveAtOf(agentSession),
    ...(isA2aAgentSession({ a2aEndpointId })
      ? { readOnlyReason: "a2a_client" as const }
      : {}),
    ...(label.labelText !== undefined
      ? { labelText: label.labelText }
      : { label: label.label }),
  };
};

const refuseWhileRunning = (
  agentSession: Parameters<typeof agentSessionRunIsLive>[0],
) => {
  if (agentSessionRunIsLive(agentSession)) {
    throw new ConflictError(AGENT_SESSION_BUSY_MESSAGE);
  }
};

const agentSession = new Hono<{ Variables: Variables }>();

agentSession.get(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  validate("query", paginationQuerySchema(100)),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const { limit, offset } = c.req.valid("query");

    const whereClause = and(
      eq(agentSessionTable.workspaceId, workspaceId),
      isNull(agentSessionTable.triggerRunId),
    );

    const records = await db
      .select({
        id: agentSessionTable.id,
        status: agentSessionTable.status,
        activeLeafId: agentSessionTable.activeLeafId,
        agentId: agentSessionTable.agentId,
        a2aClientName: agentSessionTable.a2aClientName,
        createdAt: agentSessionTable.createdAt,
        updatedAt: agentSessionTable.updatedAt,
      })
      .from(agentSessionTable)
      .where(whereClause)
      .orderBy(desc(agentSessionTable.createdAt))
      .limit(limit)
      .offset(offset);

    const labels = await loadAgentSessionLabels(records);

    const { totalCount } = oneRow(
      await db
        .select({ totalCount: count() })
        .from(agentSessionTable)
        .where(whereClause),
    );

    return c.json({
      results: records.map(
        ({ a2aClientName, activeLeafId: _activeLeafId, ...record }) => ({
          ...record,
          labelText: agentSessionLabelTextFromLookup(labels, record),
          ...(a2aClientName ? { a2aClientName } : {}),
        }),
      ),
      totalCount,
    });
  },
);

agentSession.get(
  "/:agentSessionId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { workspaceId } = workspaceScopeOf(c);

    const agentSessionRow = await requireOwned(db, "agentSession", {
      id: agentSessionId,
      workspaceId,
    });
    const { messages, tree } = await loadActivePath(
      agentSessionId,
      agentSessionRow.activeLeafId,
    );
    const summaries = await loadAgentSessionSummaries(agentSessionId);
    const label = await agentSessionLabelForLoaded({
      agentSession: agentSessionRow,
      messages,
    });
    return c.json({
      ...agentSessionResponse(agentSessionRow, label),
      ...(agentSessionRow.a2aClientName
        ? { a2aClientName: agentSessionRow.a2aClientName }
        : {}),
      messages: servedMessages(messages, backendBaseUrl()),
      tree,
      summaries,
    });
  },
);

agentSession.post(
  "/:agentSessionId/turns",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", turnSubmitSchema),
  async (c) => {
    return await startTurn({
      scope: workspaceScopeOf(c),
      agentSessionId: c.req.param("agentSessionId"),
      request: c.req.valid("json"),
      includeMemories: true,
      origin: backendBaseUrl(),
      caller: "owner",
    });
  },
);

agentSession.post(
  "/:agentSessionId/cancel",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { workspaceId } = workspaceScopeOf(c);

    await requireOwned(db, "agentSession", {
      id: agentSessionId,
      workspaceId,
    });

    await cancelRun(agentSessionId);
    return c.json({ message: "Cancellation requested" }, 200);
  },
);

agentSession.delete(
  "/:agentSessionId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { orgId, workspaceId } = workspaceScopeOf(c);

    refuseWhileRunning(
      await requireDeletableAgentSession(db, {
        id: agentSessionId,
        workspaceId,
      }),
    );

    await db
      .delete(agentSessionTable)
      .where(ownedWhere("agentSession", { id: agentSessionId, workspaceId }));

    await deleteStoredPrefix(
      agentSessionStorageKeyPrefix({ orgId, workspaceId, agentSessionId }),
    );

    return c.json({ message: "Session deleted" });
  },
);

agentSession.delete(
  "/:agentSessionId/messages/:messageId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const { agentSessionId, messageId } = c.req.param();
    const { workspaceId } = workspaceScopeOf(c);

    refuseWhileRunning(
      await requireWritableAgentSession(db, {
        id: agentSessionId,
        workspaceId,
      }),
    );

    await deleteMessage(agentSessionId, messageId);

    return c.json({ message: "Message deleted" }, 200);
  },
);

agentSession.post(
  "/:agentSessionId/compact",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", agentSessionCompactSchema),
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { orgId, workspaceId } = workspaceScopeOf(c);
    const { instruction } = c.req.valid("json");

    const row = await requireWritableAgentSession(db, {
      id: agentSessionId,
      workspaceId,
    });
    refuseWhileRunning(row);

    const agentId = requireAgentSessionAgent(row);

    const { messages } = await loadActivePath(agentSessionId, row.activeLeafId);
    if (summaryAnchorIndex(messages, 0) === undefined) {
      throw new ConflictError("There is no completed turn to compact yet");
    }

    const summary = await compactTranscript({
      agentSessionId,
      orgId,
      workspaceId,
      source: { agentId },
      path: messages,
      instruction,
    });
    if (!summary) {
      throw new UpstreamError("The model could not summarise this Session");
    }
    return c.json(summary, 201);
  },
);

agentSession.put(
  "/:agentSessionId/active-leaf",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", agentSessionActiveLeafSchema),
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { workspaceId } = workspaceScopeOf(c);
    const { messageId } = c.req.valid("json");

    refuseWhileRunning(
      await requireWritableAgentSession(db, {
        id: agentSessionId,
        workspaceId,
      }),
    );

    const { messages, tree } = await switchActivePath(
      agentSessionId,
      messageId,
    );

    return c.json({
      messages: servedMessages(messages, backendBaseUrl()),
      tree,
    });
  },
);

export { agentSession };
