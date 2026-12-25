export const lastActiveAtOf = (agentSession: {
  lastTurnAt: Date | null;
  createdAt: Date;
}): Date => agentSession.lastTurnAt ?? agentSession.createdAt;
