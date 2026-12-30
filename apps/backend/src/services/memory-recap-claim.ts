import { eq, sql } from "drizzle-orm";
import { db } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";

export const MEMORY_RECAP_CLAIM_TTL_MS = 10 * 60_000;
export const MEMORY_RECAP_WAIT_POLL_MS = 250;
export const MEMORY_RECAP_WAIT_TIMEOUT_MS = 5_000;

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export const hasLiveRecapClaim = async (
  agentSessionId: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const cutoff = new Date(
    now.getTime() - MEMORY_RECAP_CLAIM_TTL_MS,
  ).toISOString();
  const [row] = await db
    .select({
      live: sql<boolean>`(
        ${agentSessionTable.memoryExtractionStatus} = 'processing'
        AND ${agentSessionTable.memoryClaim} IS NOT NULL
        AND ${agentSessionTable.memoryClaimedAt} IS NOT NULL
        AND ${agentSessionTable.memoryClaimedAt} >= ${cutoff}::timestamp
      )`,
    })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.id, agentSessionId))
    .limit(1);
  return row?.live === true;
};

export const waitForRecapClaimToEnd = async (
  agentSessionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<void> => {
  const signal = options.signal;
  if (signal?.aborted) return;
  const deadline = Date.now() + MEMORY_RECAP_WAIT_TIMEOUT_MS;
  for (;;) {
    if (signal?.aborted) return;
    if (!(await hasLiveRecapClaim(agentSessionId))) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    await sleep(Math.min(MEMORY_RECAP_WAIT_POLL_MS, remaining), signal);
  }
};
