import { Hono } from "hono";
import { validate } from "../validate.ts";
import { db } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionRecap as agentSessionRecapTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import { ConflictError, UpstreamError } from "../errors.ts";
import { logger } from "../logger.ts";
import { errorLogFields } from "../services/error-log-fields.ts";
import { processMemoryExtractionSession } from "../services/memory-extraction.ts";
import {
  agentSessionActiveLeafSchema,
  agentSessionCompactSchema,
  agentSessionInboxCreateSchema,
  agentSessionInboxEntrySchema,
  agentSessionInboxListSchema,
  agentSessionInboxUpdateSchema,
  agentSessionListQuerySchema,
  agentSessionListSchema,
  agentSessionSchema,
  agentSessionUpdateSchema,
  turnSubmitSchema,
  type AgentSessionDelegatedBy,
} from "@platypus/schemas";
import { and, asc, count, eq, isNotNull, isNull, or } from "drizzle-orm";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  userOf,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import {
  requireOwned,
  resolveOwned,
  ownedWhere,
} from "../services/workspace-resource.ts";
import {
  agentSessionAgentState,
  requireAgentSessionAgent,
  requireDeletableAgentSession,
  requireWritableAgentSession,
  type AgentSessionAgentState,
} from "../services/agent-session-write-guard.ts";
import { isA2aAgentSession } from "../services/a2a-task-state.ts";
import type { Variables } from "../server.ts";
import { rewriteStorageUrls, deleteStoredPrefix } from "../storage/utils.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { backendBaseUrl } from "../base-urls.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { AGENT_SESSION_BUSY_MESSAGE } from "../runs/sinks/agent-session-sink.ts";
import { AGENT_SESSION_TASK_RUNNING_MESSAGE } from "../services/agent-session-messages.ts";
import {
  anyAgentSessionRunIsLive,
  delegatedAgentSessionIds,
  unfinishedDelegatedAgentSessionIds,
} from "../services/delegated-agent-sessions.ts";
import { startTurn } from "../services/turn-start.ts";
import { lockWorkspace } from "../services/workspace-lock.ts";
import { normalizeWebToolParts } from "../runs/web-tool-normalize.ts";
import {
  deleteMessage,
  loadActivePath,
  switchActivePath,
  type StoredAgentSessionMessage,
} from "../services/agent-session-messages.ts";
import { stopDelegatedSession } from "../services/delegated-inbox.ts";
import { isOwnInboxSession } from "../services/own-inbox-session.ts";
import {
  compactTranscript,
  loadAgentSessionSummaries,
  summaryAnchorIndex,
} from "../services/agent-session-summary.ts";
import { oneRow } from "../db/one-row.ts";
import {
  agentSessionLabelForLoaded,
  agentSessionLabelFromLookup,
  loadAgentSessionLabels,
  type AgentSessionLabelEntry,
} from "../services/agent-session-label.ts";
import {
  lastActiveAtDescSql,
  lastActiveAtOf,
} from "../services/agent-session-activity.ts";
import {
  loadDelegatedBy,
  loadDelegatedRequests,
} from "../services/agent-session-delegated.ts";
import {
  automaticRepliesPaused,
  createInboxEntry,
  inboxChanged,
  listWaitingInboxEntries,
  markWaitingInboxRemovedForSession,
  removeInboxEntry,
  toInboxEntry,
  updateInboxEntry,
  type InboxEntry,
} from "../services/agent-session-inbox.ts";
import { respond } from "../respond.ts";
import type { PlatypusUIMessage } from "../types.ts";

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

const servedParts = (
  parts: PlatypusUIMessage["parts"],
  origin: string,
): PlatypusUIMessage["parts"] =>
  normalizeWebToolParts(
    rewriteStorageUrls([{ id: "inbox", role: "user", parts }], origin),
  )[0]?.parts ?? parts;

const servedInboxEntry = (entry: InboxEntry, origin: string) => ({
  ...entry,
  parts: servedParts(entry.parts, origin),
});

type DelegatedBy = AgentSessionDelegatedBy;

