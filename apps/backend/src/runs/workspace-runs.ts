import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import {
  a2aTask as a2aTaskTable,
  chat as chatTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import { chatRunIsLive, runHeartbeatCutoff } from "./chat-run-heartbeat.ts";
import { cancelRun, type CancelRunOptions } from "./run-cancel.ts";
import { runRegistry } from "./run-registry.ts";

const LIVE_RUN_POLL_MS = 25;
const CANCEL_RETRY_MS = 1_000;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

type ChatHeartbeat = Parameters<typeof chatRunIsLive>[0];

const chatStillLive = (chat: ChatHeartbeat, now: number): boolean =>
  chatRunIsLive(chat, now) ||
  // why: a terminal write can land before the run unregisters; keep waiting for its heartbeat to age out
  (chat.status !== "running" && chat.runHeartbeatAt >= runHeartbeatCutoff(now));

const runStillLive = (
  runId: string,
  chat: ChatHeartbeat | null,
  now: number,
): boolean =>
  runRegistry.has(runId) || (chat !== null && chatStillLive(chat, now));

const liveWorkspaceRuns = async (
  executor: Executor,
  workspaceIds: readonly string[],
): Promise<Map<string, CancelRunOptions>> => {
  const live = new Map<string, CancelRunOptions>();
  if (workspaceIds.length === 0) return live;
  const now = Date.now();

  const runningChats = await executor
    .select({
      id: chatTable.id,
      status: chatTable.status,
      runHeartbeatAt: chatTable.runHeartbeatAt,
    })
    .from(chatTable)
    .where(
      and(
        inArray(chatTable.workspaceId, workspaceIds),
        eq(chatTable.status, "running"),
      ),
    );
  const liveChatIds = new Set<string>();
  for (const chat of runningChats) {
    if (runStillLive(chat.id, chat, now)) {
      liveChatIds.add(chat.id);
      live.set(chat.id, {});
    }
  }

  if (liveChatIds.size > 0) {
    const tasks = await executor
      .select({
        chatId: a2aTaskTable.chatId,
        messageId: a2aTaskTable.messageId,
      })
      .from(a2aTaskTable)
      .where(
        and(
          inArray(a2aTaskTable.chatId, [...liveChatIds]),
          isNull(a2aTaskTable.state),
        ),
      );
    for (const task of tasks) {
      live.set(task.chatId, { turnId: task.messageId });
    }
  }

  const runningTriggerRuns = await executor
    .select({
      id: triggerRunTable.id,
      startedAt: triggerRunTable.startedAt,
      chatId: chatTable.id,
      status: chatTable.status,
      runHeartbeatAt: chatTable.runHeartbeatAt,
    })
    .from(triggerRunTable)
    .innerJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
    .leftJoin(chatTable, eq(chatTable.triggerRunId, triggerRunTable.id))
    .where(
      and(
        inArray(triggerTable.workspaceId, workspaceIds),
        eq(triggerRunTable.status, "running"),
      ),
    );
  for (const run of runningTriggerRuns) {
    const chat =
      run.chatId !== null && run.status !== null && run.runHeartbeatAt !== null
        ? { status: run.status, runHeartbeatAt: run.runHeartbeatAt }
        : null;
    const noChatYet = chat === null && run.startedAt >= runHeartbeatCutoff(now);
    if (runStillLive(run.id, chat, now) || noChatYet) {
      if (!live.has(run.id)) live.set(run.id, {});
    }
  }

  return live;
};

export const hasLiveWorkspaceRuns = async (
  executor: Executor,
  workspaceIds: readonly string[],
): Promise<boolean> =>
  (await liveWorkspaceRuns(executor, workspaceIds)).size > 0;

export const stopLiveWorkspaceRuns = async (
  workspaceIds: readonly string[],
): Promise<void> => {
  const requested = new Map<string, { key: string; at: number }>();
  for (;;) {
    const live = await liveWorkspaceRuns(db, workspaceIds);
    if (live.size === 0) return;
    const now = Date.now();
    const pending: [string, CancelRunOptions][] = [];
    for (const [runId, options] of live) {
      const key = options.turnId ?? "";
      const previous = requested.get(runId);
      const due =
        previous?.key !== key ||
        // why: a cancel sent before the other instance held the run can be lost; retry it
        (!runRegistry.has(runId) && now - previous.at >= CANCEL_RETRY_MS);
      if (!due) continue;
      requested.set(runId, { key, at: now });
      pending.push([runId, options]);
    }
    await Promise.all(
      pending.map(([runId, options]) =>
        options.turnId === undefined
          ? cancelRun(runId)
          : cancelRun(runId, options),
      ),
    );
    await pause(LIVE_RUN_POLL_MS);
  }
};
