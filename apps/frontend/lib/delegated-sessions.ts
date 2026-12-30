import type { AgentSessionStatus, DelegatedRequest } from "@platypus/schemas";

export type DelegatedSessionState = {
  status?: AgentSessionStatus;
  requests?: readonly DelegatedRequest[];
};

export type DelegatedRequestState = {
  turnId?: string;
  status?: DelegatedRequest["status"];
  joined?: boolean;
};

// why: one Session can answer several requests, so a row reads its own and never the Session's latest
export function delegatedRequestState(
  session: DelegatedSessionState | undefined,
  toolCallId: string,
  output: unknown,
): DelegatedRequestState {
  const named = (
    typeof output === "object" && output !== null ? output : {}
  ) as { turnId?: unknown; requestId?: unknown };
  const turnId = typeof named.turnId === "string" ? named.turnId : undefined;
  // why: a Session from before requests were recorded only ever held one
  if (!session?.requests?.length) return { turnId, status: session?.status };
  const request = turnId
    ? session.requests.find(
        (candidate) => candidate.turnId === turnId && !candidate.joined,
      )
    : typeof named.requestId === "string"
      ? session.requests.find(
          (candidate) => candidate.messageId === named.requestId,
        )
      : session.requests.findLast(
          (candidate) => candidate.toolCallId === toolCallId,
        );
  return {
    turnId: request?.turnId ?? turnId,
    status: request?.status,
    joined: request?.joined,
  };
}

export function delegatedSessionIdFor(
  metadata: unknown,
  toolCallId: string,
): string | undefined {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const mapping = (metadata as { delegatedSessions?: unknown })
    .delegatedSessions;
  if (typeof mapping !== "object" || mapping === null) return undefined;
  const id = (mapping as Record<string, unknown>)[toolCallId];
  return typeof id === "string" && id ? id : undefined;
}
