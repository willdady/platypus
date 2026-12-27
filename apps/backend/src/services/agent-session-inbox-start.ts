import type { TurnSubmitData } from "@platypus/schemas";
import { and, eq } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
  user as userTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ConflictError, isUniqueViolation } from "../errors.ts";
import { logger } from "../logger.ts";
import { backendBaseUrl } from "../base-urls.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { runRegistry } from "../runs/run-registry.ts";
import type { PlatypusUIMessage } from "../types.ts";
import {
  deliverUnchangedInboxEntry,
  waitingInboxRows,
  type InboxRow,
} from "./agent-session-inbox.ts";
import { awaitsApproval, loadActivePath } from "./agent-session-messages.ts";
import { automaticTurnMayStart } from "./automatic-replies.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import {
  markInboxEntriesDelivered,
  savedSteeringEntryIds,
} from "./steering-message.ts";
import { startTurn, type AutomaticTurnRequest } from "./turn-start.ts";

const MAX_CLAIM_RETRIES = 10;

// why: roll back and re-read the Inbox when it or the leaf moved before the claim
class InboxClaimRetryError extends ConflictError {}

export type StartNextInboxOutcome =
  "started" | "none" | "live" | "approval" | "busy" | "failed";

type InboxSession = NonNullable<Awaited<ReturnType<typeof loadInboxSession>>>;

type NextTurn = {
  request: TurnSubmitData | AutomaticTurnRequest;
  // why: false when what this Turn answers changed before the claim
  claim: (tx: Tx) => Promise<boolean>;
};

