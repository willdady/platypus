import { validateUIMessages } from "ai";
import {
  sandboxUploadSchema,
  type AgentSessionInboxDelivery,
  type TurnSubmitData,
} from "@platypus/schemas";
import { and, asc, eq, max } from "drizzle-orm";
import { db, type Executor, type Tx } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
  user as userTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  isUniqueViolation,
} from "../errors.ts";
import { logger } from "../logger.ts";
import { backendBaseUrl } from "../base-urls.ts";
import {
  resolvableStorageKeyFromUrl,
  storageReferenceUrl,
} from "../storage/file-reference.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { extractFiles } from "../storage/utils.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { startTurn, type AutomaticTurnRequest } from "./turn-start.ts";
import { automaticTurnMayStart } from "./automatic-replies.ts";
import {
  drizzleTurnQueries,
  validateTurnAttachments,
} from "./turn-execution.ts";
import { awaitsApproval, loadActivePath } from "./agent-session-messages.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import {
  deleteUnreferencedStoredFileKeys,
  partsHaveDataUrl,
  storedFileKeysFromParts,
} from "./agent-session-inbox-files.ts";
import {
  markInboxEntriesDelivered,
  savedSteeringEntryIds,
} from "./steering-message.ts";
import type { PlatypusUIMessage } from "../types.ts";
import type { WorkspaceScope } from "../scope.ts";
import { errorMessage } from "../utils/error-message.ts";

type InboxRow = typeof agentSessionInboxTable.$inferSelect;
export type InboxEntry = Omit<InboxRow, "takenBy">;

export type InboxWriteScope = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  agentId: string;
};

export const INBOX_ENTRY_NOT_WAITING_MESSAGE =
  "This Inbox entry is no longer waiting";

// why: roll back and re-read the entry when it or the leaf moved before the claim
class InboxClaimRetryError extends ConflictError {}

export const toInboxEntry = ({
  takenBy: _takenBy,
  ...row
}: InboxRow): InboxEntry => row;

const deliveryRank = (row: { delivery: AgentSessionInboxDelivery | null }) =>
  row.delivery === "steer" ? 0 : row.delivery === "queue" ? 1 : 2;

export const orderInboxRows = <
  T extends {
    delivery: AgentSessionInboxDelivery | null;
    position: number;
    id: string;
  },
>(
  rows: T[],
): T[] =>
  [...rows].sort(
    (left, right) =>
      deliveryRank(left) - deliveryRank(right) ||
      left.position - right.position ||
      left.id.localeCompare(right.id),
  );

const orderedWaiting = async (
  database: Executor,
  agentSessionId: string,
): Promise<InboxRow[]> => {
  const rows = await database
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    )
    .orderBy(asc(agentSessionInboxTable.position));
  return orderInboxRows(rows);
};

export const listWaitingInboxEntries = async (
  agentSessionId: string,
): Promise<InboxEntry[]> =>
  (await orderedWaiting(db, agentSessionId)).map(toInboxEntry);

const validateInboxParts = async (
  scope: InboxWriteScope,
  id: string,
  parts: unknown,
): Promise<PlatypusUIMessage> => {
  let message: PlatypusUIMessage | undefined;
  try {
    [message] = await validateUIMessages<PlatypusUIMessage>({
      messages: [{ id, role: "user", parts } as PlatypusUIMessage],
      dataSchemas: { "sandbox-upload": sandboxUploadSchema },
    });
  } catch (error) {
    throw new ValidationError(errorMessage(error));
  }
  if (!message) throw new Error("validateUIMessages returned no message");

  await validateTurnAttachments(
    {
      request: { agentId: scope.agentId },
      messages: [message],
      orgId: scope.orgId,
      workspaceId: scope.workspaceId,
      sessionId: scope.agentSessionId,
    },
    drizzleTurnQueries,
  );
  return message;
};

