import { and, eq, gte, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, type Tx } from "../index.ts";
import {
  a2aEndpoint as a2aEndpointTable,
  agent as agentTable,
  agentSession as agentSessionTable,
  attachment as attachmentTable,
  workspace as workspaceTable,
  workspaceAgentHidden as workspaceAgentHiddenTable,
  workspaceAgentPin as workspaceAgentPinTable,
} from "../db/schema.ts";
import {
  ConflictError,
  isUniqueViolation,
  NotFoundError,
  ValidationError,
} from "../errors.ts";
import { isScopedResourceType, resolveOrgScoped } from "./scoped-resource.ts";
import { agentPinWhere, agentHiddenWhere } from "./agent-marks.ts";
import { oneRow } from "../db/one-row.ts";
import { runHeartbeatCutoff } from "../runs/agent-session-run-heartbeat.ts";
import { anyDelegatedTaskRunIsLive } from "./delegated-agent-sessions.ts";

const AGENT_DETACH_REPLYING_MESSAGE =
  "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it";

const AGENT_DETACH_DELEGATED_TASK_MESSAGE =
  "This Agent has a task it delegated that is still running in this Workspace. Stop it or wait until it finishes, then detach it";

export type AttachmentRow = typeof attachmentTable.$inferSelect;

export type AttachmentScope = { kind: "workspace" } | { kind: "organization" };

export type AttachmentTarget = {
  resourceType: string;
  resourceId: string;
  workspaceId: string;
};

export const requireWorkspaceInOrg = async (
  orgId: string,
  workspaceId: string,
): Promise<void> => {
  const [ws] = await db
    .select({ id: workspaceTable.id })
    .from(workspaceTable)
    .where(
      and(
        eq(workspaceTable.id, workspaceId),
        eq(workspaceTable.organizationId, orgId),
      ),
    )
    .limit(1);
  if (!ws) {
    throw new NotFoundError("Workspace not found in this organization");
  }
};

export async function attachResource(
  scope: AttachmentScope,
  orgId: string,
  target: AttachmentTarget,
): Promise<AttachmentRow> {
  const { resourceType, resourceId, workspaceId } = target;

  if (!isScopedResourceType(resourceType)) {
    throw new ValidationError("Invalid resourceType");
  }
  if (!resourceId || !workspaceId) {
    throw new ValidationError("resourceId and workspaceId are required");
  }

  if (scope.kind === "organization") {
    await requireWorkspaceInOrg(orgId, workspaceId);
  }

  const resource = await resolveOrgScoped(db, resourceType, resourceId, orgId);
  if (!resource) {
    throw new NotFoundError(
      "Org-scoped resource not found in this organization",
    );
  }

  try {
    const row = oneRow(
      await db
        .insert(attachmentTable)
        .values({ id: nanoid(), workspaceId, resourceType, resourceId })
        .returning(),
    );
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError(
        "This resource is already attached to this workspace",
      );
    }
    throw error;
  }
}

async function lockAgentForDetach(
  tx: Tx,
  orgId: string,
  workspaceId: string,
  agentId: string,
): Promise<void> {
  // why: Workspace first, then Agent, matching a turn claim and a Workspace deletion, so neither deadlocks
  const [workspace] = await tx
    .select({ id: workspaceTable.id })
    .from(workspaceTable)
    .where(
      and(
        eq(workspaceTable.id, workspaceId),
        eq(workspaceTable.organizationId, orgId),
      ),
    )
    .for("update")
    .limit(1);
  if (!workspace) {
    throw new NotFoundError("Workspace not found in this organization");
  }
  const [agent] = await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(
      and(
        eq(agentTable.id, agentId),
        eq(agentTable.organizationId, orgId),
        isNull(agentTable.workspaceId),
      ),
    )
    .for("update")
    .limit(1);
  if (!agent) return;

  const [running] = await tx
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.agentId, agentId),
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.status, "running"),
        gte(agentSessionTable.runHeartbeatAt, runHeartbeatCutoff()),
      ),
    )
    .limit(1);
  if (running) throw new ConflictError(AGENT_DETACH_REPLYING_MESSAGE);
  if (
    await anyDelegatedTaskRunIsLive(tx, { parentAgentId: agentId, workspaceId })
  ) {
    throw new ConflictError(AGENT_DETACH_DELEGATED_TASK_MESSAGE);
  }
}

export async function detachResource(
  scope: AttachmentScope,
  orgId: string,
  target: AttachmentTarget,
): Promise<void> {
  const { resourceType, resourceId, workspaceId } = target;

  if (!isScopedResourceType(resourceType)) {
    throw new ValidationError("Invalid resourceType");
  }
  if (!resourceId || !workspaceId) {
    throw new ValidationError("resourceId and workspaceId are required");
  }

  if (scope.kind === "organization" && resourceType !== "agent") {
    await requireWorkspaceInOrg(orgId, workspaceId);
  }

  await db.transaction(async (tx) => {
    if (resourceType === "agent") {
      await lockAgentForDetach(tx, orgId, workspaceId, resourceId);
    }

    const result = await tx
      .delete(attachmentTable)
      .where(
        and(
          eq(attachmentTable.workspaceId, workspaceId),
          eq(attachmentTable.resourceType, resourceType),
          eq(attachmentTable.resourceId, resourceId),
        ),
      )
      .returning();
    if (result.length === 0) {
      throw new NotFoundError("Attachment not found");
    }
    if (resourceType === "agent") {
      await tx
        .delete(a2aEndpointTable)
        .where(
          and(
            eq(a2aEndpointTable.workspaceId, workspaceId),
            eq(a2aEndpointTable.agentId, resourceId),
          ),
        );
      await tx
        .delete(workspaceAgentPinTable)
        .where(agentPinWhere(workspaceId, resourceId));
      await tx
        .delete(workspaceAgentHiddenTable)
        .where(agentHiddenWhere(workspaceId, resourceId));
    }
  });
}
