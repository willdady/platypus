import { and, asc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import type {
  EventTriggerEventPayload,
  KanbanCardAssignee,
  KanbanCardPriority,
} from "@platypus/schemas";
import {
  kanbanBoard as kanbanBoardTable,
  kanbanCard as kanbanCardTable,
  kanbanCardComment as kanbanCardCommentTable,
  kanbanColumn as kanbanColumnTable,
  organizationMember as organizationMemberTable,
} from "../db/schema.ts";
import { user } from "../db/auth-schema.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import type { ScopeContext } from "../scope.ts";
import { dispatchEvent } from "./event-dispatch.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";
import { listScopedByIds } from "./scoped-resource.ts";
import { filterKnownLabelIds } from "../utils/kanban-labels.ts";
import {
  createdBy,
  lastEditedBy,
  nextPosition,
  requireCard,
  requireColumn,
  withinScope,
  type CardRef,
  type CardRow,
  type Database,
  type Executor,
  type KanbanContext,
  type KanbanScope,
} from "./kanban-shared.ts";
import {
  recordCardCreated,
  recordCardHistory,
  recordCardMoved,
} from "./kanban-card-history.ts";
import { oneRow } from "../db/one-row.ts";

export type CardResult = { card: CardRow; boardId: string };

export type CardInput = {
  title?: string;
  body?: string | null;
  bodyDiff?: BodyDiff;
  labelIds?: string[];
  assignees?: KanbanCardAssignee[];
  dueDate?: string | null;
  priority?: KanbanCardPriority;
};

export type BodyDiff =
  | { search: string; replace: string }[]
  | { mode: "append" | "prepend"; content: string };

const dispatch = (
  transaction: FollowUpTx,
  ctx: KanbanContext,
  payload: EventTriggerEventPayload,
) => dispatchEvent(transaction, ctx.orgId, ctx.workspaceId, payload);

const CHANGED_FIELD_KEYS = [
  "title",
  "body",
  "labelIds",
  "assignees",
  "dueDate",
  "priority",
  "columnId",
] as const satisfies readonly (keyof CardRow)[];

const SET_LIKE_FIELDS = new Set<string>(["labelIds", "assignees"]);

const comparableFieldValue = (key: string, value: unknown): unknown => {
  if (key === "body" && value === "") return null;
  if (value === undefined || value === null) return value;
  if (key === "labelIds") return [...(value as string[])].sort();
  if (key === "assignees") {
    return (value as KanbanCardAssignee[])
      .map((assignee) => `${assignee.type}:${assignee.id}`)
      .sort();
  }
  if (value instanceof Date) return value.getTime();
  return value;
};

export const changedCardFields = (previous: CardRow, next: CardRow): string[] =>
  CHANGED_FIELD_KEYS.filter((key) => {
    const before = comparableFieldValue(key, previous[key]);
    const after = comparableFieldValue(key, next[key]);
    return SET_LIKE_FIELDS.has(key)
      ? JSON.stringify(before) !== JSON.stringify(after)
      : before !== after;
  });

const dispatchCardWrite = async (
  transaction: FollowUpTx,
  ctx: KanbanContext,
  row: CardRow,
  boardId: string,
  previousColumnId: string,
  changedFields: string[],
) => {
  if (previousColumnId !== row.columnId) {
    await dispatch(transaction, ctx, {
      event: "card.moved",
      data: { ...row, boardId, previousColumnId },
    });
  }
  await dispatch(transaction, ctx, {
    event: "card.updated",
    data: { ...row, boardId, changedFields },
  });
};

const boardLabelIds = async (
  database: Database,
  boardId: string,
): Promise<string[]> => {
  const rows = await database
    .select({ labels: kanbanBoardTable.labels })
    .from(kanbanBoardTable)
    .where(eq(kanbanBoardTable.id, boardId))
    .limit(1);

  return (rows[0]?.labels ?? []).map((label: { id: string }) => label.id);
};

export const requireKnownLabelIds = async (
  database: Database,
  boardId: string,
  labelIds: string[] | undefined,
): Promise<void> => {
  if (!labelIds || labelIds.length === 0) return;
  const known = new Set(await boardLabelIds(database, boardId));
  if (!labelIds.every((id) => known.has(id))) {
    throw new ValidationError("Invalid label ID");
  }
};

export const requireValidAssignees = async (
  database: Database,
  assignees: KanbanCardAssignee[] | undefined,
  scope: ScopeContext,
): Promise<void> => {
  if (!assignees || assignees.length === 0) return;

  const userIds = assignees.filter((a) => a.type === "user").map((a) => a.id);
  const agentIds = assignees.filter((a) => a.type === "agent").map((a) => a.id);

  const [members, superAdmins, agentRecords] = await Promise.all([
    userIds.length > 0
      ? database
          .select({ userId: organizationMemberTable.userId })
          .from(organizationMemberTable)
          .where(
            and(
              eq(organizationMemberTable.organizationId, scope.orgId),
              inArray(organizationMemberTable.userId, userIds),
            ),
          )
      : Promise.resolve([]),
    userIds.length > 0
      ? database
          .select({ id: user.id })
          .from(user)
          .where(and(eq(user.role, "admin"), inArray(user.id, userIds)))
      : Promise.resolve([]),
    listScopedByIds(database, "agent", agentIds, scope),
  ]);

  const validUserIds = new Set([
    ...members.map((m) => m.userId),
    ...superAdmins.map((a) => a.id),
  ]);
  if (validUserIds.size < userIds.length) {
    throw new ValidationError("Invalid user assignee");
  }
  if (agentRecords.length !== agentIds.length) {
    throw new ValidationError("Invalid agent assignee");
  }
};

const nextCardPosition = (
  executor: Executor,
  columnId: string,
): Promise<number> =>
  nextPosition(
    executor,
    kanbanCardTable,
    eq(kanbanCardTable.columnId, columnId),
  );

export const rebalancedPositions = (
  cards: { id: string }[],
  afterIndex: number,
): { id: string; position: number }[] =>
  cards.map((card, index) => ({
    id: card.id,
    position: (index <= afterIndex ? index + 1 : index + 2) * 1.0,
  }));

export const calculateCardPosition = (
  otherCards: { id: string; position: number }[],
  afterCardId: string | null,
): { position: number; needsRebalance: boolean; afterIndex: number } => {
  if (afterCardId === null) {
    const [first] = otherCards;
    const position = first ? first.position / 2 : 1.0;
    return { position, needsRebalance: false, afterIndex: -1 };
  }

  const afterIndex = otherCards.findIndex((card) => card.id === afterCardId);
  const anchor = otherCards[afterIndex];
  if (!anchor) {
    throw new ValidationError("afterCardId not found in column");
  }

  const next = otherCards[afterIndex + 1];
  if (!next) {
    return {
      position: anchor.position + 1.0,
      needsRebalance: false,
      afterIndex,
    };
  }

  return {
    position: (anchor.position + next.position) / 2,
    needsRebalance: next.position - anchor.position < 0.001,
    afterIndex,
  };
};

export const placeCardInColumn = async (
  executor: Executor,
  input: {
    columnId: string;
    afterCardId: string | null | undefined;
    excludeCardId?: string;
  },
): Promise<number> => {
  if (input.afterCardId === undefined) {
    return nextCardPosition(executor, input.columnId);
  }

  const cardsInColumn = await executor
    .select({ id: kanbanCardTable.id, position: kanbanCardTable.position })
    .from(kanbanCardTable)
    .where(eq(kanbanCardTable.columnId, input.columnId))
    .orderBy(asc(kanbanCardTable.position));

  const otherCards = cardsInColumn.filter(
    (card) => card.id !== input.excludeCardId,
  );

  const result = calculateCardPosition(otherCards, input.afterCardId);

  if (!result.needsRebalance) return result.position;

  for (const card of rebalancedPositions(otherCards, result.afterIndex)) {
    await executor
      .update(kanbanCardTable)
      .set({ position: card.position, updatedAt: new Date() })
      .where(eq(kanbanCardTable.id, card.id));
  }
  return (result.afterIndex + 2) * 1.0;
};

const currentCardRow = async (
  database: Executor,
  cardId: string,
  lock?: "update",
): Promise<CardRow> => {
  const query = database
    .select()
    .from(kanbanCardTable)
    .where(eq(kanbanCardTable.id, cardId))
    .limit(1);

  const rows = await (lock ? query.for(lock) : query);
  const row = rows[0];
  if (!row) throw new NotFoundError("Card not found");
  return row;
};

export const applyBodyDiff = (body: string, diff: BodyDiff): string => {
  if (!Array.isArray(diff)) {
    return diff.mode === "append" ? body + diff.content : diff.content + body;
  }

  let next = body;
  for (const op of diff) {
    if (!next.includes(op.search)) {
      throw new ValidationError(
        `bodyDiff search string not found: "${op.search}"`,
      );
    }
    next = next.replace(op.search, op.replace);
  }
  return next;
};

const cardValues = (input: CardInput, body: string | null | undefined) => ({
  ...(input.title !== undefined && { title: input.title }),
  ...(body !== undefined && { body }),
  ...(input.labelIds !== undefined && { labelIds: input.labelIds }),
  ...(input.assignees !== undefined && { assignees: input.assignees }),
  ...(input.dueDate !== undefined && {
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
  }),
  ...(input.priority !== undefined && { priority: input.priority }),
});

export const createCard = async (
  database: Database,
  ctx: KanbanContext,
  input: CardInput & { columnId: string; title: string },
): Promise<CardResult> => {
  const column = await requireColumn(database, ctx, input.columnId);
  await requireKnownLabelIds(database, column.boardId, input.labelIds);
  await requireValidAssignees(database, input.assignees, ctx);

  const position = await nextCardPosition(database, input.columnId);
  const now = new Date();

  const card = await transactionWithFollowUp(database, async (tx) => {
    const rows = await tx
      .insert(kanbanCardTable)
      .values({
        id: nanoid(),
        columnId: input.columnId,
        title: input.title,
        labelIds: input.labelIds ?? [],
        assignees: input.assignees ?? [],
        priority: input.priority ?? "none",
        ...cardValues(input, input.body),
        position,
        ...createdBy(ctx.actor),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const row = oneRow(rows);
    await recordCardCreated(tx, ctx, row);
    await dispatch(tx, ctx, {
      event: "card.created",
      data: { ...row, boardId: column.boardId },
    });
    return row;
  });
  return { card, boardId: column.boardId };
};

export const updateCard = async (
  database: Database,
  ctx: KanbanContext,
  cardId: string,
  input: CardInput,
): Promise<CardResult> => {
  const card = await requireCard(database, ctx, cardId);

  if (input.labelIds !== undefined) {
    await requireKnownLabelIds(database, card.boardId, input.labelIds);
  }
  await requireValidAssignees(database, input.assignees, ctx);

  const { record } = await transactionWithFollowUp(database, async (tx) => {
    const previous = await currentCardRow(tx, cardId, "update");
    const body =
      input.bodyDiff === undefined
        ? input.body
        : applyBodyDiff(previous.body ?? "", input.bodyDiff);

    const rows = await tx
      .update(kanbanCardTable)
      .set({
        ...cardValues(input, body),
        ...lastEditedBy(ctx.actor),
        updatedAt: new Date(),
      })
      .where(eq(kanbanCardTable.id, cardId))
      .returning();

    const row = rows[0];
    if (!row) throw new NotFoundError("Card not found");

    const changedFields = changedCardFields(previous, row);
    await recordCardHistory(tx, ctx, {
      boardId: card.boardId,
      previous,
      next: row,
      changedFields,
    });
    await dispatch(tx, ctx, {
      event: "card.updated",
      data: {
        ...row,
        boardId: card.boardId,
        changedFields,
      },
    });
    return { record: row, changedFields };
  });
  return { card: record, boardId: card.boardId };
};

export const moveCard = async (
  database: Database,
  ctx: KanbanContext,
  input: {
    cardId: string;
    columnId: string;
    afterCardId: string | null;
    expectedColumnId?: string;
  },
): Promise<CardResult> => {
  const previous = await requireCard(database, ctx, input.cardId);
  const column = await requireColumn(database, ctx, input.columnId);

  const record = await transactionWithFollowUp(database, async (tx) => {
    const position = await placeCardInColumn(tx, {
      columnId: input.columnId,
      afterCardId: input.afterCardId,
      excludeCardId: input.cardId,
    });

    const rows = await tx
      .update(kanbanCardTable)
      .set({
        columnId: input.columnId,
        position,
        ...lastEditedBy(ctx.actor),
        updatedAt: new Date(),
      })
      .where(
        input.expectedColumnId === undefined
          ? eq(kanbanCardTable.id, input.cardId)
          : and(
              eq(kanbanCardTable.id, input.cardId),
              eq(kanbanCardTable.columnId, input.expectedColumnId),
            ),
      )
      .returning();

    const row = rows[0];
    if (!row) {
      throw new ConflictError(
        "Card is no longer in the expected column; re-read it before moving it",
      );
    }

    if (previous.columnId !== row.columnId) {
      await recordCardMoved(tx, ctx, row.id, previous.columnId, row.columnId);
    }
    await dispatchCardWrite(
      tx,
      ctx,
      row,
      column.boardId,
      previous.columnId,
      previous.columnId !== row.columnId ? ["columnId"] : [],
    );
    return row;
  });
  return { card: record, boardId: column.boardId };
};

export const copyCard = async (
  database: Database,
  ctx: KanbanContext,
  input: {
    cardId: string;
    columnId: string;
    afterCardId?: string | null;
    includeComments?: boolean;
  },
): Promise<CardResult> => {
  const source = await requireCard(database, ctx, input.cardId);
  const target = await requireColumn(database, ctx, input.columnId);
  if (source.boardId !== target.boardId) {
    throw new ValidationError("Cross-board copy is not allowed");
  }

  const sourceRows = await database
    .select()
    .from(kanbanCardTable)
    .where(eq(kanbanCardTable.id, input.cardId))
    .limit(1);
  const sourceCard = sourceRows[0];
  if (!sourceCard) throw new NotFoundError("Card not found");

  const record = await transactionWithFollowUp(database, async (tx) => {
    const position = await placeCardInColumn(tx, {
      columnId: input.columnId,
      afterCardId: input.afterCardId ?? undefined,
    });

    const newId = nanoid();
    const now = new Date();

    const rows = await tx
      .insert(kanbanCardTable)
      .values({
        id: newId,
        columnId: input.columnId,
        title: sourceCard.title,
        body: sourceCard.body,
        labelIds: sourceCard.labelIds,
        assignees: sourceCard.assignees,
        dueDate: sourceCard.dueDate,
        priority: sourceCard.priority,
        position,
        ...createdBy(ctx.actor),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (input.includeComments) {
      const comments = await tx
        .select()
        .from(kanbanCardCommentTable)
        .where(eq(kanbanCardCommentTable.cardId, input.cardId))
        .orderBy(asc(kanbanCardCommentTable.createdAt));

      for (const comment of comments) {
        await tx.insert(kanbanCardCommentTable).values({
          id: nanoid(),
          cardId: newId,
          body: comment.body,
          ...createdBy(ctx.actor),
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const row = oneRow(rows);
    await recordCardCreated(tx, ctx, row);
    await dispatch(tx, ctx, {
      event: "card.created",
      data: { ...row, boardId: source.boardId },
    });
    return row;
  });
  return { card: record, boardId: source.boardId };
};

const findCardsInScope = (
  database: Database,
  scope: KanbanScope,
  cardIds: string[],
): Promise<CardRef[]> => {
  if (cardIds.length === 0) return Promise.resolve([]);
  return database
    .select({
      id: kanbanCardTable.id,
      columnId: kanbanCardTable.columnId,
      boardId: kanbanColumnTable.boardId,
    })
    .from(kanbanCardTable)
    .innerJoin(
      kanbanColumnTable,
      eq(kanbanCardTable.columnId, kanbanColumnTable.id),
    )
    .innerJoin(
      kanbanBoardTable,
      and(
        eq(kanbanColumnTable.boardId, kanbanBoardTable.id),
        withinScope(scope),
      ),
    )
    .where(inArray(kanbanCardTable.id, cardIds));
};

const removeCard = async (
  database: Database,
  ctx: KanbanContext,
  card: CardRef,
): Promise<void> => {
  await transactionWithFollowUp(database, async (tx) => {
    await tx.delete(kanbanCardTable).where(eq(kanbanCardTable.id, card.id));
    await dispatch(tx, ctx, {
      event: "card.deleted",
      data: {
        cardId: card.id,
        boardId: card.boardId,
        columnId: card.columnId,
      },
    });
  });
};

export const deleteCard = async (
  database: Database,
  ctx: KanbanContext,
  cardId: string,
): Promise<CardRef> => {
  const card = await requireCard(database, ctx, cardId);
  await removeCard(database, ctx, card);
  return card;
};

export const deleteCards = async (
  database: Database,
  ctx: KanbanContext,
  cardIds: string[],
): Promise<CardRef[]> => {
  const uniqueIds = [...new Set(cardIds)];
  const found = await findCardsInScope(database, ctx, uniqueIds);
  const byId = new Map(found.map((card) => [card.id, card]));
  const cards = uniqueIds.map((cardId) => {
    const card = byId.get(cardId);
    if (!card) throw new NotFoundError(`Card not found: ${cardId}`);
    return card;
  });
  if (cards.length === 0) return cards;

  await transactionWithFollowUp(database, async (tx) => {
    await tx.delete(kanbanCardTable).where(
      inArray(
        kanbanCardTable.id,
        cards.map((card) => card.id),
      ),
    );
    for (const card of cards) {
      await dispatch(tx, ctx, {
        event: "card.deleted",
        data: {
          cardId: card.id,
          boardId: card.boardId,
          columnId: card.columnId,
        },
      });
    }
  });
  return cards;
};

export type BulkLabelEdit = {
  labelIds?: string[];
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

export type BulkUpdateOutcome = {
  cardId: string;
  success: boolean;
  error?: string;
};

export const bulkUpdateCards = async (
  database: Database,
  ctx: KanbanContext,
  input: BulkLabelEdit & {
    cardIds: string[];
    columnId?: string;
    assignees?: KanbanCardAssignee[];
    priority?: KanbanCardPriority;
    dueDate?: string | null;
  },
): Promise<BulkUpdateOutcome[]> => {
  if (input.columnId) await requireColumn(database, ctx, input.columnId);
  await requireValidAssignees(database, input.assignees, ctx);

  const outcomes = new Map<string, BulkUpdateOutcome>();
  const outcomeOf = (id: string): BulkUpdateOutcome => {
    const outcome = outcomes.get(id);
    if (!outcome) throw new Error(`Card '${id}' has no outcome`);
    return outcome;
  };
  const found = await findCardsInScope(database, ctx, [
    ...new Set(input.cardIds),
  ]);
  const byId = new Map(found.map((card) => [card.id, card]));
  const cards: CardRef[] = [];
  for (const cardId of input.cardIds) {
    const card = byId.get(cardId);
    if (card) {
      cards.push(card);
      outcomes.set(cardId, { cardId, success: true });
    } else {
      outcomes.set(cardId, {
        cardId,
        success: false,
        error: "Card not found",
      });
    }
  }

  if (cards.length === 0) return input.cardIds.map(outcomeOf);

  const editsLabels =
    input.labelIds !== undefined ||
    input.addLabelIds !== undefined ||
    input.removeLabelIds !== undefined;

  const knownLabels = new Map<string, string[]>();
  const labelsOf = async (boardId: string): Promise<string[]> => {
    const cached = knownLabels.get(boardId);
    if (cached) return cached;
    const labels = await boardLabelIds(database, boardId);
    knownLabels.set(boardId, labels);
    return labels;
  };

  // why: reject submitted ids the target board lacks before the transaction so a bad label fails the whole batch instead of being silently dropped.
  if (editsLabels) {
    const submittedLabelIds = input.labelIds ?? input.addLabelIds ?? [];
    if (submittedLabelIds.length > 0) {
      for (const card of cards) {
        await requireKnownLabelIds(database, card.boardId, submittedLabelIds);
      }
    }
  }

  const basePosition = input.columnId
    ? await nextCardPosition(database, input.columnId)
    : 0;

  await transactionWithFollowUp(database, async (tx) => {
    // why: lock every target in id order so overlapping batches queue instead of deadlocking
    const locked = await tx
      .select()
      .from(kanbanCardTable)
      .where(
        inArray(
          kanbanCardTable.id,
          cards.map((card) => card.id),
        ),
      )
      .orderBy(asc(kanbanCardTable.id))
      .for("update");
    // why: updated after each write so a card listed twice edits from its first result
    const latestRows = new Map(locked.map((row) => [row.id, row]));

    const records: {
      card: CardRef;
      row: CardRow;
      previous: CardRow;
      changedFields: string[];
    }[] = [];

    for (const [index, card] of cards.entries()) {
      const previous = latestRows.get(card.id);
      if (!previous) throw new NotFoundError("Card not found");

      const labelIds = editsLabels
        ? filterKnownLabelIds(
            resolveBulkLabels(input, previous.labelIds),
            await labelsOf(card.boardId),
          )
        : undefined;

      const rows = await tx
        .update(kanbanCardTable)
        .set({
          ...(input.columnId !== undefined && {
            columnId: input.columnId,
            position: basePosition + index,
          }),
          ...(labelIds !== undefined && { labelIds }),
          ...(input.assignees !== undefined && {
            assignees: input.assignees,
          }),
          ...(input.priority !== undefined && { priority: input.priority }),
          ...(input.dueDate !== undefined && {
            dueDate: input.dueDate ? new Date(input.dueDate) : null,
          }),
          ...lastEditedBy(ctx.actor),
          updatedAt: new Date(),
        })
        .where(eq(kanbanCardTable.id, card.id))
        .returning();

      const row = rows[0];
      if (!row) throw new NotFoundError("Card not found");
      latestRows.set(card.id, row);
      const fields = changedCardFields(previous, row);

      await recordCardHistory(tx, ctx, {
        boardId: card.boardId,
        previous,
        next: row,
        changedFields: fields,
      });

      records.push({ card, row, previous, changedFields: fields });
    }

    for (const { card, row, previous, changedFields } of records) {
      await dispatchCardWrite(
        tx,
        ctx,
        row,
        card.boardId,
        previous.columnId,
        changedFields,
      );
    }
  });

  return input.cardIds.map(outcomeOf);
};

const resolveBulkLabels = (
  edit: BulkLabelEdit,
  current: string[],
): string[] => {
  if (edit.labelIds !== undefined) return edit.labelIds;
  let next = [...new Set([...current, ...(edit.addLabelIds ?? [])])];
  const { removeLabelIds } = edit;
  if (removeLabelIds) {
    next = next.filter((id) => !removeLabelIds.includes(id));
  }
  return next;
};

export const getCard = async (
  database: Database,
  scope: KanbanScope,
  cardId: string,
): Promise<CardResult> => {
  const card = await requireCard(database, scope, cardId);
  return {
    card: await currentCardRow(database, cardId),
    boardId: card.boardId,
  };
};