const restoreOwnStoredFileUrls = (
  scope: InboxWriteScope,
  parts: PlatypusUIMessage["parts"],
): PlatypusUIMessage["parts"] => {
  const prefix = agentSessionStorageKeyPrefix(scope);
  const origin = backendBaseUrl();
  return parts.map((part) => {
    if (part.type !== "file" || typeof part.url !== "string") return part;
    const resolved = resolvableStorageKeyFromUrl(part.url, origin);
    if (!resolved?.valid || !resolved.key.startsWith(prefix)) return part;
    return { ...part, url: storageReferenceUrl(resolved.key) };
  });
};

const storeParts = async (
  scope: InboxWriteScope,
  message: PlatypusUIMessage,
): Promise<PlatypusUIMessage["parts"]> => {
  const [stored] = await extractFiles(
    [
      {
        ...message,
        parts: restoreOwnStoredFileUrls(scope, message.parts),
      },
    ],
    {
      orgId: scope.orgId,
      workspaceId: scope.workspaceId,
      agentSessionId: scope.agentSessionId,
    },
  );
  if (!stored) throw new Error("extractFiles returned no message");
  if (partsHaveDataUrl(stored.parts)) {
    await deleteUnreferencedStoredFileKeys({
      scope,
      keys: storedFileKeysFromParts(stored.parts),
    });
    throw new ValidationError("The attached file could not be stored.");
  }
  return stored.parts;
};

const storedFor = async (
  scope: InboxWriteScope,
  id: string,
  parts: unknown,
): Promise<PlatypusUIMessage["parts"]> => {
  const message = await validateInboxParts(scope, id, parts);
  return storeParts(scope, message);
};

const entryIsTaken = async (
  database: Executor | Tx,
  row: InboxRow,
  workspaceId: string,
): Promise<boolean> => {
  if (row.takenBy === null) return false;
  const [session] = await database
    .select({
      runClaim: agentSessionTable.runClaim,
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.id, row.agentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return (
    !!session &&
    session.runClaim !== null &&
    session.runClaim === row.takenBy &&
    agentSessionRunIsLive(session)
  );
};

const refuseUneditable = async (
  database: Executor | Tx,
  row: InboxRow,
  workspaceId: string,
): Promise<void> => {
  if (
    row.state !== "waiting" ||
    (await entryIsTaken(database, row, workspaceId))
  ) {
    throw new ConflictError(INBOX_ENTRY_NOT_WAITING_MESSAGE);
  }
};

const lockInboxRow = async (
  tx: Tx,
  agentSessionId: string,
  id: string,
): Promise<InboxRow> => {
  const [row] = await tx
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        eq(agentSessionInboxTable.id, id),
        eq(agentSessionInboxTable.kind, "user"),
      ),
    )
    .for("update")
    .limit(1);
  if (!row) throw new NotFoundError("Inbox entry not found");
  return row;
};

const setWaitingEntry = async (
  database: Executor | Tx,
  agentSessionId: string,
  id: string,
  values: Partial<
    Pick<
      typeof agentSessionInboxTable.$inferInsert,
      "parts" | "delivery" | "state" | "updatedAt"
    >
  >,
): Promise<InboxRow | undefined> => {
  const [updated] = await database
    .update(agentSessionInboxTable)
    .set(values)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        eq(agentSessionInboxTable.id, id),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    )
    .returning();
  return updated;
};

const refuseRemovedInboxEntry = (row: InboxRow): void => {
  if (row.state === "removed") {
    throw new ConflictError("This Inbox entry was removed");
  }
};