const agentSessionResponse = (
  agentSession: typeof agentSessionTable.$inferSelect,
  label: AgentSessionLabelEntry,
  agentState: AgentSessionAgentState = null,
  delegatedBy?: DelegatedBy,
) => {
  const {
    memorySnapshot: _memorySnapshot,
    lastTurnAt: _lastTurnAt,
    runHeartbeatAt: _runHeartbeatAt,
    runClaim: _runClaim,
    memoryCursorId: _memoryCursorId,
    memoryExtractionStatus: _memoryExtractionStatus,
    lastMemoryProcessedAt: _lastMemoryProcessedAt,
    memoryAttempts: _memoryAttempts,
    memoryClaim: _memoryClaim,
    memoryClaimedAt: _memoryClaimedAt,
    activeLeafId: _activeLeafId,
    title: _title,
    a2aTokenId: _a2aTokenId,
    a2aEndpointId,
    a2aClientName,
    triggerRunId,
    parentAgentSessionId,
    ...response
  } = agentSession;
  return {
    ...response,
    lastActiveAt: lastActiveAtOf(agentSession),
    ...(delegatedBy ? { delegatedBy } : {}),
    ...(isA2aAgentSession({ a2aEndpointId })
      ? {
          readOnlyReason: "a2a_client" as const,
          a2aClientName: a2aClientName ?? null,
        }
      : triggerRunId
        ? { readOnlyReason: "trigger_run" as const }
        : parentAgentSessionId
          ? { readOnlyReason: "delegated_task" as const }
          : agentState === "detached"
            ? { readOnlyReason: "agent_detached" as const }
            : agentState === "archived"
              ? { readOnlyReason: "agent_archived" as const }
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
  validate("query", agentSessionListQuerySchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const { limit, offset, agentId, kind, status, parentAgentSessionId } =
      c.req.valid("query");

    const automatedKind = kind === "automated";
    const triggerRunKind = kind === "trigger_run";
    const delegatedOfParent = parentAgentSessionId
      ? eq(agentSessionTable.parentAgentSessionId, parentAgentSessionId)
      : kind === "delegated"
        ? isNotNull(agentSessionTable.parentAgentSessionId)
        : automatedKind || triggerRunKind
          ? undefined
          : isNull(agentSessionTable.parentAgentSessionId);
    const kindClause = parentAgentSessionId
      ? undefined
      : triggerRunKind
        ? isNotNull(agentSessionTable.triggerRunId)
        : automatedKind
          ? or(
              isNotNull(agentSessionTable.triggerRunId),
              isNotNull(agentSessionTable.parentAgentSessionId),
              isNotNull(agentSessionTable.a2aEndpointId),
            )
          : kind === "a2a"
            ? isNotNull(agentSessionTable.a2aEndpointId)
            : kind === "interactive"
              ? isNull(agentSessionTable.a2aEndpointId)
              : undefined;
    const triggerClause =
      parentAgentSessionId || automatedKind || triggerRunKind
        ? undefined
        : isNull(agentSessionTable.triggerRunId);

    const whereClause = and(
      eq(agentSessionTable.workspaceId, workspaceId),
      triggerClause,
      delegatedOfParent,
      kindClause,
      ...(agentId ? [eq(agentSessionTable.agentId, agentId)] : []),
      ...(status ? [eq(agentSessionTable.status, status)] : []),
    );

    const records = await db
      .select({
        id: agentSessionTable.id,
        status: agentSessionTable.status,
        activeLeafId: agentSessionTable.activeLeafId,
        title: agentSessionTable.title,
        agentId: agentSessionTable.agentId,
        a2aClientName: agentSessionTable.a2aClientName,
        a2aEndpointId: agentSessionTable.a2aEndpointId,
        triggerRunId: agentSessionTable.triggerRunId,
        parentAgentSessionId: agentSessionTable.parentAgentSessionId,
        triggerName: triggerTable.name,
        triggerStartedAt: triggerRunTable.startedAt,
        lastTurnAt: agentSessionTable.lastTurnAt,
        createdAt: agentSessionTable.createdAt,
        updatedAt: agentSessionTable.updatedAt,
      })
      .from(agentSessionTable)
      .leftJoin(
        triggerRunTable,
        eq(triggerRunTable.id, agentSessionTable.triggerRunId),
      )
      .leftJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
      .where(whereClause)
      .orderBy(lastActiveAtDescSql, asc(agentSessionTable.id))
      .limit(limit)
      .offset(offset);

    const labels = await loadAgentSessionLabels(
      records.map((record) => ({
        ...record,
        triggerLabel:
          record.triggerRunId && record.triggerName
            ? {
                triggerName: record.triggerName,
                startedAt: record.triggerStartedAt,
              }
            : null,
      })),
    );
    const delegatedBy = await loadDelegatedBy(
      records.flatMap((record) =>
        record.parentAgentSessionId ? [record.parentAgentSessionId] : [],
      ),
      workspaceId,
    );

    const requests = await loadDelegatedRequests(
      parentAgentSessionId ? records.map(({ id }) => id) : [],
    );

    const { totalCount } = oneRow(
      await db
        .select({ totalCount: count() })
        .from(agentSessionTable)
        .where(whereClause),
    );

    return respond(c, agentSessionListSchema, {
      results: records.map(
        ({
          a2aClientName,
          a2aEndpointId,
          activeLeafId: _activeLeafId,
          triggerRunId,
          triggerName,
          triggerStartedAt: _triggerStartedAt,
          parentAgentSessionId,
          lastTurnAt,
          title: _title,
          ...record
        }) => {
          const by = parentAgentSessionId
            ? delegatedBy.get(parentAgentSessionId)
            : undefined;
          const label = agentSessionLabelFromLookup(labels, {
            ...record,
            lastTurnAt,
          });
          return {
            ...record,
            lastActiveAt: lastActiveAtOf({
              lastTurnAt,
              createdAt: record.createdAt,
            }),
            ...(!triggerRunId && label.labelText !== undefined
              ? { labelText: label.labelText }
              : {}),
            ...(triggerRunId && triggerName ? { triggerName } : {}),
            ...(by ? { delegatedBy: by } : {}),
            // why: only the parent's own screen shows each request apart
            ...(requests.has(record.id)
              ? { requests: requests.get(record.id) }
              : {}),
            ...(a2aClientName
              ? { a2aClientName }
              : a2aEndpointId
                ? { a2aClientName: null }
                : {}),
          };
        },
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
    const parentAgentSessionId = agentSessionRow.parentAgentSessionId;
    const [path, summaries, recapRows, agentState, delegatedBy] =
      await Promise.all([
        loadActivePath(agentSessionId, agentSessionRow.activeLeafId),
        loadAgentSessionSummaries(agentSessionId),
        db
          .select({
            text: agentSessionRecapTable.recap,
            updatedAt: agentSessionRecapTable.updatedAt,
          })
          .from(agentSessionRecapTable)
          .where(eq(agentSessionRecapTable.agentSessionId, agentSessionId))
          .limit(1),
        agentSessionAgentState(db, agentSessionRow, workspaceId),
        parentAgentSessionId
          ? loadDelegatedBy([parentAgentSessionId], workspaceId).then(
              (delegated) => delegated.get(parentAgentSessionId),
            )
          : Promise.resolve(undefined),
      ]);
    const { messages, tree } = path;
    const [recap] = recapRows;
    const [label, repliesPaused] = await Promise.all([
      agentSessionLabelForLoaded({
        agentSession: agentSessionRow,
        messages,
      }),
      agentState === null
        ? automaticRepliesPaused({ session: agentSessionRow, messages })
        : null,
    ]);
    return respond(c, agentSessionSchema, {
      ...agentSessionResponse(agentSessionRow, label, agentState, delegatedBy),
      automaticRepliesPaused: repliesPaused,
      messages: servedMessages(messages, backendBaseUrl()),
      tree,
      summaries,
      recap: recap ?? null,
    });
  },
);

agentSession.patch(
  "/:agentSessionId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", agentSessionUpdateSchema),
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { workspaceId } = workspaceScopeOf(c);
    await requireWritableAgentSession(db, {
      id: agentSessionId,
      workspaceId,
    });
    const { title } = c.req.valid("json");

    await db
      .update(agentSessionTable)
      .set({ title })
      .where(ownedWhere("agentSession", { id: agentSessionId, workspaceId }));

    return c.json({ message: "Session updated" });
  },
);

agentSession.get(
  "/:agentSessionId/inbox",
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
    const results =
      isOwnInboxSession(agentSessionRow) || agentSessionRow.parentAgentSessionId
        ? await listWaitingInboxEntries(agentSessionId)
        : [];
    return respond(c, agentSessionInboxListSchema, {
      results: results.map((entry) =>
        servedInboxEntry(entry, backendBaseUrl()),
      ),
    });
  },
);

agentSession.post(
  "/:agentSessionId/inbox",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", agentSessionInboxCreateSchema),
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { orgId, workspaceId } = workspaceScopeOf(c);
    const agentSessionRow = await requireWritableAgentSession(db, {
      id: agentSessionId,
      workspaceId,
    });
    const agentId = requireAgentSessionAgent(agentSessionRow);
    const result = await createInboxEntry(
      { orgId, workspaceId, agentSessionId, agentId },
      c.req.valid("json"),
    );
    return respond(
      c,
      agentSessionInboxEntrySchema,
      servedInboxEntry(result.entry, backendBaseUrl()),
      result.created ? 201 : 200,
    );
  },
);

agentSession.patch(
  "/:agentSessionId/inbox/:entryId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  validate("json", agentSessionInboxUpdateSchema),
  async (c) => {
    const { agentSessionId, entryId } = c.req.param();
    const { orgId, workspaceId } = workspaceScopeOf(c);
    const agentSessionRow = await requireWritableAgentSession(db, {
      id: agentSessionId,
      workspaceId,
    });
    const agentId = requireAgentSessionAgent(agentSessionRow);
    const entry = await updateInboxEntry(
      { orgId, workspaceId, agentSessionId, agentId },
      entryId,
      c.req.valid("json"),
    );
    return respond(
      c,
      agentSessionInboxEntrySchema,
      servedInboxEntry(entry, backendBaseUrl()),
    );
  },
);

agentSession.delete(
  "/:agentSessionId/inbox/:entryId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const { agentSessionId, entryId } = c.req.param();
    const { orgId, workspaceId } = workspaceScopeOf(c);
    const agentSessionRow = await requireWritableAgentSession(db, {
      id: agentSessionId,
      workspaceId,
    });
    const agentId = requireAgentSessionAgent(agentSessionRow);
    await removeInboxEntry(
      { orgId, workspaceId, agentSessionId, agentId },
      entryId,
    );
    return c.json({ message: "Inbox entry removed" });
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
  "/:agentSessionId/recap",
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

    void processMemoryExtractionSession(agentSessionId, {
      skipQuiet: true,
      requireOwnSession: true,
    }).catch((error: unknown) => {
      logger.error(
        { ...errorLogFields(error), agentSessionId },
        "Error starting Session recap",
      );
    });

    return c.json({ message: "Recap started" }, 202);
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

    const owned = await resolveOwned(db, "agentSession", {
      id: agentSessionId,
      workspaceId,
    });
    if (owned?.parentAgentSessionId) {
      await stopDelegatedSession({ agentSessionId, workspaceId });
      return c.json({ message: "Cancellation requested" }, 200);
    }
    const returned =
      owned && isOwnInboxSession(owned)
        ? (await markWaitingInboxRemovedForSession(agentSessionId)).map(
            toInboxEntry,
          )
        : undefined;
    const cancelledPending = runRegistry.cancelPending(
      agentSessionId,
      workspaceId,
    );
    if (owned) {
      await cancelRun(agentSessionId, { workspaceId });
    } else if (!cancelledPending) {
      await requireOwned(db, "agentSession", {
        id: agentSessionId,
        workspaceId,
      });
    }

    return returned
      ? c.json(
          {
            message: "Cancellation requested",
            returned: returned.map((entry) =>
              servedInboxEntry(entry, backendBaseUrl()),
            ),
          },
          200,
        )
      : c.json({ message: "Cancellation requested" }, 200);
  },
);

