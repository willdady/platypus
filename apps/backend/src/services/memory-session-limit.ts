import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { Tx } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionMessage as agentSessionMessageTable,
  workspace as workspaceTable,
} from "../db/schema.ts";

export const MEMORY_RECENT_SESSION_LIMIT = 5;
export const MEMORY_RECENT_SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

type SessionForLimit = {
  id: string;
  agentId: string;
  triggerRunId: string | null;
  a2aEndpointId: string | null;
  lastTurnAt: Date | null;
  createdAt: Date;
};

const activeAtOf = (session: SessionForLimit): Date =>
  session.lastTurnAt ?? session.createdAt;

/**
 * When Memory is turned on (`memoryExtractionProviderId` null to a value), mark
 * messages of every Session outside the read limit so extraction never reads
 * them. Reads the old setting under a row lock, so two concurrent turns-on
 * cannot both mark. Messages already read (at or before `lastMemoryProcessedAt`)
 * stay unmarked.
 */
export const applyMemoryLimitOnEnable = async (
  exec: Tx,
  workspaceId: string,
  nextExtractionProviderId: string | null | undefined,
): Promise<void> => {
  if (!nextExtractionProviderId) return;

  const [workspace] = await exec
    .select({
      memoryExtractionProviderId: workspaceTable.memoryExtractionProviderId,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("update");
  if (!workspace || workspace.memoryExtractionProviderId != null) return;

  const sessions = await exec
    .select({
      id: agentSessionTable.id,
      agentId: agentSessionTable.agentId,
      triggerRunId: agentSessionTable.triggerRunId,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      lastTurnAt: agentSessionTable.lastTurnAt,
      createdAt: agentSessionTable.createdAt,
    })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.workspaceId, workspaceId));

  const cutoff = Date.now() - MEMORY_RECENT_SESSION_DAYS * DAY_MS;
  const eligibleByAgent = new Map<string, SessionForLimit[]>();
  for (const session of sessions) {
    if (session.triggerRunId != null || session.a2aEndpointId != null) {
      continue;
    }
    if (activeAtOf(session).getTime() < cutoff) continue;
    const eligible = eligibleByAgent.get(session.agentId) ?? [];
    eligible.push(session);
    eligibleByAgent.set(session.agentId, eligible);
  }

  const inside = new Set<string>();
  for (const eligible of eligibleByAgent.values()) {
    eligible.sort(
      (a, b) =>
        activeAtOf(b).getTime() - activeAtOf(a).getTime() ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );
    for (const session of eligible.slice(0, MEMORY_RECENT_SESSION_LIMIT)) {
      inside.add(session.id);
    }
  }

  const outsideIds = sessions
    .filter((session) => !inside.has(session.id))
    .map((session) => session.id);
  if (outsideIds.length === 0) return;

  await exec
    .update(agentSessionMessageTable)
    .set({ memoryExcluded: true })
    .from(agentSessionTable)
    .where(
      and(
        inArray(agentSessionTable.id, outsideIds),
        eq(agentSessionMessageTable.agentSessionId, agentSessionTable.id),
        or(
          isNull(agentSessionTable.lastMemoryProcessedAt),
          gt(
            agentSessionMessageTable.createdAt,
            agentSessionTable.lastMemoryProcessedAt,
          ),
        ),
      ),
    );
};
