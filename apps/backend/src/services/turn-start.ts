import { AGENT_REQUIRED_MESSAGE, type TurnSubmitData } from "@platypus/schemas";
import { eq } from "drizzle-orm";
import { ConflictError, ValidationError } from "../errors.ts";
import { logger } from "../logger.ts";
import { resolveScoped } from "./scoped-resource.ts";
import { db } from "../index.ts";
import {
  a2aEndpoint as a2aEndpointTable,
  agentSession as agentSessionTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ownedWhere } from "./workspace-resource.ts";
import { agentRunner } from "../runs/agent-runner.ts";
import { frontendBaseUrl } from "../base-urls.ts";
import {
  AgentSessionSink,
  type AgentSessionSinkParams,
} from "../runs/sinks/agent-session-sink.ts";
import type { RunInput } from "../runs/types.ts";
import { turnTimeouts } from "../runs/turn-timeouts.ts";
import { actorUserId, rootPrincipalOf, type WorkspaceScope } from "../scope.ts";
import {
  findPreviousAgentSession,
  MEMORY_RECAP_LIMIT,
  parseMemorySnapshot,
  resolveMemoryPin,
  retrieveMemorySnapshot,
  retrieveSessionRecapExcerpt,
  serializeMemorySnapshot,
  type MemorySnapshot,
} from "./memory-retrieval.ts";
import { waitForRecapClaimToEnd } from "./memory-recap-claim.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { seedUserInvokedSkill } from "./slash-command.ts";
import { loadAgentSessionSummaries } from "./agent-session-summary.ts";
import { isOwnInboxSession, resolveTurn } from "./agent-session-messages.ts";
import { currentTurnId, isA2aAgentSession } from "./a2a-task-state.ts";
import { endTurnIn, turnEnded } from "./a2a-task-lifecycle.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { withRunSource } from "../event-causation.ts";
import {
  refuseAgentSessionAgentState,
  refuseUnwritableAgentSession,
  requireAgentSessionAgent,
  type AgentSessionCaller,
} from "./agent-session-write-guard.ts";

type StartTurnParams = {
  scope: WorkspaceScope;
  agentSessionId: string;
  request: TurnSubmitData;
  includeMemories: boolean;
  origin: string;
  caller: AgentSessionCaller;
  newAgentSession?: Extract<
    AgentSessionSinkParams["newAgentSession"],
    { a2aEndpointId: string }
  >;
  onRelease?: () => void;
  onClaimed?: AgentSessionSinkParams["onClaimed"];
  flushIntervalMs?: number;
};

