import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { webhookEventChangedFields } from "@platypus/schemas";
import { outbox as outboxTable } from "../db/schema.ts";
import { logger } from "../logger.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  type Database,
  type FollowUpTx,
} from "../db/transaction.ts";
import type { EventContext } from "./trigger-firing.ts";
import {
  clearOutboxTimers,
  EVENT_TRIGGER_DEBOUNCE_MS,
  EVENT_TRIGGER_MAX_AGE_AFTER_WINDOW_MS,
  scheduleOutboxAttempt,
  type EventTriggerOutboxPayload,
} from "./outbox.ts";

export const DEBOUNCE_MS = EVENT_TRIGGER_DEBOUNCE_MS;

const mergedEventContext = (
  pending: EventContext | undefined,
  incoming: EventContext,
): EventContext => {
  if (incoming.payload.event !== "card.updated") return incoming;
  const pendingFields = pending && webhookEventChangedFields(pending.payload);
  if (!pendingFields) return incoming;

  return {
    ...incoming,
    payload: {
      event: "card.updated",
      data: {
        ...incoming.payload.data,
        changedFields: [
          ...new Set([
            ...pendingFields,
            ...incoming.payload.data.changedFields,
          ]),
        ],
      },
    },
  };
};

export type DebounceTriggerInput = {
  key: string;
  trigger: { id: string; agentId: string | null };
  orgId: string;
  workspaceId: string;
  eventContext: EventContext;
  event: string;
  causingAgents: string[];
  originatingTriggerId?: string;
};

export async function debounceTriggerExecution(
  database: Database | FollowUpTx,
  input: DebounceTriggerInput,
): Promise<{ coalesced: boolean; eventsFolded: number }> {
  const { key, trigger, eventContext, event } = input;
  return transactionWithFollowUp(database, (transaction) =>
    queuePending(transaction, { key, trigger, eventContext, event, input }),
  );
}

async function queuePending(
  transaction: FollowUpTx,
  {
    key,
    trigger,
    eventContext,
    event,
    input,
  }: {
    key: string;
    trigger: { id: string; agentId: string | null };
    eventContext: EventContext;
    event: string;
    input: DebounceTriggerInput;
  },
): Promise<{ coalesced: boolean; eventsFolded: number }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = new Date();
    const availableAt = new Date(now.getTime() + DEBOUNCE_MS);
    const expiresAt = new Date(
      availableAt.getTime() + EVENT_TRIGGER_MAX_AGE_AFTER_WINDOW_MS,
    );
    const [existing] = await transaction
      .select()
      .from(outboxTable)
      .where(
        and(
          eq(outboxTable.kind, "event_trigger"),
          eq(outboxTable.key, key),
          eq(outboxTable.status, "pending"),
        ),
      )
      .limit(1)
      .for("update");

    if (existing) {
      const pendingPayload = existing.payload as EventTriggerOutboxPayload;
      const mergedContext = mergedEventContext(
        pendingPayload.eventContext,
        eventContext,
      );
      const eventsFolded = pendingPayload.eventsFolded + 1;
      const payload: EventTriggerOutboxPayload = buildPayload(
        input,
        trigger,
        event,
        mergedContext,
        eventsFolded,
      );
      const [updated] = await transaction
        .update(outboxTable)
        .set({ payload, availableAt, expiresAt })
        .where(
          and(
            eq(outboxTable.id, existing.id),
            eq(outboxTable.status, "pending"),
          ),
        )
        .returning({ id: outboxTable.id });
      if (!updated) continue;
      logger.info(
        { debounceKey: key, triggerId: trigger.id, eventsFolded },
        "Event trigger burst coalesced",
      );
      scheduleAfterCommit(transaction, updated.id, availableAt, now);
      return { coalesced: true, eventsFolded };
    }

    const payload = buildPayload(input, trigger, event, eventContext, 1);
    const [inserted] = await transaction
      .insert(outboxTable)
      .values({
        id: nanoid(),
        kind: "event_trigger",
        key,
        workspaceId: input.workspaceId,
        payload,
        status: "pending",
        availableAt,
        expiresAt,
      })
      .onConflictDoNothing()
      .returning({ id: outboxTable.id });
    if (!inserted) continue;
    scheduleAfterCommit(transaction, inserted.id, availableAt, now);
    return { coalesced: false, eventsFolded: 1 };
  }
  throw new Error(`Failed to queue event trigger '${key}'`);
}

const buildPayload = (
  input: DebounceTriggerInput,
  trigger: { id: string; agentId: string | null },
  event: string,
  eventContext: EventContext,
  eventsFolded: number,
): EventTriggerOutboxPayload => ({
  orgId: input.orgId,
  workspaceId: input.workspaceId,
  triggerId: trigger.id,
  triggerAgentId: trigger.agentId,
  event,
  entityId: eventContext.entityId,
  eventContext,
  causingAgents: input.causingAgents,
  originatingTriggerId: input.originatingTriggerId,
  eventsFolded,
});

const scheduleAfterCommit = (
  transaction: FollowUpTx,
  id: string,
  availableAt: Date,
  queuedAt: Date,
): void => {
  const delay = Math.max(0, availableAt.getTime() - queuedAt.getTime());
  afterCommit(transaction, () => scheduleOutboxAttempt(id, delay));
};

export function clearPendingTriggers(): void {
  clearOutboxTimers();
}