export const createInboxEntry = async (
  scope: InboxWriteScope,
  input: {
    id: string;
    parts: unknown;
    delivery: AgentSessionInboxDelivery;
    search?: boolean;
  },
): Promise<{ entry: InboxEntry; created: boolean }> => {
  const [existingBefore] = await db
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, scope.agentSessionId),
        eq(agentSessionInboxTable.id, input.id),
      ),
    )
    .limit(1);
  if (existingBefore) {
    refuseRemovedInboxEntry(existingBefore);
    return { entry: toInboxEntry(existingBefore), created: false };
  }

  const storedParts = await storedFor(scope, input.id, input.parts);
  const storedKeys = storedFileKeysFromParts(storedParts);

  try {
    const outcome = await db.transaction(async (tx) => {
      const [session] = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(
          and(
            eq(agentSessionTable.id, scope.agentSessionId),
            eq(agentSessionTable.workspaceId, scope.workspaceId),
          ),
        )
        .for("update")
        .limit(1);
      if (!session) throw new NotFoundError("Session not found");

      const [existing] = await tx
        .select()
        .from(agentSessionInboxTable)
        .where(
          and(
            eq(agentSessionInboxTable.agentSessionId, scope.agentSessionId),
            eq(agentSessionInboxTable.id, input.id),
          ),
        )
        .limit(1);
      if (existing) {
        refuseRemovedInboxEntry(existing);
        return { row: existing, created: false };
      }

      const [existingMessage] = await tx
        .select({ id: agentSessionMessageTable.id })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.agentSessionId, scope.agentSessionId),
            eq(agentSessionMessageTable.id, input.id),
          ),
        )
        .limit(1);
      if (existingMessage) {
        throw new ConflictError(
          "A message with this id already exists in this Session",
        );
      }

      const [highest] = await tx
        .select({ position: max(agentSessionInboxTable.position) })
        .from(agentSessionInboxTable)
        .where(eq(agentSessionInboxTable.agentSessionId, scope.agentSessionId));
      const now = new Date();
      const [row] = await tx
        .insert(agentSessionInboxTable)
        .values({
          agentSessionId: scope.agentSessionId,
          id: input.id,
          position: (highest?.position ?? 0) + 1,
          kind: "user",
          delivery: input.delivery,
          parts: storedParts,
          search: input.search ?? false,
          state: "waiting",
          takenBy: null,
          taskAgentSessionId: null,
          taskOutcome: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error("Inbox insert returned no row");
      return { row, created: true };
    });

    if (!outcome.created) {
      await deleteUnreferencedStoredFileKeys({ scope, keys: storedKeys });
    } else {
      // why: only after the entry's transaction commits does the next Turn look at it
      void startNextTurnFromInbox({
        agentSessionId: scope.agentSessionId,
        workspaceId: scope.workspaceId,
      });
    }
    return { entry: toInboxEntry(outcome.row), created: outcome.created };
  } catch (error) {
    await deleteUnreferencedStoredFileKeys({ scope, keys: storedKeys });
    throw error;
  }
};

export const updateInboxEntry = async (
  scope: InboxWriteScope,
  id: string,
  input: { parts?: unknown; delivery?: AgentSessionInboxDelivery },
): Promise<InboxEntry> => {
  const newParts =
    input.parts !== undefined
      ? await storedFor(scope, id, input.parts)
      : undefined;
  const newKeys = newParts ? storedFileKeysFromParts(newParts) : [];

  try {
    const outcome = await db.transaction(async (tx) => {
      const row = await lockInboxRow(tx, scope.agentSessionId, id);
      await refuseUneditable(tx, row, scope.workspaceId);

      const updated = await setWaitingEntry(tx, scope.agentSessionId, id, {
        ...(newParts !== undefined ? { parts: newParts } : {}),
        ...(input.delivery !== undefined ? { delivery: input.delivery } : {}),
        updatedAt: new Date(),
      });
      if (!updated) throw new ConflictError(INBOX_ENTRY_NOT_WAITING_MESSAGE);
      return { before: row, after: updated };
    });

    if (newParts !== undefined) {
      await deleteUnreferencedStoredFileKeys({
        scope,
        keys: storedFileKeysFromParts(outcome.before.parts),
      });
    }
    return toInboxEntry(outcome.after);
  } catch (error) {
    if (newKeys.length > 0) {
      await deleteUnreferencedStoredFileKeys({ scope, keys: newKeys });
    }
    throw error;
  }
};

export const removeInboxEntry = async (
  scope: InboxWriteScope,
  id: string,
): Promise<void> => {
  const removed = await db.transaction(async (tx) => {
    const row = await lockInboxRow(tx, scope.agentSessionId, id);
    await refuseUneditable(tx, row, scope.workspaceId);

    const updated = await setWaitingEntry(tx, scope.agentSessionId, id, {
      state: "removed",
      updatedAt: new Date(),
    });
    if (!updated) throw new ConflictError(INBOX_ENTRY_NOT_WAITING_MESSAGE);
    return updated;
  });

  await deleteUnreferencedStoredFileKeys({
    scope,
    keys: storedFileKeysFromParts(removed.parts),
    ignoreEntryIds: new Set([removed.id]),
  });
};