const startTurnInner = async (
  params: StartTurnParams,
  pendingCancel: AbortController,
): Promise<Response> => {
  const {
    scope,
    agentSessionId,
    request,
    includeMemories: callerIncludesMemories,
    origin,
    caller,
    newAgentSession,
    onRelease,
    onClaimed,
    flushIntervalMs,
  } = params;

  // why: idleness is the later of lastTurnAt and runHeartbeatAt; extraction bumps updatedAt off-turn
  const existingAgentSession = await db
    .select({
      memorySnapshot: agentSessionTable.memorySnapshot,
      lastTurnAt: agentSessionTable.lastTurnAt,
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
      updatedAt: agentSessionTable.updatedAt,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
      activeLeafId: agentSessionTable.activeLeafId,
      triggerRunId: agentSessionTable.triggerRunId,
      agentId: agentSessionTable.agentId,
    })
    .from(agentSessionTable)
    .where(
      ownedWhere("agentSession", {
        id: agentSessionId,
        workspaceId: scope.workspaceId,
      }),
    )
    .limit(1);

  const existing = existingAgentSession[0];
  let agentId: string;
  if (existing) {
    const storedAgentId = existing.agentId;
    const storedAgent = storedAgentId
      ? await resolveScoped(db, "agent", storedAgentId, {
          orgId: scope.orgId,
          workspaceId: scope.workspaceId,
        })
      : null;
    if (storedAgentId && !storedAgent) {
      await refuseAgentSessionAgentState(
        db,
        { agentId: storedAgentId },
        scope.workspaceId,
      );
    }
    refuseUnwritableAgentSession(existing, caller);
    const resolvedAgentId = requireAgentSessionAgent(existing);
    if (!storedAgent) {
      throw new ConflictError("Agent not found");
    }
    if (request.agentId && request.agentId !== resolvedAgentId) {
      throw new ConflictError("This Session belongs to another Agent");
    }
    agentId = resolvedAgentId;
  } else {
    if (!request.agentId) {
      throw new ValidationError(AGENT_REQUIRED_MESSAGE);
    }
    agentId = request.agentId;
  }

  const resolvedRequest: TurnSubmitData & { agentId: string } = {
    ...request,
    agentId,
  };

  const turn = await resolveTurn({
    agentSessionId,
    owned: existingAgentSession.length > 0,
    activeLeafId: existingAgentSession[0]?.activeLeafId,
    request: resolvedRequest,
  });

  if (isA2aAgentSession(existingAgentSession[0])) {
    await endDeadRun(agentSessionId, existingAgentSession[0]);
  }

  const includeMemories =
    callerIncludesMemories &&
    (await agentSessionAllowsMemories(existingAgentSession[0])) &&
    (await workspaceAllowsMemories(scope.workspaceId));

  const now = new Date();

  const checkCancelled = () => {
    if (!pendingCancel.signal.aborted) return;
    throw new ConflictError(`Run '${agentSessionId}' cancelled`);
  };

  const resolvePreviousSession = async () => {
    checkCancelled();
    if (existingAgentSession.length > 0) return null;
    if (!includeMemories) return null;
    if (rootPrincipalOf(scope.principal).kind !== "user") return null;

    const previous = await findPreviousAgentSession({
      agentId,
      workspaceId: scope.workspaceId,
      excludeAgentSessionId: agentSessionId,
    });
    if (!previous) return null;
    await waitForRecapClaimToEnd(previous.id, {
      signal: pendingCancel.signal,
    });
    checkCancelled();
    return previous;
  };

  const resolveMemorySnapshot = async () => {
    const agentSession = existingAgentSession[0];
    const pin = agentSession
      ? resolveMemoryPin({
          existingSnapshot: agentSession.memorySnapshot,
          lastTurnAt: agentSession.lastTurnAt,
          runHeartbeatAt: agentSession.runHeartbeatAt,
          now,
        })
      : { reuse: false as const };
    if (pin.reuse && parseMemorySnapshot(pin.snapshot)) return pin.snapshot;
    const previous = await resolvePreviousSession();
    checkCancelled();
    let snapshot: MemorySnapshot = await retrieveMemorySnapshot({
      agentId,
      workspaceId: scope.workspaceId,
      excludeAgentSessionId: agentSessionId,
    });
    checkCancelled();
    if (
      previous &&
      !snapshot.recaps.some((recap) => recap.agentSessionId === previous.id)
    ) {
      const excerpt = await retrieveSessionRecapExcerpt(previous);
      if (excerpt) {
        snapshot = {
          ...snapshot,
          recaps: [excerpt, ...snapshot.recaps].slice(0, MEMORY_RECAP_LIMIT),
        };
      }
    }
    return serializeMemorySnapshot(snapshot);
  };
  const memorySnapshot = includeMemories
    ? await resolveMemorySnapshot()
    : undefined;
  checkCancelled();

  // why: seeded into RunInput so the pair persists; model messages would re-seed every turn
  const messages = await seedUserInvokedSkill({
    messages: turn.messages,
    orgId: scope.orgId,
    workspaceId: scope.workspaceId,
    agentId,
  });

  const agentSessionSummaries = await loadAgentSessionSummaries(agentSessionId);

  const turnId = turn.turnId;
  const input: RunInput = {
    runId: agentSessionId,
    turnId,
    request: resolvedRequest,
    messages,
    agentSessionSummaries,
    memorySnapshot,
    includeMemories,
  };

  const a2a = isA2aAgentSession(existingAgentSession[0] ?? newAgentSession);
  const inboxSession = existingAgentSession[0] ?? newAgentSession;
  const ownsInbox =
    inboxSession === undefined ||
    isOwnInboxSession({
      triggerRunId:
        "triggerRunId" in inboxSession ? inboxSession.triggerRunId : null,
      a2aEndpointId:
        "a2aEndpointId" in inboxSession ? inboxSession.a2aEndpointId : null,
      parentAgentSessionId:
        "parentAgentSessionId" in inboxSession
          ? inboxSession.parentAgentSessionId
          : null,
    });
  const sink = new AgentSessionSink({
    orgId: scope.orgId,
    workspaceId: scope.workspaceId,
    ownerId: actorUserId(scope.principal),
    message: turn.message,
    parentId: turn.parentId,
    answered: turn.answered,
    newAgentSession,
    agentId,
    turnId,
    onClaimed,
    onRelease,
    flushIntervalMs,
    onEnding: a2a
      ? async (tx, status) => {
          if (turnId) await endTurnIn(tx, agentSessionId, turnId, status);
        }
      : undefined,
    onEnded: (status) => {
      if (a2a) {
        void turnEnded({ agentSessionId, turnId, status });
        return;
      }
      // why: after the run unregisters, a waiting Inbox entry gets its own Turn
      setImmediate(() => {
        void import("./agent-session-inbox.ts")
          .then(({ startNextTurnFromInbox }) =>
            startNextTurnFromInbox({
              agentSessionId,
              workspaceId: scope.workspaceId,
            }),
          )
          .catch((error: unknown) => {
            logger.error(
              { agentSessionId, error },
              "Failed to start the next Turn from the Inbox",
            );
          });
      });
    },
  });

  return await withRunSource({ kind: "agentSession", agentSessionId }, () =>
    agentRunner.stream({
      scope,
      input,
      sink,
      options: {
        origin,
        frontendUrl: frontendBaseUrl(),
        timeouts: turnTimeouts(),
        ...(ownsInbox ? { steering: { claimToken: sink.claimToken } } : {}),
      },
    }),
  );
};

