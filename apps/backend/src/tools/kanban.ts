import { tool, type Tool } from "ai";
import { z } from "zod";
import { kanbanCardSchema, partialWithoutDefaults } from "@platypus/schemas";
import { db } from "../index.ts";
import {
  bulkUpdateCards,
  copyCard,
  createCard,
  deleteCards,
  getCard,
  moveCard,
  updateCard,
} from "../services/kanban-card.ts";
import { listCardHistory } from "../services/kanban-card-history.ts";
import {
  getBoardState as readBoardState,
  listBoards as listBoardRows,
} from "../services/kanban-board.ts";
import {
  createComment,
  listComments,
  removeComment,
  requireComment,
  resolveCommentNames,
  updateCommentBody,
} from "../services/kanban-comment.ts";
import type { KanbanContext, KanbanScope } from "../services/kanban-shared.ts";
import { buildResourceUrl } from "../utils/resource-url.ts";
import { createListAgentsTool } from "./agent-discovery.ts";
import { shareTool } from "./index.ts";
import { asToolResult } from "./tool-result.ts";

// why: tool inputs reuse the Card schema so a tool and the API cannot drift apart.
const sharedCardFields = kanbanCardSchema.pick({
  body: true,
  labelIds: true,
  assignees: true,
  dueDate: true,
  priority: true,
});

// why: an update must not fill a default for an omitted field, or it would overwrite the stored value.
const optionalSharedCardFields = partialWithoutDefaults(sharedCardFields).shape;

const ASSIGNEES_DESCRIPTION =
  "Card assignee - array with at most one {type, id} object, or empty to " +
  "unassign. A user must be an organization member (no tool lists " +
  "organization-member IDs) and an agent must resolve in this workspace";

const CARD_FIELD_DESCRIPTIONS = {
  body: "The card body/description",
  labelIds: "Label IDs to apply; each must already exist on the card's board",
  assignees: ASSIGNEES_DESCRIPTION,
  dueDate:
    "Due date as an ISO 8601 date (2026-12-10) or datetime " +
    "(2026-12-10T09:00:00.000Z), or null to clear",
  priority: "Priority level",
} as const;

// why: the rules come from the shared schema; only the wording differs per tool.
const describeCardFields = <Shape extends z.ZodRawShape>(shape: Shape): Shape =>
  Object.fromEntries(
    Object.entries(shape).map(([key, field]) => [
      key,
      key in CARD_FIELD_DESCRIPTIONS
        ? (field as z.ZodType).describe(
            CARD_FIELD_DESCRIPTIONS[
              key as keyof typeof CARD_FIELD_DESCRIPTIONS
            ],
          )
        : field,
    ]),
  ) as Shape;

const createCardFields = describeCardFields(sharedCardFields.shape);
const updateCardFields = describeCardFields(optionalSharedCardFields);

