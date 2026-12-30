import { AGENT_REQUIRED_MESSAGE, type TurnSubmitData } from "@platypus/schemas";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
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
import type {
  DelegatedTurn,
  Delegation,
  RunInput,
  SettledRequest,
  TurnEnding,
} from "../runs/types.ts";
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
import {
  AGENT_SESSION_BUSY_MESSAGE,
  deletedMessageIds,
  resolveTurn,
} from "./agent-session-messages.ts";
import {
  deliverUnchangedInboxEntry,
  waitingInboxRows,
} from "./agent-session-inbox.ts";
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
import {
  delegatedAuthority,
  type DelegatedAuthority,
} from "./delegated-authority.ts";
import {
  addDelegatedRequest,
  delegatedRequestState,
  removeDelegatedRequest,
} from "./delegated-inbox.ts";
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
        throw new RunInProgressError(AGENT_SESSION_BUSY_MESSAGE);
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
        ...(ownsInbox || delegatedBy
          ? {
              steering: {
                claimToken: sink.claimToken,
                delegated: delegatedBy !== undefined,
              },
            }
          : {}),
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

type TurnMessageParts = Extract<
  TurnSubmitData,
  { trigger: "submit" }
>["message"]["parts"];

type DelegatedRequest = {
  parentAgentSessionId: string;
  parentTurnId?: string;
  agentSessionId: string;
  agentId: string;
  messageId: string;
  parts: TurnMessageParts;
  toolCallId: string;
  // why: undefined for a new Session
  continues?: ContinuedRequest;
  activeLeafId: string | null;
  onClaimed?: AgentSessionSinkParams["onClaimed"];
  signal?: AbortSignal;
  events?: RunEventScope;
  onProgress?: AgentSessionWatcher["onProgress"];
};

type AcceptedRequest = Omit<
  DelegatedRequest,
  "parts" | "continues" | "activeLeafId" | "onClaimed"
>;

// why: resolves once the Turn is claimed; its limits come from stored data, so one read late from the Inbox has the same
export const startDelegatedTurn = async (
  {
    parentAgentSessionId,
    parentTurnId,
    agentSessionId,
    agentId,
    messageId,
    parts,
    toolCallId,
    continues,
    activeLeafId,
    onClaimed,
    signal,
    events,
    onProgress,
  }: DelegatedRequest,
  authority: DelegatedAuthority,
): Promise<DelegatedTurn> => {
  const { scope, includeMemories, runSource, ...chain } = authority;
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
          message: { id: messageId, role: "user", parts },
          parentId: activeLeafId,
        },
        includeMemories,
        origin: backendBaseUrl(),
        caller: "parent",
        onClaimed,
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
  void response.then(({ body }) => body?.cancel()).catch(started.reject);
  const turnId = await started.promise;
  return { agentSessionId, turnId, ended: ended.promise, cancel };
};

// why: a request read too late opens its own Turn, taken from the Inbox in the claim itself, so it is never also read by another
export const startAcceptedRequest = async (
  request: AcceptedRequest,
  authority: DelegatedAuthority,
): Promise<DelegatedTurn> => {
  const { agentSessionId, messageId, parentAgentSessionId, parentTurnId } =
    request;
  const [waiting] = await waitingInboxRows(db, agentSessionId);
  if (waiting?.id !== messageId) {
    throw new RunInProgressError(AGENT_SESSION_BUSY_MESSAGE);
  }
  const continues: ContinuedRequest = {
    parentAgentSessionId,
    parentTurnId,
    sentByThisReply: new Set(),
    accepted: true,
  };
  const { activeLeafId } = await requireContinuable(db, {
    ...continues,
    agentSessionId,
    agentId: request.agentId,
    workspaceId: authority.scope.workspaceId,
  });
  return startDelegatedTurn(
    {
      ...request,
      parts: waiting.parts as TurnMessageParts,
      continues,
      activeLeafId,
      onClaimed: async (tx) => {
        if (!(await deliverUnchangedInboxEntry(tx, waiting))) {
          throw new RunInProgressError(AGENT_SESSION_BUSY_MESSAGE);
        }
      },
    },
    authority,
  );
};

