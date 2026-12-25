import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, type Executor } from "../index.ts";
import {
  agent as agentTable,
  notification as notificationTable,
  notificationRead as notificationReadTable,
} from "../db/schema.ts";
import { ownedWhere, resolveOwned } from "./workspace-resource.ts";
import { dispatchEvent } from "./event-dispatch.ts";
import { currentRunSource } from "../event-causation.ts";
import { oneRow } from "../db/one-row.ts";
import {
  transactionWithExecutor,
  withExecutor,
} from "../db/executor-context.ts";

type Database = typeof db;
type NotificationContext = {
  orgId: string;
  workspaceId: string;
  agentId?: string;
};

const normalizeBody = (body: string) =>
  body.replace(/\\n/g, "\n").replace(/\\t/g, "\t");

type NotificationRow = typeof notificationTable.$inferSelect;

export const notificationSource = (row: {
  sourceAgentSessionId?: string | null;
  sourceTriggerRunId?: string | null;
}) =>
  row.sourceAgentSessionId
    ? { kind: "chat" as const, chatId: row.sourceAgentSessionId }
    : row.sourceTriggerRunId
      ? { kind: "triggerRun" as const, triggerRunId: row.sourceTriggerRunId }
      : null;

const toRecord = ({
  sourceAgentSessionId,
  sourceTriggerRunId,
  ...rest
}: NotificationRow) => ({
  ...rest,
  // why: the Notification API source shape stays unchanged, so translate the stored Session id here
  source: notificationSource({ sourceAgentSessionId, sourceTriggerRunId }),
});

const inTransaction = async <T>(
  database: Executor,
  work: (executor: Executor) => Promise<T>,
): Promise<T> => {
  if (database !== db) return work(database);
  return transactionWithExecutor(db, (tx) => work(tx));
};

const agentOwnedWhere = (ctx: NotificationContext, id: string) =>
  and(
    ownedWhere("notification", { id, workspaceId: ctx.workspaceId }),
    ctx.agentId ? eq(notificationTable.agentId, ctx.agentId) : undefined,
  );

export const createPlatypusNotification = async (
  database: Executor,
  data: {
    workspaceId: string;
    title: string;
    body: string;
    sourceTriggerRunId?: string | null;
  },
) => {
  await database.insert(notificationTable).values({
    id: nanoid(),
    workspaceId: data.workspaceId,
    agentId: null,
    title: data.title,
    // why: Platypus wrote this body, so it is stored verbatim, not normalized like an Agent's
    body: data.body,
    sourceTriggerRunId: data.sourceTriggerRunId ?? null,
  });
};