export function createKanbanTools(
  workspaceId: string,
  agentId: string,
  orgId: string,
  frontendUrl: string,
): Record<string, Tool> {
  const ctx: KanbanContext = {
    orgId,
    workspaceId,
    actor: { agentId },
  };

  const boardUrl = (boardId: string): string =>
    buildResourceUrl(frontendUrl, orgId, workspaceId, `boards/${boardId}`);

  const cardUrl = (boardId: string, cardId: string): string =>
    `${boardUrl(boardId)}?cardId=${cardId}`;

  const withCardUrl = <T extends { id: string }>(result: {
    card: T;
    boardId: string;
  }) => ({
    ...result.card,
    url: cardUrl(result.boardId, result.card.id),
  });

  const listAgents = createListAgentsTool({ orgId, workspaceId });
  const { listBoards, getBoardState } = createBoardReadTools(ctx, frontendUrl);

  const getCardTool = tool({
    description:
      "Get full details of a specific kanban card. Set includeHistory to also see how the card reached its current state — who changed which fields, and when — before acting on it.",
    inputSchema: z.object({
      cardId: z.string().describe("The ID of the card to get"),
      label: z.string().describe("The card title (for display purposes)"),
      includeHistory: z
        .boolean()
        .optional()
        .describe(
          "Include the card's recent change history, newest first. Off by default.",
        ),
    }),
    execute: async ({ cardId, includeHistory }) =>
      asToolResult(async () => {
        const card = withCardUrl(await getCard(db, ctx, cardId));
        if (!includeHistory) return card;

        return {
          ...card,
          history: await listCardHistory(db, ctx, cardId),
        };
      }),
  });

  const createCardTool = tool({
    description:
      "Create a new card at the end of a column. Requires columnId and title; " +
      "every other field is optional. Label IDs must already exist on the " +
      "card's board; a user assignee must be an organization member (no tool " +
      "lists organization-member IDs, so user assignment needs an id you " +
      "already know) and an agent assignee must resolve in this workspace.",
    inputSchema: z.object({
      label: z.string().describe("The card title (for display purposes)"),
      columnId: z.string().describe("The column to create the card in"),
      title: kanbanCardSchema.shape.title.describe(
        "The card title (1-200 characters)",
      ),
      ...createCardFields,
    }),
    execute: async ({ columnId, title, label: _label, ...fields }) =>
      asToolResult(async () =>
        withCardUrl(await createCard(db, ctx, { ...fields, columnId, title })),
      ),
  });

  const updateCardTool = tool({
    description:
      "Update an existing card. Only the fields provided are changed; omitted " +
      "fields are left as they are. Label IDs must already exist on the card's " +
      "board; a user assignee must be an organization member (no tool lists " +
      "organization-member IDs) and an agent assignee must resolve in this " +
      "workspace. bodyDiff replacements apply in order, and each replaces " +
      "only the first occurrence of its search string.",
    inputSchema: z
      .object({
        cardId: z.string().describe("The card ID to update"),
        label: z.string().describe("The card title (for display purposes)"),
        title: kanbanCardSchema.shape.title
          .optional()
          .describe("The new card title (1-200 characters)"),
        bodyDiff: z
          .union([
            z.array(z.object({ search: z.string(), replace: z.string() })),
            z.object({
              mode: z.enum(["append", "prepend"]),
              content: z.string(),
            }),
          ])
          .optional()
          .describe(
            "Partial update to the card body. " +
              "Provide an array of {search, replace} objects (applied sequentially; " +
              "each search replaces only its first occurrence, and an absent search " +
              "fails the call) OR a single {mode: 'append'|'prepend', content} " +
              "object for boundary additions. Mutually exclusive with `body`.",
          ),
        ...updateCardFields,
      })
      .refine((v) => !(v.body !== undefined && v.bodyDiff !== undefined), {
        message: "body and bodyDiff are mutually exclusive",
      }),
    execute: async ({ cardId, label: _label, ...fields }) =>
      asToolResult(async () =>
        withCardUrl(await updateCard(db, ctx, cardId, fields)),
      ),
  });

  const moveCardTool = tool({
    description:
      "Move a kanban card to a different position or column. afterCardId must " +
      "already be in the target column; use afterCardId=null to place at the beginning.",
    inputSchema: z.object({
      cardId: z.string().describe("The card ID to move"),
      label: z.string().describe("The card title (for display purposes)"),
      columnId: z.string().describe("The target column ID"),
      afterCardId: z
        .string()
        .nullable()
        .describe(
          "Place after this card ID, which must already be in the target column, or null to place at the beginning",
        ),
      // why: a lookup made to fill this compares now with now, so the check never fires
      expectedColumnId: z
        .string()
        .optional()
        .describe(
          "Optional. The column this card was in when you last read it. The " +
            "move is refused if someone else has moved the card since, so you " +
            "cannot silently undo their change. Do not look the card up in " +
            "order to fill this in — omit it if you do not already know.",
        ),
    }),
    execute: async ({ cardId, columnId, afterCardId, expectedColumnId }) =>
      asToolResult(async () =>
        withCardUrl(
          await moveCard(db, ctx, {
            cardId,
            columnId,
            afterCardId,
            expectedColumnId,
          }),
        ),
      ),
  });

  const deleteCard = tool({
    description:
      "Delete one or more kanban cards. All card IDs must exist; if any is " +
      "unknown, the whole call fails and nothing is deleted.",
    inputSchema: z.object({
      cardIds: z
        .array(z.string())
        .min(1)
        .describe("One or more card IDs to delete (all must exist)"),
      label: z.string().describe("The card title(s) (for display purposes)"),
    }),
    execute: async ({ cardIds }) =>
      asToolResult(async () => {
        await deleteCards(db, ctx, cardIds);
        return { success: true };
      }),
  });

  const listCommentsTool = tool({
    description: "List all comments on a kanban card, ordered oldest first.",
    inputSchema: z.object({
      cardId: z.string().describe("The ID of the card to list comments for"),
      label: z.string().describe("The card title (for display purposes)"),
    }),
    execute: async ({ cardId }) =>
      asToolResult(async () =>
        resolveCommentNames(db, await listComments(db, ctx, cardId)),
      ),
  });

  const createCommentTool = tool({
    description: "Add a comment to a kanban card.",
    inputSchema: z.object({
      cardId: z.string().describe("The card to comment on"),
      label: z
        .string()
        .describe("A short description of the comment (for display purposes)"),
      body: z.string().min(1).describe("The comment text (supports markdown)"),
    }),
    execute: async ({ cardId, body }) =>
      asToolResult(async () => createComment(db, ctx, cardId, body)),
  });

  const updateCommentTool = tool({
    description: "Replace the text of an existing comment.",
    inputSchema: z.object({
      commentId: z.string().describe("The comment ID to update"),
      label: z
        .string()
        .describe("A short description of the comment (for display purposes)"),
      body: z.string().min(1).describe("The comment text (supports markdown)"),
    }),
    execute: async ({ commentId, body }) =>
      asToolResult(async () => {
        const comment = await requireComment(db, ctx, commentId);
        return updateCommentBody(db, comment, body);
      }),
  });

  const deleteComment = tool({
    description: "Delete a kanban card comment.",
    inputSchema: z.object({
      commentId: z.string().describe("The comment ID to delete"),
      label: z
        .string()
        .describe("A short description of the comment (for display purposes)"),
    }),
    execute: async ({ commentId }) =>
      asToolResult(async () => {
        const comment = await requireComment(db, ctx, commentId);
        await removeComment(db, comment);
        return { success: true };
      }),
  });

  const copyCardTool = tool({
    description:
      "Copy a kanban card to a column on the same board, optionally including comments.",
    inputSchema: z.object({
      cardId: z.string().describe("The source card ID to copy"),
      columnId: z
        .string()
        .describe("The target column ID (must be on the same board)"),
      afterCardId: z
        .string()
        .nullable()
        .optional()
        .describe(
          "Place the copy after this card ID, or null/omit to place at the end",
        ),
      includeComments: z
        .boolean()
        .optional()
        .default(false)
        .describe("Whether to copy comments from the source card"),
      label: z.string().describe("The card title (for display purposes)"),
    }),
    execute: async ({ cardId, columnId, afterCardId, includeComments }) =>
      asToolResult(async () =>
        withCardUrl(
          await copyCard(db, ctx, {
            cardId,
            columnId,
            afterCardId,
            includeComments,
          }),
        ),
      ),
  });

  const bulkEditCards = tool({
    description:
      "Update identical property values across multiple cards in a single operation. Only provided fields are applied — omitted fields are left unchanged. labelIds replaces existing labels; addLabelIds/removeLabelIds add or remove labels and are mutually exclusive with labelIds. Label IDs must already exist on each card's board; a user assignee must be an organization member (no tool lists organization-member IDs) and an agent assignee must resolve in this workspace. When columnId is provided, cards are appended to the end of that column in the order they appear in cardIds. Returns per-card results with a summary.",
    inputSchema: z
      .object({
        cardIds: z
          .array(z.string())
          .min(1)
          .max(30)
          .describe("Card IDs to update (max 30)"),
        label: z
          .string()
          .describe(
            "Short description of the operation (for display purposes)",
          ),
        columnId: z
          .string()
          .optional()
          .describe("Move all cards to this column"),
        labelIds: optionalSharedCardFields.labelIds.describe(
          "Set label IDs on all cards, replacing existing labels; each must already exist on the card's board",
        ),
        addLabelIds: z
          .array(z.string())
          .optional()
          .describe(
            "Add label IDs to all cards, preserving existing labels; each must already exist on the card's board",
          ),
        removeLabelIds: z
          .array(z.string())
          .optional()
          .describe("Remove label IDs from all cards"),
        assignees: optionalSharedCardFields.assignees.describe(
          "Set assignee on all cards — " +
            ASSIGNEES_DESCRIPTION.replace(/^Card assignee - /, ""),
        ),
        priority: optionalSharedCardFields.priority.describe(
          "Set priority on all cards",
        ),
        dueDate: optionalSharedCardFields.dueDate.describe(
          "Set or clear due date on all cards (ISO 8601 date or datetime, or null)",
        ),
      })
      .refine(
        (data) =>
          !(
            data.labelIds !== undefined &&
            (data.addLabelIds !== undefined ||
              data.removeLabelIds !== undefined)
          ),
        {
          message:
            "labelIds is mutually exclusive with addLabelIds and removeLabelIds",
        },
      ),
    execute: async ({ label: _label, ...input }) =>
      asToolResult(async () => {
        const results = await bulkUpdateCards(db, ctx, input);
        const succeeded = results.filter((r) => r.success).length;

        return {
          results,
          summary: {
            total: results.length,
            succeeded,
            failed: results.length - succeeded,
          },
        };
      }),
  });

  return {
    listAgents,
    listBoards,
    getBoardState,
    getCard: getCardTool,
    createCard: createCardTool,
    updateCard: updateCardTool,
    moveCard: moveCardTool,
    copyCard: copyCardTool,
    deleteCard,
    bulkEditCards,
    listComments: listCommentsTool,
    createComment: createCommentTool,
    updateComment: updateCommentTool,
    deleteComment,
  };
}

