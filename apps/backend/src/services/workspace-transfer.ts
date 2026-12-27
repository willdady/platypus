import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import {
  a2aEndpoint as a2aEndpointTable,
  a2aToken as a2aTokenTable,
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
  mcp as mcpTable,
  mcpOauthState as mcpOauthStateTable,
  notification as notificationTable,
  organizationMember,
  sandbox as sandboxTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  user as userTable,
  userFact as userFactTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import { logger } from "../logger.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { deleteStoredPrefix } from "../storage/utils.ts";
import { errorMessage } from "../utils/error-message.ts";
import { stopRevokedA2aWork } from "./a2a-cancel.ts";
import { revokedTokenFields } from "./bearer-token.ts";
import { OAUTH_TOKEN_CLEAR_FIELDS } from "./mcp-oauth-provider.ts";
import { createPlatypusNotification } from "./notification.ts";
import { isBanned } from "./owner-membership.ts";
import {
  cancelPendingTriggerRuns,
  triggerRunsEnded,
} from "./trigger-run-lifecycle.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  type FollowUpTx,
} from "../db/transaction.ts";
import {
  deleteUnreferencedStoredFileKeys,
  storedFileKeysFromParts,
} from "./agent-session-inbox-files.ts";

export type WorkspaceTransferInput = {
  orgId: string;
  workspaceId: string;
  newOwnerId: string;
  keepHistory: boolean;
  transferredBy: string;
};

export type TransferAftermath = {
  orgId: string;
  workspaceId: string;
  runIds: string[];
  endpointIds: string[];
  clearedAgentSessionIds: string[];
};

const requireRecipient = async (
  tx: Tx,
  orgId: string,
  ownerId: string,
  newOwnerId: string,
) => {
  if (newOwnerId === ownerId) {
    throw new ValidationError("This member already owns the Workspace");
  }
  const [recipient] = await tx
    .select({ banned: userTable.banned, banExpires: userTable.banExpires })
    .from(organizationMember)
    .innerJoin(userTable, eq(userTable.id, organizationMember.userId))
    .where(
      and(
        eq(organizationMember.organizationId, orgId),
        eq(organizationMember.userId, newOwnerId),
      ),
    )
    .limit(1)
    // why: held to commit, so a concurrent removal of the recipient waits, then must decide this one
    .for("share", { of: organizationMember });
  if (!recipient) {
    throw new ValidationError("New Owner must be a member of the organization");
  }
  if (isBanned(recipient)) {
    throw new ValidationError("New Owner is banned");
  }
};

const noticeBody = ({ transferredBy, keepHistory }: WorkspaceTransferInput) =>
  [
    `${transferredBy} transferred this Workspace to you.`,
    keepHistory
      ? "Its Sessions and their recaps came with it."
      : "Its Sessions, their recaps and its Notifications were cleared.",
    "Its User facts were deleted.",
    "Every Trigger is switched off, and every Inbound Trigger and A2A token was revoked: turn on and issue the ones you want.",
    "MCP servers that sign in need authorizing again.",
  ].join("\n\n");

