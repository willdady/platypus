import { convertToModelMessages, type UserModelMessage } from "ai";
import {
  delegatedCallsOf,
  taskResultOutcomeSchema,
  type TaskResultData,
} from "@platypus/schemas";
import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import { joinCausation } from "../event-causation.ts";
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
  giveBackInboxEntry,
  takeInboxEntries,
  type InboxRow,
} from "./agent-session-inbox.ts";
import { delegatedAuthority } from "./delegated-authority.ts";
import { errorLogFields } from "./error-log-fields.ts";
import { logger } from "../logger.ts";
import type { PlatypusUIMessage } from "../types.ts";
import {
  inboxTextOfParts,
  loadTaskResultAgentNames,
  taskResultToModelMessage,
} from "./task-result.ts";

export type InboxSteeringOptions = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  claimToken: string;
  // why: each request a parent Agent sends has its own loop chain
  delegated?: boolean;
  origin: string;
  passthroughFileTypes: readonly string[];
  textBudgetChars: number;
  activePathMessages?: readonly PlatypusUIMessage[];
  // why: the reply being written is not among the Active path's messages yet
  liveDelegatedCalls?: () => Iterable<[string, string]>;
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

// why: before the model reads it, so no Tool call it leads to is without its chain
const joinRequestChain = async ({
  agentSessionId,
  parentTurnId,
}: InboxRow): Promise<void> => {
  const [session] = await db
    .select({ parentAgentSessionId: agentSessionTable.parentAgentSessionId })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.id, agentSessionId));
  if (!session?.parentAgentSessionId) return;
  const { causingAgentIds, originatingTriggerId } = await delegatedAuthority(
    session.parentAgentSessionId,
    parentTurnId ?? undefined,
  );
  joinCausation(causingAgentIds, originatingTriggerId);
};

export const createInboxSteering = (
  options: InboxSteeringOptions,
): DriveSteering => {
  const { agentSessionId, claimToken } = options;

  const giveBack = (id: string) =>
    giveBackInboxEntry({ agentSessionId, claimToken, id });

  const servedPartsFor = (
    entry: Pick<InboxRow, "id" | "parts">,
  ): InboxRow["parts"] =>
    rewriteStorageUrls(
      [{ id: entry.id, role: "user", parts: entry.parts }],
      backendBaseUrl(),
    )[0]?.parts ?? entry.parts;

  const readInboxInner = async (
    steering: RunSteering,
    partsById: Map<string, InboxRow["parts"]>,
    taskResultsById: Map<string, TaskResultData>,
  ): Promise<void> => {
    const taken = await takeInboxEntries({
      agentSessionId,
      claimToken,
      delegatedCalls: [
        ...delegatedCallsOf(options.activePathMessages ?? []),
        ...(options.liveDelegatedCalls?.() ?? []),
      ],
    });

    const taskAgentNames = await loadTaskResultAgentNames(
      db,
      taken
        .map((entry) => entry.taskAgentSessionId)
        .filter((id): id is string => id !== null),
    );

    for (const entry of taken) {
      if (entry.kind === "task_result") {
        const outcome = taskResultOutcomeSchema.safeParse(entry.taskOutcome);
        const taskAgentSessionId = entry.taskAgentSessionId;
        if (!outcome.success || taskAgentSessionId === null) {
          await giveBack(entry.id);
          logger.error(
            { agentSessionId, inboxEntryId: entry.id },
            "Failed to prepare a task result Inbox entry",
          );
          continue;
        }
        const data: TaskResultData = {
          agentSessionId: taskAgentSessionId,
          agentName:
            taskAgentNames.get(taskAgentSessionId) ?? "the delegated Agent",
          outcome: outcome.data,
          text: inboxTextOfParts(entry.parts),
          turnId: entry.taskTurnId ?? undefined,
          requests: entry.taskRequests ?? undefined,
        };
        const message = taskResultToModelMessage(data, options.textBudgetChars);
        taskResultsById.set(entry.id, data);
        void steering.steer(message, entry.id).then(
          async (delivery) => {
            if (delivery.type === "delivered") return;
            await giveBack(entry.id);
          },
          async (error: unknown) => {
            await giveBack(entry.id);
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
        if (options.delegated) await joinRequestChain(entry);
      } catch (error) {
        await giveBack(entry.id);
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
          await giveBack(entry.id);
        },
        async (error: unknown) => {
          await giveBack(entry.id);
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
