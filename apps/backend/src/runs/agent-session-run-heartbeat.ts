import { and, eq, gte, lt, ne, or } from "drizzle-orm";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import type { AgentSessionStatus } from "@platypus/schemas";

export const RUN_HEARTBEAT_INTERVAL_MS = 15_000;

// why: four missed beats, so a slow write or a busy event loop isn't read as a dead run
export const RUN_HEARTBEAT_STALE_MS = 4 * RUN_HEARTBEAT_INTERVAL_MS;

export const runHeartbeatCutoff = (now: number = Date.now()): Date =>
  new Date(now - RUN_HEARTBEAT_STALE_MS);

export const agentSessionRunStale = (cutoff: Date) =>
  lt(agentSessionTable.runHeartbeatAt, cutoff);

export const liveAgentSessionRun = (now: number = Date.now()) =>
  and(
    eq(agentSessionTable.status, "running"),
    gte(agentSessionTable.runHeartbeatAt, runHeartbeatCutoff(now)),
  );

export const notLiveAgentSessionRun = (now: number = Date.now()) =>
  or(
    ne(agentSessionTable.status, "running"),
    agentSessionRunStale(runHeartbeatCutoff(now)),
  );

export const agentSessionRunIsLive = (
  agentSession: { status: AgentSessionStatus; runHeartbeatAt: Date },
  now: number = Date.now(),
): boolean =>
  agentSession.status === "running" &&
  agentSession.runHeartbeatAt >= runHeartbeatCutoff(now);
