import { AGENT_REQUIRED_MESSAGE, type TurnSubmitData } from "@platypus/schemas";
import { randomUUID } from "node:crypto";
import { createIdGenerator } from "ai";
import { eq } from "drizzle-orm";
import { ConflictError, ValidationError } from "../errors.ts";
import { resolveScoped } from "./scoped-resource.ts";
import { db } from "../index.ts";
import {
  a2aEndpoint as a2aEndpointTable,
  agentSession as agentSessionTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ownedWhere } from "./workspace-resource.ts";
import { agentRunner } from "../runs/agent-runner.ts";
import { backendBaseUrl, frontendBaseUrl } from "../base-urls.ts";
import {
  AgentSessionSink,
  type AgentSessionSinkParams,
  type AgentSessionWatcher,
} from "../runs/sinks/agent-session-sink.ts";
import type { RunEventScope } from "../runs/run-events.ts";
import type { Delegation, RunInput, TurnEnding } from "../runs/types.ts";
import { triggerTimeouts } from "../runs/trigger-timeouts.ts";
import { turnTimeouts } from "../runs/turn-timeouts.ts";
import { actorUserId, rootPrincipalOf, type WorkspaceScope } from "../scope.ts";
import {
  findPreviousAgentSession,
  MEMORY_RECAP_LIMIT,
  parseMemorySnapshot,
  resolveMemoryPin,
  retrieveMemorySnapshot,
  retrieveSessionRecapExcerpt,
  retrieveUserFacts,
  serializeMemorySnapshot,
  type MemorySnapshot,
} from "./memory-retrieval.ts";
import { waitForRecapClaimToEnd } from "./memory-recap-claim.ts";
import { RunInProgressError, runRegistry } from "../runs/run-registry.ts";
import { seedUserInvokedSkill } from "./slash-command.ts";
import { loadAgentSessionSummaries } from "./agent-session-summary.ts";
import { deletedMessageIds, resolveTurn } from "./agent-session-messages.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import { isA2aAgentSession } from "./a2a-task-state.ts";
import {
  endDeadRun,
  WORKSPACE_TRANSFERRED_MESSAGE,
} from "./agent-session-run-lifecycle.ts";
import {
  withCausation,
  withOriginatingTrigger,
  withRunSource,
  type RunSource,
} from "../event-causation.ts";
import { delegatedAuthority } from "./delegated-authority.ts";
import {
  CONTINUE_REFUSALS,
  requireContinuable,
  type ContinuedRequest,
} from "./continue-delegated.ts";
import {
  refuseAgentSessionAgentState,
  refuseUnwritableAgentSession,
  requireAgentSessionAgent,
  type AgentSessionCaller,
} from "./agent-session-write-guard.ts";

export type AutomaticTurnRequest = {
  trigger: "automatic";
  agentId?: string;
  parentId: string | null;
};

type StartTurnRequest = TurnSubmitData | AutomaticTurnRequest;