// why: how soon a waiting call looks again when nothing in this process says that the Turn it joined has ended
const LATE_REQUEST_POLL_MS = 250;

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
  const running = new Map<string, DelegatedTurn>();

  // why: a waiting call follows its own Turn, so it starts it itself and the Inbox starter leaves it alone
  const track = (turn: DelegatedTurn): DelegatedTurn => {
    if (waits) {
      running.set(turn.agentSessionId, turn);
      void turn.ended.then(() => {
        if (running.get(turn.agentSessionId) === turn) {
          running.delete(turn.agentSessionId);
        }
      });
    }
    return turn;
  };

  const settle = async (
    request: AcceptedRequest,
    workspaceId: string,
  ): Promise<SettledRequest> => {
    const { agentSessionId, messageId, signal } = request;
    const aborted = Promise.withResolvers<void>();
    signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
    for (;;) {
      if (signal?.aborted) {
        await removeDelegatedRequest(
          { agentSessionId, workspaceId },
          messageId,
        );
        signal.throwIfAborted();
      }
      const turn = running.get(agentSessionId);
      if (turn) {
        await Promise.race([turn.ended, aborted.promise]);
        continue;
      }
      const { state, isNext } = await delegatedRequestState(
        agentSessionId,
        messageId,
      );
      if (state === "delivered") return { covered: true };
      if (state !== "waiting") return { notDone: true };
      if (isNext) {
        try {
          return track(await startAcceptedRequest(request, await authorised()));
        } catch (error) {
          if (!(error instanceof RunInProgressError)) {
            await removeDelegatedRequest(
              { agentSessionId, workspaceId },
              messageId,
            );
            throw error;
          }
        }
      }
      await Promise.race([sleep(LATE_REQUEST_POLL_MS), aborted.promise]);
    }
  };

  const authorised = async (): Promise<DelegatedAuthority> => {
    const authority = await delegatedAuthority(
      parentAgentSessionId,
      parentTurnId,
    );
    // why: the claim checks the current Owner, so a parent Turn that outlived a transfer must be refused here
    if (actorUserId(authority.scope.principal) !== ownerId) {
      throw new ConflictError(WORKSPACE_TRANSFERRED_MESSAGE);
    }
    return authority;
  };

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
      const authority = await authorised();
      const { workspaceId } = authority.scope;
      const agentSessionId = continued ?? randomUUID();
      const messageId = generateMessageId();
      sentByThisReply.add(messageId);
      const request = {
        parentAgentSessionId,
        parentTurnId,
        agentSessionId,
        agentId,
        messageId,
        toolCallId,
        signal,
        events,
        onProgress,
      };
      const parts: TurnMessageParts = [{ type: "text", text }];
      if (!continued) {
        return track(
          await startDelegatedTurn(
            { ...request, parts, activeLeafId: null },
            authority,
          ),
        );
      }
      const continues = { parentAgentSessionId, parentTurnId, sentByThisReply };
      const { activeLeafId, working } = await requireContinuable(db, {
        ...continues,
        agentSessionId,
        agentId,
        workspaceId,
      });
      if (!working) {
        try {
          return track(
            await startDelegatedTurn(
              { ...request, parts, continues, activeLeafId },
              authority,
            ),
          );
        } catch (error) {
          // why: another request got there first, so this one joins it
          if (!(error instanceof RunInProgressError)) throw error;
        }
      }
      signal?.throwIfAborted();
      await addDelegatedRequest({
        continues,
        agentSessionId,
        agentId,
        workspaceId,
        ownerId,
        messageId,
        text,
        toolCallId,
      });
      return {
        agentSessionId,
        requestId: messageId,
        settled: () => settle(request, workspaceId),
      };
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