export const markWaitingInboxRemovedForSession = async (
  agentSessionId: string,
): Promise<InboxRow[]> => {
  const updated = await db
    .update(agentSessionInboxTable)
    .set({ state: "removed", updatedAt: new Date() })
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        eq(agentSessionInboxTable.kind, "user"),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    )
    .returning();
  return orderInboxRows(updated);
};

const discardResponse = (response: Response, agentSessionId: string): void => {
  const body = response.body;
  if (!body) return;
  void body.cancel().catch((error: unknown) => {
    logger.warn(
      { agentSessionId, error },
      "Failed to cancel an Inbox Turn's unread response stream",
    );
  });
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

const MAX_CLAIM_RETRIES = 10;

export type StartNextInboxOutcome =
  "started" | "none" | "live" | "approval" | "busy" | "failed";

const startNextTurnFromInboxInner = async ({
  agentSessionId,
  workspaceId,
}: {
  agentSessionId: string;
  workspaceId: string;
}): Promise<StartNextInboxOutcome> => {
  let claimAttempts = 0;
  while (claimAttempts < MAX_CLAIM_RETRIES) {
    if (runRegistry.stopping) return "none";
    const session = await loadInboxSession(agentSessionId, workspaceId);
    if (!session || !isOwnInboxSession(session)) return "none";
    if (agentSessionRunIsLive(session)) return "live";

    const waiting = await orderedWaiting(db, agentSessionId);
    const entries = waiting.filter((entry) => entry.kind === "user");
    const entry = entries[0];
    if (!entry) {
      const waitingResults = waiting.filter(
        (result) => result.kind === "task_result",
      );
      if (waitingResults.length === 0) return "none";

      const { messages } = await loadActivePath(
        agentSessionId,
        session.activeLeafId,
      );
      const last = messages.at(-1);
      if (last && awaitsApproval(last)) return "approval";
      if (
        !automaticTurnMayStart({
          session,
          messages,
          waiting: waitingResults,
        })
      ) {
        return "none";
      }

      const expectedActiveLeafId = session.activeLeafId ?? null;
      const scope: WorkspaceScope = {
        principal: {
          kind: "user",
          userId: session.ownerId,
          name: session.ownerName,
        },
        orgId: session.organizationId,
        workspaceId,
        isWorkspaceOwner: true,
      };
      const request: AutomaticTurnRequest = {
        trigger: "automatic",
        agentId: session.agentId,
        parentId: expectedActiveLeafId,
        search: false,
      };
      try {
        const response = await startTurn({
          scope,
          agentSessionId,
          request,
          includeMemories: true,
          origin: backendBaseUrl(),
          caller: "owner",
          flushIntervalMs: 1_000,
          onClaimed: async (tx, claimed) => {
            if ((claimed.activeLeafId ?? null) !== expectedActiveLeafId) {
              throw new InboxClaimRetryError();
            }
            // why: a User message saved meanwhile wins this Turn and takes the results with it
            const [waitingUser] = await tx
              .select({ id: agentSessionInboxTable.id })
              .from(agentSessionInboxTable)
              .where(
                and(
                  eq(agentSessionInboxTable.agentSessionId, agentSessionId),
                  eq(agentSessionInboxTable.kind, "user"),
                  eq(agentSessionInboxTable.state, "waiting"),
                ),
              )
              .limit(1);
            if (waitingUser) throw new InboxClaimRetryError();
          },
        });
        discardResponse(response, agentSessionId);
        return "started";
      } catch (error) {
        if (error instanceof InboxClaimRetryError) {
          claimAttempts += 1;
          continue;
        }
        if (isUniqueViolation(error)) {
          claimAttempts += 1;
          continue;
        }
        if (error instanceof ConflictError) return "busy";
        logger.error(
          {
            agentSessionId,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          "Failed to start an automatic Turn from the Inbox",
        );
        return "failed";
      }
    }

    const [existingMessage] = await db
      .select({ id: agentSessionMessageTable.id })
      .from(agentSessionMessageTable)
      .where(
        and(
          eq(agentSessionMessageTable.agentSessionId, agentSessionId),
          eq(agentSessionMessageTable.id, entry.id),
        ),
      )
      .limit(1);
    const savedSteering = existingMessage
      ? new Set([entry.id])
      : await savedSteeringEntryIds({
          database: db,
          agentSessionId,
          ids: [entry.id],
        });
    if (savedSteering.has(entry.id)) {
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

    const expectedActiveLeafId = session.activeLeafId ?? null;
    const scope: WorkspaceScope = {
      principal: {
        kind: "user",
        userId: session.ownerId,
        name: session.ownerName,
      },
      orgId: session.organizationId,
      workspaceId,
      isWorkspaceOwner: true,
    };
    type SubmitParts = Extract<
      TurnSubmitData,
      { trigger: "submit" }
    >["message"]["parts"];
    const request: TurnSubmitData = {
      trigger: "submit",
      agentId: session.agentId,
      message: {
        id: entry.id,
        role: "user",
        parts: entry.parts as unknown as SubmitParts,
      },
      parentId: expectedActiveLeafId,
      search: entry.search,
    };

    try {
      const response = await startTurn({
        scope,
        agentSessionId,
        request,
        includeMemories: true,
        origin: backendBaseUrl(),
        caller: "owner",
        flushIntervalMs: 1_000,
        onClaimed: async (tx, claimed) => {
          if ((claimed.activeLeafId ?? null) !== expectedActiveLeafId) {
            throw new InboxClaimRetryError();
          }
          const [current] = await tx
            .select({
              state: agentSessionInboxTable.state,
              delivery: agentSessionInboxTable.delivery,
              parts: agentSessionInboxTable.parts,
            })
            .from(agentSessionInboxTable)
            .where(
              and(
                eq(agentSessionInboxTable.agentSessionId, agentSessionId),
                eq(agentSessionInboxTable.id, entry.id),
              ),
            )
            .for("update")
            .limit(1);
          if (
            current?.state !== "waiting" ||
            current.delivery !== entry.delivery ||
            JSON.stringify(current.parts) !== JSON.stringify(entry.parts)
          ) {
            throw new InboxClaimRetryError();
          }
          const updated = await setWaitingEntry(tx, agentSessionId, entry.id, {
            state: "delivered",
            updatedAt: new Date(),
          });
          if (!updated) throw new InboxClaimRetryError();
        },
      });
      discardResponse(response, agentSessionId);
      return "started";
    } catch (error) {
      if (error instanceof InboxClaimRetryError) {
        claimAttempts += 1;
        continue;
      }
      // why: another instance wrote this entry's message first; retry re-reads
      if (isUniqueViolation(error)) {
        claimAttempts += 1;
        continue;
      }
      if (error instanceof ConflictError) return "busy";
      logger.error(
        {
          agentSessionId,
          inboxEntryId: entry.id,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        "Failed to start the next Turn from the Inbox",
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
    return await startNextTurnFromInboxInner({ agentSessionId, workspaceId });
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

export const startWaitingInboxTurns = async (): Promise<void> => {
  if (runRegistry.stopping) return;
  const sessions = await db
    .selectDistinct({
      agentSessionId: agentSessionInboxTable.agentSessionId,
      workspaceId: agentSessionTable.workspaceId,
    })
    .from(agentSessionInboxTable)
    .innerJoin(
      agentSessionTable,
      eq(agentSessionTable.id, agentSessionInboxTable.agentSessionId),
    )
    .where(eq(agentSessionInboxTable.state, "waiting"));

  const results = await Promise.allSettled(
    sessions.map(({ agentSessionId, workspaceId }) =>
      startNextTurnFromInbox({ agentSessionId, workspaceId }),
    ),
  );
  for (const result of results) {
    if (result.status === "rejected") {
      logger.error(
        {
          errorName:
            result.reason instanceof Error
              ? result.reason.name
              : typeof result.reason,
        },
        "Starting a waiting Inbox Turn failed",
      );
    }
  }
};
