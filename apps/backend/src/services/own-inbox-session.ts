export const isOwnInboxSession = (session: {
  triggerRunId?: string | null;
  a2aEndpointId?: string | null;
  parentAgentSessionId?: string | null;
}): boolean =>
  !session.triggerRunId &&
  !session.a2aEndpointId &&
  !session.parentAgentSessionId;
