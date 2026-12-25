import { and, eq } from "drizzle-orm";
import { trigger as triggerTable } from "../db/schema.ts";
import { debounceTriggerExecution } from "./event-trigger-debounce.ts";
import { narrowTriggerConfig } from "./trigger.ts";
import { logger } from "../logger.ts";
import {
  currentCausingAgents,
  currentOriginatingTrigger,
} from "../event-causation.ts";
import type {
  EventTriggerEventPayload,
  WebhookEventPayload,
} from "@platypus/schemas";
import { webhookEventEntity, webhookEventScope } from "@platypus/schemas";
import { errorMessage } from "../utils/error-message.ts";
import type { FollowUpTx } from "../db/transaction.ts";
import { enqueueWebhookEvents } from "./outbox.ts";

const SHARED_BUCKET = "unknown";

export async function dispatchWebhookEvent(
  transaction: FollowUpTx,
  orgId: string,
  workspaceId: string,
  payload: WebhookEventPayload,
): Promise<void> {
  try {
    await enqueueWebhookEvents(transaction, {
      orgId,
      workspaceId,
      payload,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error(
      {
        workspaceId,
        event: payload.event,
        error: errorMessage(error),
      },
      "Webhook event dispatch failed unexpectedly",
    );
    throw error;
  }
}

export async function dispatchEvent(
  transaction: FollowUpTx,
  orgId: string,
  workspaceId: string,
  payload: EventTriggerEventPayload,
): Promise<void> {
  const { event } = payload;
  const causingAgents = currentCausingAgents();
  const originatingTriggerId = currentOriginatingTrigger();

  const logDecision = (
    trigger: { id: string; agentId: string | null },
    decision:
      "queued" | "skipped_self_actor" | "suppressed" | "skipped_inactive",
  ): void => {
    logger.info(
      {
        event,
        workspaceId,
        triggerId: trigger.id,
        triggerAgentId: trigger.agentId,
        causingAgents: [...causingAgents],
        originatingTriggerId,
        decision,
      },
      "Event trigger dispatch decision",
    );
  };

  const entity = webhookEventEntity(payload);
  const scope = webhookEventScope(payload);
  const breakerEntityId = entity.kind === "entity" ? entity.id : undefined;

  try {
    await enqueueWebhookEvents(transaction, {
      orgId,
      workspaceId,
      payload,
      timestamp: new Date().toISOString(),
    });

    const eventTriggers = await transaction
      .select()
      .from(triggerTable)
      .where(
        and(
          eq(triggerTable.workspaceId, workspaceId),
          eq(triggerTable.type, "event"),
          eq(triggerTable.enabled, true),
        ),
      );

    for (const trigger of eventTriggers) {
      let typed: ReturnType<typeof narrowTriggerConfig>;
      try {
        typed = narrowTriggerConfig(trigger);
      } catch (error) {
        logger.error(
          {
            triggerId: trigger.id,
            error: errorMessage(error),
          },
          "Skipped a malformed event trigger",
        );
        continue;
      }
      if (typed.type !== "event") continue;
      const triggerConfig = typed.config;
      if (!triggerConfig.events.includes(event)) continue;

      if (
        triggerConfig.filters?.boardId &&
        scope.boardId !== triggerConfig.filters.boardId
      ) {
        continue;
      }
      if (
        triggerConfig.filters?.columnId &&
        scope.columnId !== triggerConfig.filters.columnId
      ) {
        continue;
      }
      if (
        payload.event === "card.updated" &&
        triggerConfig.filters?.changedFields
      ) {
        const filterFields = triggerConfig.filters.changedFields;
        if (
          !payload.data.changedFields.some((field): boolean =>
            filterFields.includes(field),
          )
        ) {
          continue;
        }
      }

      if (trigger.agentId && causingAgents.includes(trigger.agentId)) {
        logDecision(trigger, "skipped_self_actor");
        continue;
      }

      const debounceKey = `${trigger.id}:${
        entity.kind === "entity" ? entity.id : SHARED_BUCKET
      }`;

      await debounceTriggerExecution(transaction, {
        key: debounceKey,
        trigger: { id: trigger.id, agentId: trigger.agentId },
        orgId,
        workspaceId,
        eventContext: { payload, entityId: breakerEntityId },
        event,
        causingAgents: [...causingAgents],
        originatingTriggerId,
      });
      logDecision(trigger, "queued");
    }
  } catch (error) {
    logger.error(
      {
        workspaceId,
        event,
        error: errorMessage(error),
      },
      "Event dispatch failed unexpectedly",
    );
    throw error;
  }
}
