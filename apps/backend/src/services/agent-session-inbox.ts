import { validateUIMessages } from "ai";
import {
  sandboxUploadSchema,
  taskResultIsOnPath,
  type AgentSessionInboxDelivery,
  type TaskRequest,
  type TaskResultOutcome,
} from "@platypus/schemas";
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { db, type Executor, type Tx } from "../index.ts";
import { afterCommit, type FollowUpTx } from "../db/transaction.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
  agentSessionTurn as agentSessionTurnTable,
} from "../db/schema.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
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
import { startNextTurnFromInbox } from "./agent-session-inbox-start.ts";
import {
  automaticRepliesPausedFor,
  type AutomaticRepliesPaused,
} from "./automatic-replies.ts";
import {
  drizzleTurnQueries,
  validateTurnAttachments,
} from "./turn-execution.ts";
import { awaitsApproval } from "./agent-session-messages.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import {
  deleteUnreferencedStoredFileKeys,
  partsHaveDataUrl,
  storedFileKeysFromParts,
} from "./agent-session-inbox-files.ts";
import { errorLogFields } from "./error-log-fields.ts";
import {
  deliveredInboxEntryIdsFromParts,
  isSteeringMessagePart,
  replaceSteeringPartParts,
  steeringEntryIdsFromParts,
} from "./steering-message-parts.ts";
import { taskRequestText } from "./task-result.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { errorMessage } from "../utils/error-message.ts";
import { storable } from "../utils/storable.ts";

export type InboxRow = typeof agentSessionInboxTable.$inferSelect;
export type InboxEntry = Omit<
  InboxRow,
  "takenBy" | "parentTurnId" | "parentToolCallId"
>;

export type InboxWriteScope = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  agentId: string;
};

export const INBOX_ENTRY_NOT_WAITING_MESSAGE =
  "This Inbox entry is no longer waiting";

