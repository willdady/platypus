import type { TriggerRunDetail } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";

export const TRIGGER_RUN_FIXTURE_STARTED_AT = 1_767_258_000_000;

export function triggerRunDetail(
  over: Partial<TriggerRunDetail> = {},
): TriggerRunDetail {
  return {
    id: "run-1",
    triggerId: "trigger-1",
    triggerName: "Nightly digest",
    status: "success",
    eventType: null,
    eventData: null,
    startedAt: new Date(TRIGGER_RUN_FIXTURE_STARTED_AT),
    completedAt: new Date(TRIGGER_RUN_FIXTURE_STARTED_AT + 90_000),
    errorMessage: null,
    stats: {
      steps: 2,
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
    },
    unloadedToolSets: [],
    failedToolCalls: 0,
    createdAt: new Date(TRIGGER_RUN_FIXTURE_STARTED_AT),
    finalText: null,
    hasSession: true,
    eventsTruncated: false,
    ...over,
  };
}

export function serializedTriggerRunDetail(
  over: Partial<TriggerRunDetail> = {},
): Serialized<TriggerRunDetail> {
  return JSON.parse(
    JSON.stringify(triggerRunDetail(over)),
  ) as Serialized<TriggerRunDetail>;
}