agentSession.post(
  "/:agentSessionId/tasks/cancel",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const agentSessionId = c.req.param("agentSessionId");
    const { workspaceId } = workspaceScopeOf(c);
    const owned = await requireOwned(db, "agentSession", {
      id: agentSessionId,
      workspaceId,
    });
    if (!isOwnInboxSession(owned)) {
      throw new ConflictError(
        "Only your own Session can stop its tasks on their own",
      );
    }

    const taskIds = await unfinishedDelegatedAgentSessionIds(
      db,
      agentSessionId,
      workspaceId,
    );
    if (taskIds.length === 0) return c.json({ stopped: 0, failed: 0 });

    const results = await Promise.allSettled(
      taskIds.map((taskId) =>
        stopDelegatedSession({ agentSessionId: taskId, workspaceId }),
      ),
    );
    let stopped = 0;
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        stopped += 1;
        return;
      }
      logger.warn(
        {
          agentSessionId,
          taskAgentSessionId: taskIds[index],
          ...errorLogFields(result.reason),
        },
        "Failed to stop a delegated task",
      );
    });
    if (stopped === 0) {
      return c.json({ error: "Could not stop the tasks" }, 500);
    }
    return c.json({ stopped, failed: taskIds.length - stopped });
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

    const deletedSessionIds = await db.transaction(async (tx) => {
      // why: Workspace first, matching a Task starting or ending; the parent Session lock serializes with a Task starting
      await lockWorkspace(tx, workspaceId, userOf(c).id);
      refuseWhileRunning(
        await requireDeletableAgentSession(tx, {
          id: agentSessionId,
          workspaceId,
        }),
      );
      const delegatedIds = await delegatedAgentSessionIds(tx, [agentSessionId]);
      if (await anyAgentSessionRunIsLive(tx, delegatedIds)) {
        throw new ConflictError(AGENT_SESSION_TASK_RUNNING_MESSAGE);
      }

      // why: the parent Session's foreign key cascade removes its delegated Sessions
      await tx
        .delete(agentSessionTable)
        .where(ownedWhere("agentSession", { id: agentSessionId, workspaceId }));

      return [agentSessionId, ...delegatedIds];
    });

    await Promise.all(
      deletedSessionIds.map((id) =>
        deleteStoredPrefix(
          agentSessionStorageKeyPrefix({
            orgId,
            workspaceId,
            agentSessionId: id,
          }),
        ),
      ),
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
    inboxChanged({ agentSessionId, workspaceId });

    return c.json({
      messages: servedMessages(messages, backendBaseUrl()),
      tree,
    });
  },
);

export { agentSession };
