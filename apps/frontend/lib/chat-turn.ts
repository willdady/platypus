import type { ModelSelection } from "@/hooks/use-model-selection";

export const CHAT_SELECTION_ERROR = "Please select an Agent to start the chat";

export const CHAT_AGENT_UNAVAILABLE_ERROR =
  "This chat's Agent is no longer available in this workspace, so it can't be continued.";

export type TurnRequest =
  { ok: true; body: Record<string, unknown> } | { ok: false; reason: string };

export function turnRequest({
  selection: { agentId },
  search,
}: {
  selection: ModelSelection;
  search: boolean;
}): TurnRequest {
  if (!agentId) return { ok: false, reason: CHAT_SELECTION_ERROR };
  return { ok: true, body: { agentId, search } };
}