type StartTurnParams = {
  scope: WorkspaceScope;
  agentSessionId: string;
  request: StartTurnRequest;
  includeMemories: boolean;
  origin: string;
  caller: AgentSessionCaller;
  newAgentSession?: Extract<
    AgentSessionSinkParams["newAgentSession"],
    { a2aEndpointId: string } | { parentAgentSessionId: string }
  >;
  // why: only a parent Agent asks with these
  delegatedBy?: {
    parentTurnId?: string;
    parentToolCallId: string;
    runSource: RunSource;
    events?: RunEventScope;
    watcher: AgentSessionWatcher;
    continues?: ContinuedRequest;
    signal?: AbortSignal;
  };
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
    delegatedBy,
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
  if (delegatedBy?.continues && !existing) {
    throw new ConflictError(CONTINUE_REFUSALS.unknown);
  }
  if (existing) {
    const storedAgentId = existing.agentId;
    const storedAgent = storedAgentId
      ? await resolveScoped(db, "agent", storedAgentId, {
          orgId: scope.orgId,
          workspaceId: scope.workspaceId,
        })
      : null;
    if (storedAgentId && !storedAgent) {
      if (delegatedBy?.continues) {
        throw new ConflictError(CONTINUE_REFUSALS.unusable);
      }
      await refuseAgentSessionAgentState(
        db,
        { agentId: storedAgentId },
        scope.workspaceId,
      );
    }
    // why: the check of a continued Session has already said this parent delegated it, and the claim asks again
    if (!delegatedBy?.continues) refuseUnwritableAgentSession(existing, caller);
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

  const resolvedRequest: StartTurnRequest & { agentId: string } = {
    ...request,
    agentId,
  };
  const runRequest = {
    agentId,
    ...(request.trigger === "automatic" ? { automatic: true as const } : {}),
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
    throw cancelledBeforeStart(params);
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
    // why: a delegated task gets the User facts, never recaps of other Sessions
    if (delegatedBy) {
      const facts = await retrieveUserFacts(scope.workspaceId);
      return serializeMemorySnapshot({ facts, recaps: [] });
    }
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
  const messages = delegatedBy
    ? turn.messages
    : await seedUserInvokedSkill({
        messages: turn.messages,
        orgId: scope.orgId,
        workspaceId: scope.workspaceId,
        agentId,
      });

  const agentSessionSummaries = await loadAgentSessionSummaries(agentSessionId);
  checkCancelled();

  const turnId = turn.turnId;
  // why: a new Session is only ever created as an A2A or delegated one; anything else is own
  const ownsInbox =
    existingAgentSession[0] !== undefined
      ? isOwnInboxSession(existingAgentSession[0])
      : newAgentSession === undefined;
  // why: an automatic reply answers no message, also once its approvals are answered
  const answersNoMessage =
    request.trigger === "automatic" ||
    (request.trigger === "respond-to-approvals" &&
      turn.messages.at(-1)?.metadata?.automatic === true);
  const input: RunInput = {
    runId: agentSessionId,
    turnId,
    request: runRequest,
    messages,
    agentSessionSummaries,
    memorySnapshot,
    includeMemories,
  };
  const sink = new AgentSessionSink({
    orgId: scope.orgId,
    workspaceId: scope.workspaceId,
    ownerId: actorUserId(scope.principal),
    message: turn.message,
    parentId: turn.parentId,
    answered: turn.answered,
    newAgentSession,
    continues: delegatedBy?.continues,
    agentId,
    turnId,
    turnOrigin: {
      automatic: request.trigger === "automatic",
      messageId: answersNoMessage ? null : (turnId ?? null),
      parentTurnId: delegatedBy?.parentTurnId,
      parentToolCallId: delegatedBy?.parentToolCallId,
    },
    watcher: delegatedBy?.watcher,
    onClaimed: async (tx, claimed) => {
      // why: another request ran and ended since the history was read, so this one would leave it out
      if (delegatedBy?.continues && claimed.activeLeafId !== turn.parentId) {
        throw new ConflictError(CONTINUE_REFUSALS.busy);
      }
      // why: the history was read before the claim; from here the Session's lock refuses deletes
      const deleted = await deletedMessageIds(tx, agentSessionId);
      if (
        (request.trigger === "regenerate-message" ||
          request.trigger === "respond-to-approvals") &&
        turn.parentId !== null &&
        deleted.has(turn.parentId)
      ) {
        throw new ConflictError("This message is no longer in the Session");
      }
      // why: in place, because the runner and the sink already hold this array
      const kept = messages.filter((message) => !deleted.has(message.id));
      messages.splice(0, messages.length, ...kept);
      await onClaimed?.(tx, claimed);
    },
    onRelease,
    flushIntervalMs,
  });

  const source: RunSource = delegatedBy?.runSource ?? {
    kind: "agentSession",
    agentSessionId,
  };
  return await withRunSource(source, () =>
    agentRunner.stream({
      scope,
      input,
      sink,
      options: {
        origin,
        frontendUrl: frontendBaseUrl(),
        timeouts:
          rootPrincipalOf(scope.principal).kind === "trigger"
            ? triggerTimeouts()
            : turnTimeouts(),
        ...(ownsInbox ? { steering: { claimToken: sink.claimToken } } : {}),
        ...(delegatedBy
          ? { events: delegatedBy.events }
          : {
              delegation: delegationFrom({
                parentAgentSessionId: agentSessionId,
                // why: an A2A Session keeps no Turn record to name
                parentTurnId: ownsInbox ? sink.claimToken : undefined,
                ownerId: actorUserId(scope.principal),
                waits: !ownsInbox,
              }),
            }),
        assertNotCancelled: checkCancelled,
      },
    }),
  );
};

// why: a delegated Session's id reaches the User through the parent's Tool error, so it is left out there
const cancelledBeforeStart = ({
  agentSessionId,
  delegatedBy,
}: StartTurnParams) =>
  new ConflictError(
    delegatedBy
      ? "The task was stopped before it started"
      : `Run '${agentSessionId}' cancelled`,
  );

export const startTurn = async (params: StartTurnParams): Promise<Response> => {
  const pendingCancel = new AbortController();
  const cancel = () => pendingCancel.abort(cancelledBeforeStart(params));
  params.delegatedBy?.signal?.addEventListener("abort", cancel, { once: true });
  const release = runRegistry.onCancel(
    params.agentSessionId,
    params.scope.workspaceId,
    cancel,
  );
  try {
    return await startTurnInner(params, pendingCancel);
  } finally {
    release();
  }
};

const generateMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export const delegationFrom = ({
  parentAgentSessionId,
  parentTurnId,
  ownerId,
  waits,
}: {
  parentAgentSessionId: string;
  parentTurnId?: string;
  ownerId: string;
  waits: boolean;
}): Delegation => {
  const sentByThisReply = new Set<string>();
  return {
    waits,
    start: async ({
      agentId,
      text,
      toolCallId,
      continues: continued,
      signal,
      events,
      onProgress,
    }) => {
      const { scope, includeMemories, runSource, ...chain } =
        await delegatedAuthority(parentAgentSessionId, parentTurnId);
      // why: the claim checks the current Owner, so a parent Turn that outlived a transfer must be refused here
      if (actorUserId(scope.principal) !== ownerId) {
        throw new ConflictError(WORKSPACE_TRANSFERRED_MESSAGE);
      }
      const agentSessionId = continued ?? randomUUID();
      const messageId = generateMessageId();
      sentByThisReply.add(messageId);
      const continues = continued
        ? { parentAgentSessionId, parentTurnId, sentByThisReply }
        : undefined;
      const { activeLeafId } = continues
        ? await requireContinuable(db, {
            ...continues,
            agentSessionId,
            agentId,
            workspaceId: scope.workspaceId,
          })
        : { activeLeafId: null };
      const starting = new AbortController();
      // why: names this Turn, because another request to the same Session may run before or after it
      const cancel = () => {
        starting.abort();
        runRegistry.cancel(agentSessionId, { turnId: messageId });
      };
      // why: no await from here until startTurn listens for a cancel, or one could be missed
      signal?.throwIfAborted();
      signal?.addEventListener("abort", cancel, { once: true });
      const started = Promise.withResolvers<string>();
      const ended = Promise.withResolvers<TurnEnding>();
      const response = withCausation(chain.causingAgentIds, () =>
        withOriginatingTrigger(chain.originatingTriggerId, () =>
          startTurn({
            scope,
            agentSessionId,
            request: {
              trigger: "submit",
              agentId,
              message: {
                id: messageId,
                role: "user",
                parts: [{ type: "text", text }],
              },
              parentId: activeLeafId,
            },
            includeMemories,
            origin: backendBaseUrl(),
            caller: "parent",
            ...(continues
              ? {}
              : { newAgentSession: { agentId, parentAgentSessionId } }),
            delegatedBy: {
              continues,
              signal: starting.signal,
              parentTurnId,
              parentToolCallId: toolCallId,
              runSource,
              events,
              watcher: {
                onStarted: started.resolve,
                onProgress,
                onEnded: ended.resolve,
              },
            },
          }),
        ),
      );
      // why: a failure after the claim ends the Session, which tells the parent; only an earlier one rejects here
      void response
        .then(({ body }) => body?.cancel())
        .catch((error: unknown) =>
          started.reject(
            error instanceof RunInProgressError
              ? new ConflictError(CONTINUE_REFUSALS.busy)
              : error,
          ),
        );
      const turnId = await started.promise;
      return { agentSessionId, turnId, ended: ended.promise, cancel };
    },
  };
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