export const applyWorkspaceTransfer = async (
  tx: FollowUpTx,
  input: WorkspaceTransferInput,
): Promise<TransferAftermath> => {
  const { orgId, workspaceId, newOwnerId, keepHistory } = input;
  const now = new Date();

  const [workspace] = await tx
    .select({ ownerId: workspaceTable.ownerId })
    .from(workspaceTable)
    .where(
      and(
        eq(workspaceTable.id, workspaceId),
        eq(workspaceTable.organizationId, orgId),
      ),
    )
    .for("update");
  if (!workspace) throw new NotFoundError("Workspace not found");
  await requireRecipient(tx, orgId, workspace.ownerId, newOwnerId);

  const triggerIds = tx
    .select({ id: triggerTable.id })
    .from(triggerTable)
    .where(eq(triggerTable.workspaceId, workspaceId));
  const mcpIds = tx
    .select({ id: mcpTable.id })
    .from(mcpTable)
    .where(eq(mcpTable.workspaceId, workspaceId));

  const runningAgentSessions = await tx
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.status, "running"),
      ),
    );
  const runningRuns = await tx
    .select({ id: triggerRunTable.id })
    .from(triggerRunTable)
    .where(
      and(
        inArray(triggerRunTable.triggerId, triggerIds),
        eq(triggerRunTable.status, "running"),
      ),
    );
  const endpoints = await tx
    .select({ id: a2aEndpointTable.id })
    .from(a2aEndpointTable)
    .where(eq(a2aEndpointTable.workspaceId, workspaceId));

  await tx
    .update(workspaceTable)
    .set({
      ownerId: newOwnerId,
      providerSelfManagement: false,
      mcpSelfManagement: false,
      memoryNoteDismissed: false,
      updatedAt: now,
    })
    .where(eq(workspaceTable.id, workspaceId));

  // why: a background Task belongs to the old Owner; end it without a result so the new Owner never receives one
  await tx
    .update(agentSessionTable)
    .set({ status: "cancelled", runClaim: null, updatedAt: now })
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.status, "running"),
        inArray(
          agentSessionTable.parentAgentSessionId,
          tx
            .select({ id: agentSessionTable.id })
            .from(agentSessionTable)
            .where(
              and(
                eq(agentSessionTable.workspaceId, workspaceId),
                isNull(agentSessionTable.triggerRunId),
                isNull(agentSessionTable.a2aEndpointId),
                isNull(agentSessionTable.parentAgentSessionId),
              ),
            ),
        ),
      ),
    );

  await tx
    .update(triggerTable)
    .set({ enabled: false, ...revokedTokenFields(), updatedAt: now })
    .where(eq(triggerTable.workspaceId, workspaceId));
  const endedTriggerRuns = await cancelPendingTriggerRuns(tx, triggerIds);
  if (endpoints.length > 0) {
    await tx.delete(a2aTokenTable).where(
      inArray(
        a2aTokenTable.endpointId,
        endpoints.map(({ id }) => id),
      ),
    );
  }

  await tx
    .update(mcpTable)
    .set({
      bearerToken: null,
      ...OAUTH_TOKEN_CLEAR_FIELDS,
      updatedAt: now,
    })
    .where(eq(mcpTable.workspaceId, workspaceId));
  await tx
    .delete(mcpOauthStateTable)
    .where(inArray(mcpOauthStateTable.mcpId, mcpIds));
  await tx
    .update(sandboxTable)
    .set({ userEnv: {}, updatedAt: now })
    .where(eq(sandboxTable.workspaceId, workspaceId));

  await tx
    .delete(userFactTable)
    .where(eq(userFactTable.workspaceId, workspaceId));

  const workspaceSessions = await tx
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.workspaceId, workspaceId));
  const removedInbox =
    workspaceSessions.length === 0
      ? []
      : await tx
          .update(agentSessionInboxTable)
          .set({ state: "removed", updatedAt: now })
          .where(
            and(
              inArray(
                agentSessionInboxTable.agentSessionId,
                workspaceSessions.map(({ id }) => id),
              ),
              eq(agentSessionInboxTable.state, "waiting"),
            ),
          )
          .returning({
            agentSessionId: agentSessionInboxTable.agentSessionId,
            id: agentSessionInboxTable.id,
            parts: agentSessionInboxTable.parts,
          });
  const removedInboxFiles = new Map<
    string,
    { entryIds: Set<string>; keys: string[] }
  >();
  for (const entry of removedInbox) {
    const group = removedInboxFiles.get(entry.agentSessionId) ?? {
      entryIds: new Set<string>(),
      keys: [],
    };
    group.entryIds.add(entry.id);
    group.keys.push(...storedFileKeysFromParts(entry.parts));
    removedInboxFiles.set(entry.agentSessionId, group);
  }
  if (removedInboxFiles.size > 0) {
    afterCommit(tx, async () => {
      await Promise.all(
        [...removedInboxFiles].map(([agentSessionId, { entryIds, keys }]) =>
          deleteUnreferencedStoredFileKeys({
            scope: { orgId, workspaceId, agentSessionId },
            keys,
            ignoreEntryIds: entryIds,
          }),
        ),
      );
    });
  }

  let clearedAgentSessionIds: string[] = [];
  if (keepHistory) {
    await tx
      .update(agentSessionTable)
      .set({ memorySnapshot: null })
      .where(eq(agentSessionTable.workspaceId, workspaceId));
    await tx
      .update(agentSessionMessageTable)
      .set({ memoryFactsReadAt: now })
      .where(
        inArray(
          agentSessionMessageTable.agentSessionId,
          tx
            .select({ id: agentSessionTable.id })
            .from(agentSessionTable)
            .where(eq(agentSessionTable.workspaceId, workspaceId)),
        ),
      );
  } else {
    clearedAgentSessionIds = (
      await tx
        .delete(agentSessionTable)
        .where(eq(agentSessionTable.workspaceId, workspaceId))
        .returning({ id: agentSessionTable.id })
    ).map(({ id }) => id);
    await tx
      .delete(triggerRunTable)
      .where(inArray(triggerRunTable.triggerId, triggerIds));
    await tx
      .delete(notificationTable)
      .where(eq(notificationTable.workspaceId, workspaceId));
  }

  await createPlatypusNotification(tx, {
    workspaceId,
    title: "This Workspace is now yours",
    body: noticeBody(input),
  });
  await triggerRunsEnded(tx, endedTriggerRuns);

  return {
    orgId,
    workspaceId,
    runIds: [...runningAgentSessions, ...runningRuns].map(({ id }) => id),
    endpointIds: endpoints.map(({ id }) => id),
    clearedAgentSessionIds,
  };
};

export const finishTransfer = async ({
  orgId,
  workspaceId,
  runIds,
  endpointIds,
  clearedAgentSessionIds,
}: TransferAftermath): Promise<void> => {
  await Promise.all(
    runIds.map((runId) =>
      cancelRun(runId, { workspaceId }).catch((error: unknown) =>
        logger.error(
          { runId, error: errorMessage(error) },
          "Failed to cancel a run in a transferred Workspace",
        ),
      ),
    ),
  );
  await stopRevokedA2aWork(endpointIds);
  await Promise.all(
    clearedAgentSessionIds.map((agentSessionId) =>
      deleteStoredPrefix(
        agentSessionStorageKeyPrefix({ orgId, workspaceId, agentSessionId }),
      ),
    ),
  );
};

export const transferWorkspace = async (
  input: WorkspaceTransferInput,
): Promise<void> => {
  await finishTransfer(
    await transactionWithFollowUp(db, (tx) =>
      applyWorkspaceTransfer(tx, input),
    ),
  );
};