export const toInboxEntry = ({
  takenBy: _takenBy,
  parentTurnId: _parentTurnId,
  parentToolCallId: _parentToolCallId,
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

export const waitingInboxRows = async (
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
  (await waitingInboxRows(db, agentSessionId)).map(toInboxEntry);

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
      "parts" | "delivery" | "state" | "takenBy" | "updatedAt"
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

// why: the caller holds the Session's row lock, so two entries never take the same position
export const appendEntry = async (
  tx: Tx,
  entry: Omit<
    typeof agentSessionInboxTable.$inferInsert,
    "position" | "state" | "takenBy" | "createdAt" | "updatedAt"
  >,
): Promise<InboxRow> => {
  const [highest] = await tx
    .select({ position: max(agentSessionInboxTable.position) })
    .from(agentSessionInboxTable)
    .where(eq(agentSessionInboxTable.agentSessionId, entry.agentSessionId));
  const now = new Date();
  const [row] = await tx
    .insert(agentSessionInboxTable)
    .values({
      ...entry,
      position: (highest?.position ?? 0) + 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("Inbox insert returned no row");
  return row;
};

export const createInboxEntry = async (
  scope: InboxWriteScope,
  input: {
    id: string;
    parts: unknown;
    delivery: AgentSessionInboxDelivery;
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

      const row = await appendEntry(tx, {
        agentSessionId: scope.agentSessionId,
        id: input.id,
        kind: "user",
        delivery: input.delivery,
        parts: storedParts,
      });
      return { row, created: true };
    });

    if (!outcome.created) {
      await deleteUnreferencedStoredFileKeys({ scope, keys: storedKeys });
    } else {
      inboxChanged({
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

// why: the requests a Turn read, or was stopped before it read, beside the one that opened it
const requestsJoining = async (
  tx: Tx,
  agentSessionId: string,
  turnId: string,
): Promise<TaskRequest[]> => {
  const rows = await tx
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        eq(agentSessionInboxTable.takenBy, turnId),
        ne(agentSessionInboxTable.state, "waiting"),
        isNotNull(agentSessionInboxTable.parentToolCallId),
      ),
    )
    .orderBy(asc(agentSessionInboxTable.position));
  return rows.flatMap(taskRequestOf);
};

export const taskRequestOf = ({
  parentToolCallId,
  parts,
  state,
}: InboxRow): TaskRequest[] =>
  parentToolCallId
    ? [
        {
          toolCallId: parentToolCallId,
          text: taskRequestText(parts),
          ...(state === "removed" ? { notDone: true as const } : {}),
        },
      ]
    : [];

// why: saves nothing when the parent is not the User's own Session or already has this Turn's result
export const addTaskResult = async (
  tx: FollowUpTx,
  {
    turnId,
    workspaceId,
    outcome,
    text,
  }: {
    turnId: string;
    workspaceId: string;
    outcome: TaskResultOutcome;
    text: string;
  },
): Promise<void> => {
  const [turn] = await tx
    .select({
      agentSessionId: agentSessionTurnTable.agentSessionId,
      parentAgentSessionId: agentSessionTurnTable.parentAgentSessionId,
      parentToolCallId: agentSessionTurnTable.parentToolCallId,
      request: agentSessionMessageTable.parts,
    })
    .from(agentSessionTurnTable)
    .leftJoin(
      agentSessionMessageTable,
      and(
        eq(
          agentSessionMessageTable.agentSessionId,
          agentSessionTurnTable.agentSessionId,
        ),
        eq(agentSessionMessageTable.id, agentSessionTurnTable.messageId),
      ),
    )
    .where(eq(agentSessionTurnTable.id, turnId))
    .limit(1);
  if (!turn) throw new Error("A task result names a Turn that is not recorded");
  const { agentSessionId, parentAgentSessionId } = turn;
  if (!parentAgentSessionId) return;

  const [existing] = await tx
    .select({ id: agentSessionInboxTable.id })
    .from(agentSessionInboxTable)
    .where(eq(agentSessionInboxTable.taskTurnId, turnId))
    .limit(1);
  if (existing) return;

  await appendTaskResult(tx, {
    parentAgentSessionId,
    workspaceId,
    id: turnId,
    taskTurnId: turnId,
    agentSessionId,
    outcome,
    text,
    requests: turn.parentToolCallId
      ? [
          {
            toolCallId: turn.parentToolCallId,
            text: taskRequestText(turn.request),
          },
          ...(await requestsJoining(tx, agentSessionId, turnId)),
        ]
      : null,
  });
};

export const appendTaskResult = async (
  tx: FollowUpTx,
  {
    parentAgentSessionId,
    workspaceId,
    id,
    taskTurnId,
    agentSessionId,
    outcome,
    text,
    requests,
  }: {
    parentAgentSessionId: string;
    workspaceId: string;
    id: string;
    // why: absent when no Turn ever took what it answers
    taskTurnId?: string;
    agentSessionId: string;
    outcome: TaskResultOutcome;
    text: string;
    requests: TaskRequest[] | null;
  },
): Promise<void> => {
  const [parent] = await tx
    .select({
      triggerRunId: agentSessionTable.triggerRunId,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.id, parentAgentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    )
    .for("update")
    .limit(1);
  if (!parent || !isOwnInboxSession(parent)) return;

  await appendEntry(tx, {
    agentSessionId: parentAgentSessionId,
    id: `task_result_${id}`,
    kind: "task_result",
    parts: storable([{ type: "text" as const, text }]),
    taskAgentSessionId: agentSessionId,
    taskOutcome: outcome,
    taskTurnId,
    taskRequests: requests,
  });
  afterCommit(tx, () =>
    inboxChanged({ agentSessionId: parentAgentSessionId, workspaceId }),
  );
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

// why: the caller holds the delegated Session's row lock, which a new request needs too, so none is missed
export const removeWaitingRequests = async (
  tx: Tx,
  agentSessionId: string,
  // why: the Turn whose result will name them; null when none is running
  turnId: string | null,
  which = sql`true`,
): Promise<InboxRow[]> => {
  const removed = await tx
    .update(agentSessionInboxTable)
    .set({ state: "removed", takenBy: turnId, updatedAt: new Date() })
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(
          agentSessionInboxTable.id,
          tx
            .select({ id: agentSessionInboxTable.id })
            .from(agentSessionInboxTable)
            .where(
              and(
                eq(agentSessionInboxTable.agentSessionId, agentSessionId),
                eq(agentSessionInboxTable.state, "waiting"),
                which,
              ),
            )
            // why: the order a running reply takes them in, so neither waits for the other
            .orderBy(asc(agentSessionInboxTable.position))
            .for("update"),
        ),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    )
    .returning();
  return orderInboxRows(removed);
};

// why: a waiting entry belongs to the old Owner, so the new Owner's Agent never answers it
export const removeInboxForTransfer = async (
  tx: FollowUpTx,
  { orgId, workspaceId }: { orgId: string; workspaceId: string },
): Promise<void> => {
  const removed = await tx
    .update(agentSessionInboxTable)
    .set({ state: "removed", updatedAt: new Date() })
    .where(
      and(
        inArray(
          agentSessionInboxTable.agentSessionId,
          tx
            .select({ id: agentSessionTable.id })
            .from(agentSessionTable)
            .where(eq(agentSessionTable.workspaceId, workspaceId)),
        ),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    )
    .returning();
  const bySession = new Map<string, InboxRow[]>();
  for (const entry of removed) {
    const entries = bySession.get(entry.agentSessionId) ?? [];
    entries.push(entry);
    bySession.set(entry.agentSessionId, entries);
  }
  if (bySession.size === 0) return;
  afterCommit(tx, async () => {
    await Promise.all(
      [...bySession].map(([agentSessionId, entries]) =>
        deleteUnreferencedStoredFileKeys({
          scope: { orgId, workspaceId, agentSessionId },
          keys: entries.flatMap(({ parts }) => storedFileKeysFromParts(parts)),
          ignoreEntryIds: new Set(entries.map(({ id }) => id)),
        }),
      ),
    );
  });
};

// why: a lock on the row, so an edit, a Stop or another instance cannot change the entry after it is compared
export const deliverUnchangedInboxEntry = async (
  tx: Tx,
  entry: InboxRow,
): Promise<boolean> => {
  const [current] = await tx
    .select({
      state: agentSessionInboxTable.state,
      delivery: agentSessionInboxTable.delivery,
      parts: agentSessionInboxTable.parts,
    })
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, entry.agentSessionId),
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
    return false;
  }
  const updated = await setWaitingEntry(tx, entry.agentSessionId, entry.id, {
    state: "delivered",
    // why: it opens its own Turn, so an earlier one that took it and never read it must not count it
    takenBy: null,
    updatedAt: new Date(),
  });
  return updated !== undefined;
};

const markInboxEntriesDelivered = async ({
  database,
  agentSessionId,
  ids,
  readBy,
}: {
  database: Executor;
  agentSessionId: string;
  ids: readonly string[];
  readBy?: string;
}): Promise<void> => {
  if (ids.length === 0) return;
  await database
    .update(agentSessionInboxTable)
    .set({
      state: "delivered",
      ...(readBy ? { takenBy: readBy } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(agentSessionInboxTable.id, [...new Set(ids)]),
        or(
          eq(agentSessionInboxTable.state, "waiting"),
          // why: a request the reply read as Stop was pressed was read, so it is not also one that never was
          and(
            eq(agentSessionInboxTable.state, "removed"),
            isNotNull(agentSessionInboxTable.parentToolCallId),
            eq(agentSessionInboxTable.takenBy, readBy ?? ""),
          ),
        ),
      ),
    );
};

// why: a saved part with this entry's id means a crash or another writer already delivered it
const savedSteeringEntryIds = async ({
  database,
  agentSessionId,
  ids,
}: {
  database: Executor;
  agentSessionId: string;
  ids: readonly string[];
}): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const conditions = ids.flatMap((id) => [
    sql`${agentSessionMessageTable.parts} @> ${JSON.stringify([{ type: "steering-message", id }])}::jsonb`,
    sql`${agentSessionMessageTable.parts} @> ${JSON.stringify([{ type: "data-task-result", id }])}::jsonb`,
  ]);
  const rows = await database
    .select({ parts: agentSessionMessageTable.parts })
    .from(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        or(...conditions),
      ),
    );
  const wanted = new Set(ids);
  const found = new Set<string>();
  for (const row of rows) {
    for (const id of deliveredInboxEntryIdsFromParts(row.parts)) {
      if (wanted.has(id)) found.add(id);
    }
  }
  return found;
};

// why: also true for an ordinary message with this id, which a Turn sent outside the Inbox may have used
export const settleSavedInboxEntry = async ({
  agentSessionId,
  id,
}: InboxRow): Promise<boolean> => {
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
  if (!message) {
    const saved = await savedSteeringEntryIds({
      database: db,
      agentSessionId,
      ids: [id],
    });
    if (!saved.has(id)) return false;
  }
  await markInboxEntriesDelivered({ database: db, agentSessionId, ids: [id] });
  return true;
};

export const giveBackInboxEntry = async ({
  agentSessionId,
  claimToken,
  id,
}: {
  agentSessionId: string;
  claimToken: string;
  id: string;
}): Promise<void> => {
  try {
    await db
      .update(agentSessionInboxTable)
      .set({ takenBy: null, updatedAt: new Date() })
      .where(
        and(
          eq(agentSessionInboxTable.agentSessionId, agentSessionId),
          eq(agentSessionInboxTable.id, id),
          eq(agentSessionInboxTable.takenBy, claimToken),
          // why: a removed request keeps the Turn whose result names it
          eq(agentSessionInboxTable.state, "waiting"),
        ),
      );
  } catch (error) {
    logger.error(
      { agentSessionId, inboxEntryId: id, ...errorLogFields(error) },
      "Failed to release a steering Inbox entry",
    );
  }
};

// why: takes what the run holding this claim may read into its reply, in the order it was sent
export const takeInboxEntries = async ({
  agentSessionId,
  claimToken,
  delegatedCalls,
}: {
  agentSessionId: string;
  claimToken: string;
  delegatedCalls: readonly (readonly [string, string])[];
}): Promise<InboxRow[]> => {
  const readable = (await waitingInboxRows(db, agentSessionId)).filter(
    (row) => row.kind === "user" || taskResultIsOnPath(row, delegatedCalls),
  );
  if (readable.length === 0) return [];
  const taken = await db
    .update(agentSessionInboxTable)
    .set({ takenBy: claimToken, updatedAt: new Date() })
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(
          agentSessionInboxTable.id,
          db
            .select({ id: agentSessionInboxTable.id })
            .from(agentSessionInboxTable)
            .where(
              and(
                eq(agentSessionInboxTable.agentSessionId, agentSessionId),
                inArray(
                  agentSessionInboxTable.id,
                  readable.map(({ id }) => id),
                ),
              ),
            )
            // why: a Stop removes them in this order too, so neither waits for the other
            .orderBy(asc(agentSessionInboxTable.position))
            .for("update"),
        ),
        eq(agentSessionInboxTable.state, "waiting"),
        or(
          eq(agentSessionInboxTable.delivery, "steer"),
          eq(agentSessionInboxTable.kind, "task_result"),
        ),
        or(
          isNull(agentSessionInboxTable.takenBy),
          ne(agentSessionInboxTable.takenBy, claimToken),
        ),
        exists(
          db
            .select({ id: agentSessionTable.id })
            .from(agentSessionTable)
            .where(
              and(
                eq(agentSessionTable.id, agentSessionId),
                eq(agentSessionTable.runClaim, claimToken),
              ),
            ),
        ),
      ),
    )
    .returning();
  if (taken.length === 0) return [];

  let saved: Set<string>;
  try {
    saved = await savedSteeringEntryIds({
      database: db,
      agentSessionId,
      ids: taken.map((entry) => entry.id),
    });
  } catch (error) {
    // why: nothing was steered yet, so the next step can take these again
    await Promise.all(
      taken.map(({ id }) =>
        giveBackInboxEntry({ agentSessionId, claimToken, id }),
      ),
    );
    throw error;
  }
  try {
    await markInboxEntriesDelivered({
      database: db,
      agentSessionId,
      ids: [...saved],
    });
  } catch (error) {
    logger.error(
      { agentSessionId, inboxEntryIds: [...saved], ...errorLogFields(error) },
      "Failed to mark saved steering Inbox entries delivered",
    );
  }
  return taken
    .filter((entry) => !saved.has(entry.id))
    .sort(
      (left, right) =>
        left.position - right.position || left.id.localeCompare(right.id),
    );
};

// why: call it in the transaction that saves the reply; it returns the parts to save, with each entry's own files
export const deliverEntriesInReply = async (
  tx: Tx,
  agentSessionId: string,
  parts: PlatypusUIMessage["parts"],
  claimToken: string,
): Promise<PlatypusUIMessage["parts"]> => {
  await markInboxEntriesDelivered({
    database: tx,
    agentSessionId,
    readBy: claimToken,
    ids: deliveredInboxEntryIdsFromParts(parts),
  });
  const ids = steeringEntryIdsFromParts(parts);
  if (ids.length === 0) return parts;

  const entries = await tx
    .select({
      id: agentSessionInboxTable.id,
      parts: agentSessionInboxTable.parts,
      state: agentSessionInboxTable.state,
    })
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(agentSessionInboxTable.id, ids),
      ),
    );
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  return parts.flatMap((part) => {
    if (!isSteeringMessagePart(part)) return part;
    const entry = entriesById.get(part.id);
    if (entry === undefined) return part;
    // why: a Stop took it back first and returned it to the message box, so it must not be in the reply too
    if (entry.state === "removed") return [];
    return {
      ...part,
      // why: normalization keeps one converted part per Inbox part, so the indices line up
      parts: replaceSteeringPartParts(part.parts, entry.parts),
    } as unknown as PlatypusUIMessage["parts"][number];
  });
};

export const automaticRepliesPaused = async ({
  session,
  messages,
}: {
  session: typeof agentSessionTable.$inferSelect;
  messages: readonly PlatypusUIMessage[];
}): Promise<AutomaticRepliesPaused> => {
  const last = messages.at(-1);
  if (
    !isOwnInboxSession(session) ||
    agentSessionRunIsLive(session) ||
    (last && awaitsApproval(last))
  ) {
    return null;
  }
  return automaticRepliesPausedFor({
    session,
    messages,
    waiting: await waitingInboxRows(db, session.id),
  });
};

// why: call it only after the change commits; the start waits a tick because an ending run is still registered when it announces its end
export const inboxChanged = ({
  agentSessionId,
  workspaceId,
}: {
  agentSessionId: string;
  workspaceId: string;
}): void => {
  setImmediate(
    () => void startNextTurnFromInbox({ agentSessionId, workspaceId }),
  );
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
