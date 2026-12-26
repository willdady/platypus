import { convertToModelMessages, type UserModelMessage } from "ai";
import { and, eq, exists, inArray, isNull, ne, or } from "drizzle-orm";
import {
  taskResultOutcomeSchema,
  type TaskResultData,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
} from "../db/schema.ts";
import { inlineFileUrls, rewriteStorageUrls } from "../storage/utils.ts";
import { backendBaseUrl } from "../base-urls.ts";
import { normalizeFileParts } from "./file-gate.ts";
import { convertDataPart } from "../sandbox/upload-note.ts";
import {
  createRunSteering,
  type DriveSteering,
  type RunSteering,
  type SteeringAttempt,
} from "../runs/steering.ts";
import {
  markInboxEntriesDelivered,
  savedSteeringEntryIds,
} from "./steering-message.ts";
import { errorLogFields } from "./error-log-fields.ts";
import { logger } from "../logger.ts";
import type { PlatypusUIMessage } from "../types.ts";
import {
  inboxTextOfParts,
  loadTaskResultAgentNames,
  taskResultToModelMessage,
} from "./task-result.ts";

type InboxRow = typeof agentSessionInboxTable.$inferSelect;

export type InboxSteeringOptions = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  claimToken: string;
  origin: string;
  passthroughFileTypes: readonly string[];
  textBudgetChars: number;
  activePathMessages?: readonly PlatypusUIMessage[];
  liveDelegatedSessionIds?: () => Iterable<string>;
};

const messageForEntry = async (
  entry: InboxRow,
  options: InboxSteeringOptions,
): Promise<UserModelMessage> => {
  const [inlined] = await inlineFileUrls(
    [{ id: entry.id, role: "user", parts: entry.parts }],
    options.origin,
    {
      orgId: options.orgId,
      workspaceId: options.workspaceId,
      agentSessionId: options.agentSessionId,
    },
  );
  if (!inlined) throw new Error("inlineFileUrls returned no message");
  const { messages } = await normalizeFileParts(
    [inlined],
    [...options.passthroughFileTypes],
    { maxExtractedTextChars: options.textBudgetChars },
  );
  const modelMessages = await convertToModelMessages(messages, {
    ignoreIncompleteToolCalls: true,
    convertDataPart,
  });
  const modelMessage = modelMessages[0];
  if (!modelMessage || modelMessage.role !== "user") {
    throw new Error("A steering entry did not convert to a user message");
  }
  return modelMessage;
};

