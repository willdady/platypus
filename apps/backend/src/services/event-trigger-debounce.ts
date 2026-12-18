import { and, eq } from "drizzle-orm";
import { webhookEventChangedFields } from "@platypus/schemas";
import type { Executor } from "../index.ts";
import { outbox as outboxTable } from "../db/schema.ts";
import { logger } from "../logger.ts";
import type { EventContext } from "./trigger-firing.ts";
import {
  clearOutboxTimers,
  enqueueEventTriggerRow,
  EVENT_TRIGGER_DEBOUNCE_MS,
  EVENT_TRIGGER_MAX_AGE_AFTER_WINDOW_MS,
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
  database: Executor,
  input: DebounceTriggerInput,
): Promise<{ coalesced: boolean; eventsFolded: number }> {
  const { key, trigger, eventContext, event } = input;
  const [existing] = await database
    .select()
    .from(outboxTable)
    .where(
      and(
        eq(outboxTable.kind, "event_trigger"),
        eq(outboxTable.key, key),
        eq(outboxTable.status, "pending"),
      ),
    )
    .limit(1);

  const pendingPayload = existing?.payload as
    EventTriggerOutboxPayload | undefined;
  const mergedContext = mergedEventContext(
    pendingPayload?.eventContext,
    eventContext,
  );
  const eventsFolded = (pendingPayload?.eventsFolded ?? 0) + 1;
  const coalesced = existing !== undefined;

  if (coalesced) {
    logger.info(
      { debounceKey: key, triggerId: trigger.id, eventsFolded },
      "Event trigger burst coalesced",
    );
  }

  const now = new Date();
  const availableAt = new Date(now.getTime() + DEBOUNCE_MS);
  const expiresAt = new Date(
    availableAt.getTime() + EVENT_TRIGGER_MAX_AGE_AFTER_WINDOW_MS,
  );
  const payload: EventTriggerOutboxPayload = {
    orgId: input.orgId,
    workspaceId: input.workspaceId,
    triggerId: trigger.id,
    triggerAgentId: trigger.agentId,
    event,
    entityId: input.eventContext.entityId,
    eventContext: mergedContext,
    causingAgents: input.causingAgents,
    originatingTriggerId: input.originatingTriggerId,
    eventsFolded,
  };
  const queued = await enqueueEventTriggerRow(database, {
    key,
    workspaceId: input.workspaceId,
    payload,
    availableAt,
    expiresAt,
    coalesced,
  });
  return { coalesced: queued.coalesced, eventsFolded: queued.eventsFolded };
}

export function clearPendingTriggers(): void {
  clearOutboxTimers();
}
