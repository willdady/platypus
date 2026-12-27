import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import {
  a2aTask as a2aTaskTable,
  agentSession as agentSessionTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import {
  agentSessionRunIsLive,
  runHeartbeatCutoff,
} from "./agent-session-run-heartbeat.ts";
import { cancelRun, type CancelRunOptions } from "./run-cancel.ts";
import { runRegistry } from "./run-registry.ts";

const LIVE_RUN_POLL_MS = 25;
const CANCEL_RETRY_MS = 1_000;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

type AgentSessionHeartbeat = Parameters<typeof agentSessionRunIsLive>[0];

const agentSessionStillLive = (
  agentSession: AgentSessionHeartbeat,
  now: number,
): boolean =>
  agentSessionRunIsLive(agentSession, now) ||
  // why: a terminal write can land before the run unregisters; keep waiting for its heartbeat to age out
  (agentSession.status !== "running" &&
    agentSession.runHeartbeatAt >= runHeartbeatCutoff(now));

const runStillLive = (
  runId: string,
  agentSession: AgentSessionHeartbeat | null,
  now: number,
): boolean =>
  runRegistry.has(runId) ||
  (agentSession !== null && agentSessionStillLive(agentSession, now));

const liveWorkspaceRuns = async (
  executor: Executor,
  workspaceIds: readonly string[],
): Promise<Map<string, CancelRunOptions>> => {
  const live = new Map<string, CancelRunOptions>();
  if (workspaceIds.length === 0) return live;
  const now = Date.now();

  const runningAgentSessions = await executor
    .select({
      id: agentSessionTable.id,
      workspaceId: agentSessionTable.workspaceId,
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
    })
    .from(agentSessionTable)
    .where(
      and(
        inArray(agentSessionTable.workspaceId, workspaceIds),
        eq(agentSessionTable.status, "running"),
      ),
    );
  const liveAgentSessionIds = new Set<string>();
  for (const agentSession of runningAgentSessions) {
    if (runStillLive(agentSession.id, agentSession, now)) {
      liveAgentSessionIds.add(agentSession.id);
      live.set(agentSession.id, { workspaceId: agentSession.workspaceId });
    }
  }

  if (liveAgentSessionIds.size > 0) {
    const tasks = await executor
      .select({
        agentSessionId: a2aTaskTable.agentSessionId,
        messageId: a2aTaskTable.messageId,
      })
      .from(a2aTaskTable)
      .where(
        and(
          inArray(a2aTaskTable.agentSessionId, [...liveAgentSessionIds]),
          isNull(a2aTaskTable.state),
        ),
      );
    for (const task of tasks) {
      const session = live.get(task.agentSessionId);
      if (!session) continue;
      live.set(task.agentSessionId, {
        ...session,
        turnId: task.messageId,
      });
    }
  }

  const runningTriggerRuns = await executor
    .select({
      id: triggerRunTable.id,
      startedAt: triggerRunTable.startedAt,
      workspaceId: triggerTable.workspaceId,
      agentSessionId: agentSessionTable.id,
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
    })
    .from(triggerRunTable)
    .innerJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
    .leftJoin(
      agentSessionTable,
      eq(agentSessionTable.triggerRunId, triggerRunTable.id),
    )
    .where(
      and(
        inArray(triggerTable.workspaceId, workspaceIds),
        eq(triggerRunTable.status, "running"),
      ),
    );
  for (const run of runningTriggerRuns) {
    const agentSession =
      run.agentSessionId !== null &&
      run.status !== null &&
      run.runHeartbeatAt !== null
        ? { status: run.status, runHeartbeatAt: run.runHeartbeatAt }
        : null;
    const noAgentSessionYet =
      agentSession === null && run.startedAt >= runHeartbeatCutoff(now);
    if (runStillLive(run.id, agentSession, now) || noAgentSessionYet) {
      if (!live.has(run.id)) {
        live.set(run.id, { workspaceId: run.workspaceId });
      }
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
      pending.map(([runId, options]) => cancelRun(runId, options)),
    );
    await pause(LIVE_RUN_POLL_MS);
  }
};