const loadInboxSession = async (
  agentSessionId: string,
  workspaceId: string,
) => {
  const [row] = await db
    .select({
      id: agentSessionTable.id,
      agentId: agentSessionTable.agentId,
      activeLeafId: agentSessionTable.activeLeafId,
      status: agentSessionTable.status,
      lastTurnAt: agentSessionTable.lastTurnAt,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
      triggerRunId: agentSessionTable.triggerRunId,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
      organizationId: workspaceTable.organizationId,
      ownerId: workspaceTable.ownerId,
      ownerName: userTable.name,
    })
    .from(agentSessionTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, agentSessionTable.workspaceId),
    )
    .innerJoin(userTable, eq(userTable.id, workspaceTable.ownerId))
    .where(
      and(
        eq(agentSessionTable.id, agentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row;
};

const alreadyInSession = async (entry: InboxRow): Promise<boolean> => {
  const { agentSessionId, id } = entry;
  const [message] = await db
    .select({ id: agentSessionMessageTable.id })
    .from(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        eq(agentSessionMessageTable.id, id),
      ),
    )
    .limit(1);
  if (message) return true;
  const saved = await savedSteeringEntryIds({
    database: db,
    agentSessionId,
    ids: [id],
  });
  return saved.has(id);
};

const userTurn = (session: InboxSession, entry: InboxRow): NextTurn => {
  type SubmitParts = Extract<
    TurnSubmitData,
    { trigger: "submit" }
  >["message"]["parts"];
  return {
    request: {
      trigger: "submit",
      agentId: session.agentId,
      message: {
        id: entry.id,
        role: "user",
        parts: entry.parts as unknown as SubmitParts,
      },
      parentId: session.activeLeafId ?? null,
      search: entry.search,
    },
    claim: (tx) => deliverUnchangedInboxEntry(tx, entry),
  };
};

const automaticTurn = (
  session: InboxSession,
  messages: readonly PlatypusUIMessage[],
  waiting: readonly InboxRow[],
): NextTurn | undefined => {
  if (!automaticTurnMayStart({ session, messages, waiting })) return undefined;
  return {
    request: {
      trigger: "automatic",
      agentId: session.agentId,
      parentId: session.activeLeafId ?? null,
      search: false,
    },
    // why: a User message saved meanwhile wins this Turn and takes the results with it
    claim: async (tx) => {
      const [waitingUser] = await tx
        .select({ id: agentSessionInboxTable.id })
        .from(agentSessionInboxTable)
        .where(
          and(
            eq(agentSessionInboxTable.agentSessionId, session.id),
            eq(agentSessionInboxTable.kind, "user"),
            eq(agentSessionInboxTable.state, "waiting"),
          ),
        )
        .limit(1);
      return !waitingUser;
    },
  };
};

const startClaimedTurn = async (
  session: InboxSession,
  workspaceId: string,
  turn: NextTurn,
): Promise<void> => {
  const agentSessionId = session.id;
  const response = await startTurn({
    scope: {
      principal: {
        kind: "user",
        userId: session.ownerId,
        name: session.ownerName,
      },
      orgId: session.organizationId,
      workspaceId,
      isWorkspaceOwner: true,
    },
    agentSessionId,
    request: turn.request,
    includeMemories: true,
    origin: backendBaseUrl(),
    caller: "owner",
    flushIntervalMs: 1_000,
    onClaimed: async (tx, claimed) => {
      if (
        (claimed.activeLeafId ?? null) !== (session.activeLeafId ?? null) ||
        !(await turn.claim(tx))
      ) {
        throw new InboxClaimRetryError();
      }
    },
  });
  void response.body?.cancel().catch((error: unknown) => {
    logger.warn(
      { agentSessionId, error },
      "Failed to cancel an Inbox Turn's unread response stream",
    );
  });
};

const startNextTurn = async (
  agentSessionId: string,
  workspaceId: string,
): Promise<StartNextInboxOutcome> => {
  let claimAttempts = 0;
  while (claimAttempts < MAX_CLAIM_RETRIES) {
    if (runRegistry.stopping) return "none";
    const session = await loadInboxSession(agentSessionId, workspaceId);
    if (!session || !isOwnInboxSession(session)) return "none";
    if (agentSessionRunIsLive(session)) return "live";

    const waiting = await waitingInboxRows(db, agentSessionId);
    if (waiting.length === 0) return "none";
    const entry = waiting.find((row) => row.kind === "user");
    if (entry && (await alreadyInSession(entry))) {
      await markInboxEntriesDelivered({
        database: db,
        agentSessionId,
        ids: [entry.id],
      });
      continue;
    }

    const { messages } = await loadActivePath(
      agentSessionId,
      session.activeLeafId,
    );
    const last = messages.at(-1);
    if (last && awaitsApproval(last)) return "approval";

    const turn = entry
      ? userTurn(session, entry)
      : automaticTurn(session, messages, waiting);
    if (!turn) return "none";

    try {
      await startClaimedTurn(session, workspaceId, turn);
      return "started";
    } catch (error) {
      // why: a unique violation means another instance wrote this entry's message first; retry re-reads
      if (error instanceof InboxClaimRetryError || isUniqueViolation(error)) {
        claimAttempts += 1;
        continue;
      }
      if (error instanceof ConflictError) return "busy";
      logger.error(
        {
          agentSessionId,
          ...(entry ? { inboxEntryId: entry.id } : {}),
          errorName: error instanceof Error ? error.name : typeof error,
        },
        entry
          ? "Failed to start the next Turn from the Inbox"
          : "Failed to start an automatic Turn from the Inbox",
      );
      return "failed";
    }
  }
  logger.warn(
    { agentSessionId },
    "Gave up starting the next Turn from the Inbox after repeated retries",
  );
  return "busy";
};

export const startNextTurnFromInbox = async ({
  agentSessionId,
  workspaceId,
}: {
  agentSessionId: string;
  workspaceId: string;
}): Promise<StartNextInboxOutcome> => {
  try {
    return await startNextTurn(agentSessionId, workspaceId);
  } catch (error) {
    logger.error(
      {
        agentSessionId,
        errorName: error instanceof Error ? error.name : typeof error,
      },
      "Failed to start the next Turn from the Inbox",
    );
    return "failed";
  }
};