export function createBoardReadTools(scope: KanbanScope, frontendUrl: string) {
  const listBoards = shareTool(
    "kanban.listBoards",
    tool({
      description: "List all kanban boards in the current workspace.",
      inputSchema: z.object({}),
      execute: async () =>
        (await listBoardRows(db, scope)).map(
          ({ id, name, description, labels, createdAt }) => ({
            id,
            name,
            description,
            labels,
            createdAt,
          }),
        ),
    }),
  );

  const getBoardState = shareTool(
    "kanban.getBoardState",
    tool({
      description:
        "Get the state of a kanban board including columns with nested card summaries (id, title, position, labelIds, assignees, dueDate, priority, updatedAt) and labels. Use getCard, when available, to fetch full card details.",
      inputSchema: z.object({
        boardId: z.string().describe("The ID of the board to get state for"),
        label: z.string().describe("The board name (for display purposes)"),
      }),
      execute: async ({ boardId }) =>
        asToolResult(async () => {
          const { board, columns } = await readBoardState(db, scope, boardId);
          const url = buildResourceUrl(
            frontendUrl,
            scope.orgId,
            scope.workspaceId,
            `boards/${boardId}`,
          );

          return {
            board,
            columns: columns.map(({ cards, ...column }) => ({
              ...column,
              cards: cards.map((card) => ({
                id: card.id,
                columnId: card.columnId,
                title: card.title,
                position: card.position,
                labelIds: card.labelIds,
                assignees: card.assignees,
                dueDate: card.dueDate,
                priority: card.priority,
                updatedAt: card.updatedAt,
              })),
            })),
            labels: board.labels,
            url,
          };
        }),
    }),
  );

  return { listBoards, getBoardState };
}