export const startTurn = async (params: StartTurnParams): Promise<Response> => {
  const pendingCancel = new AbortController();
  const release = runRegistry.onCancel(
    params.agentSessionId,
    params.scope.workspaceId,
    () =>
      pendingCancel.abort(
        new ConflictError(`Run '${params.agentSessionId}' cancelled`),
      ),
  );
  try {
    return await startTurnInner(params, pendingCancel);
  } finally {
    release();
  }
};

const workspaceAllowsMemories = async (
  workspaceId: string,
): Promise<boolean> => {
  const [workspace] = await db
    .select({
      memoryExtractionProviderId: workspaceTable.memoryExtractionProviderId,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return workspace?.memoryExtractionProviderId != null;
};

const agentSessionAllowsMemories = async (
  agentSession: { a2aEndpointId: string | null } | undefined,
): Promise<boolean> => {
  if (!agentSession?.a2aEndpointId) return true;
  const [endpoint] = await db
    .select({ includeMemories: a2aEndpointTable.includeMemories })
    .from(a2aEndpointTable)
    .where(eq(a2aEndpointTable.id, agentSession.a2aEndpointId))
    .limit(1);
  return endpoint?.includeMemories ?? false;
};

const endDeadRun = async (
  agentSessionId: string,
  agentSession: Parameters<typeof agentSessionRunIsLive>[0] | undefined,
): Promise<void> => {
  if (agentSession?.status !== "running" || agentSessionRunIsLive(agentSession))
    return;
  const turnId = await currentTurnId(agentSessionId);
  if (!turnId) return;
  void turnEnded({ agentSessionId, turnId, status: "failed" });
};
