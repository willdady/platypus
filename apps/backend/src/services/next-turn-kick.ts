import { logger } from "../logger.ts";
import { runRegistry } from "../runs/run-registry.ts";

// why: a saved result or a finished run may start the next Turn, but never before its transaction commits or while shutting down
export const kickNextInboxTurn = ({
  agentSessionId,
  workspaceId,
}: {
  agentSessionId: string;
  workspaceId: string;
}): void => {
  setImmediate(() => {
    if (runRegistry.stopping) return;
    void import("./agent-session-inbox.ts")
      .then(({ startNextTurnFromInbox }) =>
        startNextTurnFromInbox({ agentSessionId, workspaceId }),
      )
      .catch((error: unknown) => {
        logger.error(
          {
            agentSessionId,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          "Failed to start the next Turn from the Inbox",
        );
      });
  });
};