export const createInboxSteering = (
  options: InboxSteeringOptions,
): DriveSteering => {
  const { agentSessionId, claimToken } = options;

  const releaseTakenBy = async (id: string): Promise<void> => {
    try {
      await db
        .update(agentSessionInboxTable)
        .set({ takenBy: null, updatedAt: new Date() })
        .where(
          and(
            eq(agentSessionInboxTable.agentSessionId, agentSessionId),
            eq(agentSessionInboxTable.id, id),
            eq(agentSessionInboxTable.takenBy, claimToken),
          ),
        );
    } catch (error) {
      logger.error(
        {
          agentSessionId,
          inboxEntryId: id,
          ...errorLogFields(error),
        },
        "Failed to release a steering Inbox entry",
      );
    }
  };

  const sessionHoldsClaim = () =>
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
    );

  const servedPartsFor = (
    entry: Pick<InboxRow, "id" | "parts">,
  ): InboxRow["parts"] =>
    rewriteStorageUrls(
      [{ id: entry.id, role: "user", parts: entry.parts }],
      backendBaseUrl(),
    )[0]?.parts ?? entry.parts;

  const delegatedSessionIds = (): Set<string> => {
    const ids = new Set<string>();
    for (const message of options.activePathMessages ?? []) {
      const mapping = message.metadata?.delegatedSessions;
      if (mapping) for (const id of Object.values(mapping)) ids.add(id);
    }
    for (const id of options.liveDelegatedSessionIds?.() ?? []) ids.add(id);
    return ids;
  };

  const readInboxInner = async (
    steering: RunSteering,
    partsById: Map<string, InboxRow["parts"]>,
    taskResultsById: Map<string, TaskResultData>,
  ): Promise<void> => {
    const takenUsers = await db
      .update(agentSessionInboxTable)
      .set({ takenBy: claimToken, updatedAt: new Date() })
      .where(
        and(
          eq(agentSessionInboxTable.agentSessionId, agentSessionId),
          eq(agentSessionInboxTable.kind, "user"),
          eq(agentSessionInboxTable.delivery, "steer"),
          eq(agentSessionInboxTable.state, "waiting"),
          or(
            isNull(agentSessionInboxTable.takenBy),
            ne(agentSessionInboxTable.takenBy, claimToken),
          ),
          sessionHoldsClaim(),
        ),
      )
      .returning();

    const eligibleDelegatedIds = delegatedSessionIds();
    const taskCandidates = await db
      .select({
        id: agentSessionInboxTable.id,
        taskAgentSessionId: agentSessionInboxTable.taskAgentSessionId,
      })
      .from(agentSessionInboxTable)
      .where(
        and(
          eq(agentSessionInboxTable.agentSessionId, agentSessionId),
          eq(agentSessionInboxTable.kind, "task_result"),
          eq(agentSessionInboxTable.state, "waiting"),
          or(
            isNull(agentSessionInboxTable.takenBy),
            ne(agentSessionInboxTable.takenBy, claimToken),
          ),
        ),
      );
    const eligibleTaskIds = taskCandidates
      .filter(
        (row) =>
          row.taskAgentSessionId !== null &&
          eligibleDelegatedIds.has(row.taskAgentSessionId),
      )
      .map((row) => row.id);
    const takenTasks =
      eligibleTaskIds.length === 0
        ? []
        : await db
            .update(agentSessionInboxTable)
            .set({ takenBy: claimToken, updatedAt: new Date() })
            .where(
              and(
                eq(agentSessionInboxTable.agentSessionId, agentSessionId),
                eq(agentSessionInboxTable.kind, "task_result"),
                eq(agentSessionInboxTable.state, "waiting"),
                inArray(agentSessionInboxTable.id, eligibleTaskIds),
                or(
                  isNull(agentSessionInboxTable.takenBy),
                  ne(agentSessionInboxTable.takenBy, claimToken),
                ),
                sessionHoldsClaim(),
              ),
            )
            .returning();

    const taken = [...takenUsers, ...takenTasks];
    if (taken.length === 0) return;
    taken.sort(
      (left, right) =>
        left.position - right.position || left.id.localeCompare(right.id),
    );

    let saved: Set<string>;
    try {
      saved = await savedSteeringEntryIds({
        database: db,
        agentSessionId,
        ids: taken.map((entry) => entry.id),
      });
    } catch (error) {
      // why: nothing was steered yet, so the next step can take these again
      await Promise.all(taken.map((entry) => releaseTakenBy(entry.id)));
      throw error;
    }

    const taskAgentNames = await loadTaskResultAgentNames(
      db,
      takenTasks
        .map((entry) => entry.taskAgentSessionId)
        .filter((id): id is string => id !== null),
    );

    for (const entry of taken) {
      if (saved.has(entry.id)) {
        try {
          await markInboxEntriesDelivered({
            database: db,
            agentSessionId,
            ids: [entry.id],
          });
        } catch (error) {
          logger.error(
            {
              agentSessionId,
              inboxEntryId: entry.id,
              ...errorLogFields(error),
            },
            "Failed to mark a saved steering Inbox entry delivered",
          );
        }
        continue;
      }

      if (entry.kind === "task_result") {
        const outcome = taskResultOutcomeSchema.safeParse(entry.taskOutcome);
        const taskAgentSessionId = entry.taskAgentSessionId;
        if (!outcome.success || taskAgentSessionId === null) {
          await releaseTakenBy(entry.id);
          logger.error(
            { agentSessionId, inboxEntryId: entry.id },
            "Failed to prepare a task result Inbox entry",
          );
          continue;
        }
        const data: TaskResultData = {
          agentSessionId: taskAgentSessionId,
          agentName:
            taskAgentNames.get(taskAgentSessionId) ??
            "the delegated Agent",
          outcome: outcome.data,
          text: inboxTextOfParts(entry.parts),
        };
        const message = taskResultToModelMessage(data, options.textBudgetChars);
        taskResultsById.set(entry.id, data);
        void steering.steer(message, entry.id).then(
          async (delivery) => {
            if (delivery.type === "delivered") return;
            await releaseTakenBy(entry.id);
          },
          async (error: unknown) => {
            await releaseTakenBy(entry.id);
            logger.error(
              {
                agentSessionId,
                inboxEntryId: entry.id,
                ...errorLogFields(error),
              },
              "Failed to steer a task result into a running reply",
            );
          },
        );
        continue;
      }

      let message: UserModelMessage;
      try {
        message = await messageForEntry(entry, options);
      } catch (error) {
        await releaseTakenBy(entry.id);
        logger.error(
          {
            agentSessionId,
            inboxEntryId: entry.id,
            ...errorLogFields(error),
          },
          "Failed to prepare a steering Inbox entry",
        );
        continue;
      }

      partsById.set(entry.id, servedPartsFor(entry));
      void steering.steer(message, entry.id).then(
        async (outcome) => {
          if (outcome.type === "delivered") return;
          await releaseTakenBy(entry.id);
        },
        async (error: unknown) => {
          await releaseTakenBy(entry.id);
          logger.error(
            {
              agentSessionId,
              inboxEntryId: entry.id,
              ...errorLogFields(error),
            },
            "Failed to steer a running reply",
          );
        },
      );
    }
  };

  return {
    startAttempt: (): SteeringAttempt => {
      const steering = createRunSteering();
      const partsById = new Map<string, InboxRow["parts"]>();
      const taskResultsById = new Map<string, TaskResultData>();
      return {
        streamOptions: steering.streamOptions,
        deliveredMessages: steering.deliveredMessages,
        steeringParts: (entryId) => partsById.get(entryId),
        taskResult: (entryId) => taskResultsById.get(entryId),
        readInbox: async () => {
          try {
            await readInboxInner(steering, partsById, taskResultsById);
          } catch (error) {
            logger.error(
              { agentSessionId, ...errorLogFields(error) },
              "Failed to read the steering Inbox",
            );
          }
        },
      };
    },
  };
};