export const createNotification = async (
  database: Executor,
  ctx: Required<NotificationContext>,
  data: { title?: string; body: string },
) => {
  const source = currentRunSource();
  return inTransaction(database, async (executor) => {
    const rows = await executor
      .insert(notificationTable)
      .values({
        id: nanoid(),
        workspaceId: ctx.workspaceId,
        agentId: ctx.agentId,
        title: data.title ?? null,
        body: normalizeBody(data.body),
        sourceAgentSessionId:
          source?.kind === "agentSession" ? source.agentSessionId : null,
        sourceTriggerRunId:
          source?.kind === "triggerRun" ? source.triggerRunId : null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    const record = toRecord(oneRow(rows));
    await withExecutor(executor, () =>
      dispatchEvent(ctx.orgId, ctx.workspaceId, {
        event: "notification.created",
        data: { ...record, agentId: ctx.agentId },
      }),
    );
    return record;
  });
};

export const listNotifications = async (
  database: Database,
  ctx: Required<NotificationContext>,
  limit: number,
) =>
  (
    await database
      .select()
      .from(notificationTable)
      .where(
        and(
          eq(notificationTable.workspaceId, ctx.workspaceId),
          eq(notificationTable.agentId, ctx.agentId),
        ),
      )
      .orderBy(desc(notificationTable.createdAt))
      .limit(limit)
  ).map(toRecord);

export const updateNotification = async (
  database: Executor,
  ctx: Required<NotificationContext>,
  id: string,
  data: { title?: string; body?: string },
) => {
  return inTransaction(database, async (executor) => {
    const rows = await executor
      .update(notificationTable)
      .set({
        ...(data.title !== undefined && { title: data.title }),
        ...(data.body !== undefined && {
          body: normalizeBody(data.body),
        }),
        updatedAt: new Date(),
      })
      .where(agentOwnedWhere(ctx, id))
      .returning();
    const [row] = rows;
    if (!row) return null;
    const record = toRecord(row);
    await withExecutor(executor, () =>
      dispatchEvent(ctx.orgId, ctx.workspaceId, {
        event: "notification.updated",
        data: { ...record, agentId: ctx.agentId },
      }),
    );
    return record;
  });
};

export const deleteNotification = async (
  database: Executor,
  ctx: NotificationContext,
  id: string,
) => {
  return inTransaction(database, async (executor) => {
    if (ctx.agentId) {
      const existing = await executor
        .select({ id: notificationTable.id })
        .from(notificationTable)
        .where(agentOwnedWhere(ctx, id))
        .limit(1);
      if (!existing.length) return false;
    }
    const rows = await executor
      .delete(notificationTable)
      .where(agentOwnedWhere(ctx, id))
      .returning();
    if (Array.isArray(rows) && rows.length === 0) return false;
    await withExecutor(executor, () =>
      dispatchEvent(ctx.orgId, ctx.workspaceId, {
        event: "notification.dismissed",
        data: { notificationId: id },
      }),
    );
    return true;
  });
};

export const markRead = async (
  database: Executor,
  ctx: { orgId: string; workspaceId: string },
  notificationId: string,
  userId: string,
) => {
  return inTransaction(database, async (executor) => {
    const owned = await resolveOwned(executor, "notification", {
      id: notificationId,
      workspaceId: ctx.workspaceId,
    });
    if (!owned) return false;
    await executor
      .insert(notificationReadTable)
      .values({ id: nanoid(), notificationId, userId })
      .onConflictDoNothing();
    await withExecutor(executor, () =>
      dispatchEvent(ctx.orgId, ctx.workspaceId, {
        event: "notification.read",
        data: { notificationId, userId },
      }),
    );
    return true;
  });
};

export const markAllRead = async (
  database: Executor,
  ctx: { orgId: string; workspaceId: string },
  userId: string,
) => {
  await inTransaction(database, async (executor) => {
    const inserted = await executor
      .insert(notificationReadTable)
      .select(
        executor
          .select({
            // why: INSERT … SELECT cannot bind a nanoid per row; the id is opaque, so its shape is harmless
            id: sql<string>`gen_random_uuid()::text`.as("id"),
            notificationId: notificationTable.id,
            userId: sql<string>`${userId}`.as("user_id"),
            readAt: sql<Date>`now()`.as("read_at"),
          })
          .from(notificationTable)
          .leftJoin(
            notificationReadTable,
            and(
              eq(notificationReadTable.notificationId, notificationTable.id),
              eq(notificationReadTable.userId, userId),
            ),
          )
          .where(
            and(
              eq(notificationTable.workspaceId, ctx.workspaceId),
              isNull(notificationReadTable.id),
            ),
          ),
      )
      .onConflictDoNothing()
      .returning({ notificationId: notificationReadTable.notificationId });
    if (inserted.length === 0) return;
    await withExecutor(executor, () =>
      dispatchEvent(ctx.orgId, ctx.workspaceId, {
        event: "notification.read",
        data: {
          notificationIds: inserted.map(({ notificationId }) => notificationId),
          userId,
          bulk: true,
        },
      }),
    );
  });
};

export const listWorkspaceNotifications = (
  database: Database,
  workspaceId: string,
  userId: string,
  limit: number,
  offset: number,
) =>
  database
    .select({
      id: notificationTable.id,
      workspaceId: notificationTable.workspaceId,
      agentId: notificationTable.agentId,
      title: notificationTable.title,
      body: notificationTable.body,
      sourceAgentSessionId: notificationTable.sourceAgentSessionId,
      sourceTriggerRunId: notificationTable.sourceTriggerRunId,
      createdAt: notificationTable.createdAt,
      updatedAt: notificationTable.updatedAt,
      agentName: agentTable.name,
      agentAvatarKey: agentTable.avatarKey,
      readAt: notificationReadTable.readAt,
    })
    .from(notificationTable)
    .leftJoin(agentTable, eq(notificationTable.agentId, agentTable.id))
    .leftJoin(
      notificationReadTable,
      and(
        eq(notificationReadTable.notificationId, notificationTable.id),
        eq(notificationReadTable.userId, userId),
      ),
    )
    .where(eq(notificationTable.workspaceId, workspaceId))
    .orderBy(desc(notificationTable.createdAt))
    .limit(limit)
    .offset(offset);

export const unreadNotificationCount = (
  database: Database,
  workspaceId: string,
  userId: string,
) =>
  database
    .select({ count: sql<number>`count(*)::int` })
    .from(notificationTable)
    .leftJoin(
      notificationReadTable,
      and(
        eq(notificationReadTable.notificationId, notificationTable.id),
        eq(notificationReadTable.userId, userId),
      ),
    )
    .where(
      and(
        eq(notificationTable.workspaceId, workspaceId),
        isNull(notificationReadTable.id),
      ),
    );
