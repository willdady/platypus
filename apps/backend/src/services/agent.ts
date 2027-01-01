import { nanoid } from "nanoid";
import type { z } from "zod";
import type { agentBaseSchema } from "@platypus/schemas";
import {
  AGENT_AVATAR_COLOR_COUNT,
  FALLBACK_PAIR_MESSAGE,
  FALLBACK_SAME_MODEL_MESSAGE,
} from "@platypus/schemas";
import {
  asc,
  and,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
} from "drizzle-orm";
import { db, type Executor, type Tx } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  attachment as attachmentTable,
  trigger as triggerTable,
} from "../db/schema.ts";
import type { ScopeContext } from "../scope.ts";
import {
  validateSubAgentAssignment,
  SUB_AGENT_SELF_ASSIGNMENT_ERROR,
} from "./sub-agent-validation.ts";
import {
  findNonSharedReferences,
  type ReferenceBlocker,
} from "./agent-scope-validation.ts";
import {
  ConflictError,
  LockedError,
  NotFoundError,
  ValidationError,
} from "../errors.ts";
import {
  inUseConflict,
  listOrgScopedIds,
  listScopedByIds,
  orgScopedWhere,
  requireOrgScoped,
  requireSharedDeletable,
  requireWorkspaceMutable,
  resolveOrgScoped,
  resolveScoped,
  workspaceMutationLockedMessage,
  workspaceScopedWhere,
} from "./scoped-resource.ts";
import { resolveModelId } from "./model-capability.ts";
import { hasToolSet } from "../tools/index.ts";
import type { ProviderRow } from "./provider-write.ts";
import { deleteAvatar, storeAvatar } from "./avatar.ts";
import { oneRow } from "../db/one-row.ts";
import { avatarKeyToUrl } from "../utils/avatar-url.ts";
import { liveAgentSessionRun } from "../runs/agent-session-run-heartbeat.ts";
import { anyDelegatedTaskRunIsLive } from "./delegated-agent-sessions.ts";
import type { ArchivedAgent } from "@platypus/schemas";

type AgentRow = typeof agentTable.$inferSelect;

export type AgentCreateFields = Omit<
  z.infer<typeof agentBaseSchema>,
  | "id"
  | "organizationId"
  | "workspaceId"
  | "avatarUrl"
  | "avatarColor"
  | "createdAt"
  | "updatedAt"
>;

export type AgentUpdateFields = Partial<AgentCreateFields>;

export type AgentWriteError = { error: string; blockers?: ReferenceBlocker[] };

export type AgentWriteResult = { row: AgentRow } | AgentWriteError;

export type AgentScope =
  | { kind: "workspace"; ctx: ScopeContext }
  | { kind: "organization"; orgId: string };

export async function leastUsedAvatarColor(
  database: Executor,
  scope: AgentScope,
): Promise<number> {
  const peers =
    scope.kind === "workspace"
      ? or(
          eq(agentTable.workspaceId, scope.ctx.workspaceId),
          and(
            eq(agentTable.organizationId, scope.ctx.orgId),
            inArray(
              agentTable.id,
              database
                .select({ id: attachmentTable.resourceId })
                .from(attachmentTable)
                .where(
                  and(
                    eq(attachmentTable.workspaceId, scope.ctx.workspaceId),
                    eq(attachmentTable.resourceType, "agent"),
                  ),
                ),
            ),
          ),
        )
      : and(
          eq(agentTable.organizationId, scope.orgId),
          isNull(agentTable.workspaceId),
        );

  const rows = await database
    .select({ color: agentTable.avatarColor, peers: count() })
    .from(agentTable)
    .where(and(isNull(agentTable.archivedAt), peers))
    .groupBy(agentTable.avatarColor);

  const counts = new Map(rows.map((row) => [row.color, row.peers]));
  let color = 0;
  let fewest = Infinity;
  for (let candidate = 0; candidate < AGENT_AVATAR_COLOR_COUNT; candidate++) {
    const used = counts.get(candidate) ?? 0;
    if (used < fewest) {
      fewest = used;
      color = candidate;
    }
  }
  return color;
}

type IdArrayFields = Pick<
  AgentUpdateFields,
  "toolSetIds" | "skillIds" | "subAgentIds"
>;

const dedupeIdArrays = <T extends IdArrayFields>(fields: T): T => ({
  ...fields,
  ...(fields.toolSetIds && { toolSetIds: [...new Set(fields.toolSetIds)] }),
  ...(fields.skillIds && { skillIds: [...new Set(fields.skillIds)] }),
  ...(fields.subAgentIds && {
    subAgentIds: [...new Set(fields.subAgentIds)],
  }),
});

const normaliseReference = (
  value: string | null | undefined,
): string | null | undefined =>
  value === undefined ? undefined : value?.trim() ? value : null;

const normaliseFallbackFields = (
  fields: Pick<AgentUpdateFields, "fallbackProviderId" | "fallbackModelId">,
): Pick<AgentUpdateFields, "fallbackProviderId" | "fallbackModelId"> => ({
  ...(fields.fallbackProviderId !== undefined
    ? { fallbackProviderId: normaliseReference(fields.fallbackProviderId) }
    : {}),
  ...(fields.fallbackModelId !== undefined
    ? { fallbackModelId: normaliseReference(fields.fallbackModelId) }
    : {}),
});

type FallbackPair = {
  providerId: string | null;
  modelId: string | null;
};

const providerInScope = async (
  scope: AgentScope,
  providerId: string,
): Promise<ProviderRow | undefined> => {
  const row =
    scope.kind === "workspace"
      ? (await resolveScoped(db, "provider", providerId, scope.ctx))?.row
      : await resolveOrgScoped(db, "provider", providerId, scope.orgId);
  return row ?? undefined;
};

const validateFallbackPair = async (
  scope: AgentScope,
  primary: { providerId: string; modelId: string },
  fallback: FallbackPair,
): Promise<AgentWriteError | null> => {
  if ((fallback.providerId === null) !== (fallback.modelId === null)) {
    return { error: FALLBACK_PAIR_MESSAGE };
  }
  if (fallback.providerId === null || fallback.modelId === null) return null;

  const provider = await providerInScope(scope, fallback.providerId);
  if (!provider) {
    return {
      error:
        "The Fallback model's Provider is not available in this Agent's scope.",
    };
  }

  const resolved = resolveModelId(provider, fallback.modelId);
  if (!resolved) {
    return {
      error: `The Fallback model '${fallback.modelId}' is not enabled for provider '${provider.name}'.`,
    };
  }

  const primaryProvider = await providerInScope(scope, primary.providerId);
  if (
    primaryProvider?.id === provider.id &&
    resolveModelId(primaryProvider, primary.modelId) === resolved
  ) {
    return { error: FALLBACK_SAME_MODEL_MESSAGE };
  }
  return null;
};

export const validatePrimaryPair = async (
  scope: AgentScope,
  primary: { providerId: string; modelId: string },
): Promise<AgentWriteError | null> => {
  const provider = await providerInScope(scope, primary.providerId);
  if (!provider) {
    return {
      error: "The Agent's Provider is not available in this Agent's scope.",
    };
  }
  if (!resolveModelId(provider, primary.modelId)) {
    return {
      error: `The primary model '${primary.modelId}' is not enabled for provider '${provider.name}'.`,
    };
  }
  return null;
};

const addedIds = (next?: string[] | null, prev?: string[] | null): string[] =>
  next?.filter((id) => !prev?.includes(id)) ?? [];

// why: unchanged ids skip the check so a detached Shared resource doesn't block edits
const validateWorkspaceReferences = async (
  ctx: ScopeContext,
  fields: AgentUpdateFields,
  existing?: AgentRow,
): Promise<AgentWriteError | null> => {
  if (
    fields.providerId !== undefined &&
    fields.providerId !== existing?.providerId &&
    !(await resolveScoped(db, "provider", fields.providerId, ctx))
  ) {
    return {
      error: "The Agent's Provider is not available in this Workspace.",
    };
  }

  const checks = [
    ["skill", addedIds(fields.skillIds, existing?.skillIds)],
    [
      "mcp",
      addedIds(fields.toolSetIds, existing?.toolSetIds).filter(
        (id) => !hasToolSet(id),
      ),
    ],
  ] as const;
  for (const [type, ids] of checks) {
    const found = new Set(
      (await listScopedByIds(db, type, ids, ctx)).map((r) => r.row.id),
    );
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      return {
        error: `Not available in this Workspace: ${type === "skill" ? "skill" : "tool set"} ${missing.join(", ")}`,
      };
    }
  }
  return null;
};

const mergedFallbackPair = (
  existing: AgentRow,
  fields: AgentUpdateFields,
): FallbackPair => ({
  providerId:
    fields.fallbackProviderId !== undefined
      ? (fields.fallbackProviderId ?? null)
      : (existing.fallbackProviderId ?? null),
  modelId:
    fields.fallbackModelId !== undefined
      ? (fields.fallbackModelId ?? null)
      : (existing.fallbackModelId ?? null),
});

export async function createAgent(
  ctx: ScopeContext,
  fields: AgentCreateFields,
): Promise<AgentWriteResult> {
  const data = {
    ...dedupeIdArrays(fields),
    ...normaliseFallbackFields(fields),
  };
  const id = nanoid();

  const referenceError = await validateWorkspaceReferences(ctx, data);
  if (referenceError) return referenceError;

  const primaryError = await validatePrimaryPair(
    { kind: "workspace", ctx },
    { providerId: data.providerId, modelId: data.modelId },
  );
  if (primaryError) return primaryError;

  const fallbackError = await validateFallbackPair(
    { kind: "workspace", ctx },
    { providerId: data.providerId, modelId: data.modelId },
    {
      providerId: data.fallbackProviderId ?? null,
      modelId: data.fallbackModelId ?? null,
    },
  );
  if (fallbackError) return fallbackError;

  if (data.subAgentIds && data.subAgentIds.length > 0) {
    const validation = await validateSubAgentAssignment(
      ctx,
      id,
      data.subAgentIds,
    );
    if (!validation.valid) {
      return { error: validation.error };
    }
  }

  const avatarColor = await leastUsedAvatarColor(db, {
    kind: "workspace",
    ctx,
  });

  const row = oneRow(
    await db
      .insert(agentTable)
      .values({
        id,
        ...data,
        avatarColor,
        workspaceId: ctx.workspaceId,
        organizationId: null,
      })
      .returning(),
  );
  return { row };
}

export async function updateAgent(
  scope: AgentScope,
  agentId: string,
  fields: AgentUpdateFields,
): Promise<AgentWriteResult> {
  const data = {
    ...dedupeIdArrays(fields),
    ...normaliseFallbackFields(fields),
  };

  if (scope.kind === "workspace") {
    const { row: existing } = await requireWorkspaceMutable(
      db,
      "agent",
      agentId,
      scope.ctx,
    );

    const referenceError = await validateWorkspaceReferences(
      scope.ctx,
      data,
      existing,
    );
    if (referenceError) return referenceError;

    const primaryPair = {
      providerId: data.providerId ?? existing.providerId,
      modelId: data.modelId ?? existing.modelId,
    };
    // why: an unchanged pair is not re-validated so a detached legacy provider/model does not block an unrelated edit (#2346)
    const primaryChanged =
      (data.providerId !== undefined &&
        data.providerId !== existing.providerId) ||
      (data.modelId !== undefined && data.modelId !== existing.modelId);
    if (primaryChanged) {
      const primaryError = await validatePrimaryPair(
        { kind: "workspace", ctx: scope.ctx },
        primaryPair,
      );
      if (primaryError) return primaryError;
    }

    const fallbackError = await validateFallbackPair(
      { kind: "workspace", ctx: scope.ctx },
      primaryPair,
      mergedFallbackPair(existing, data),
    );
    if (fallbackError) return fallbackError;

    if (data.subAgentIds) {
      const addedSubAgents = addedIds(data.subAgentIds, existing.subAgentIds);
      if (addedSubAgents.length > 0) {
        const validation = await validateSubAgentAssignment(
          scope.ctx,
          agentId,
          addedSubAgents,
        );
        if (!validation.valid) {
          return { error: validation.error };
        }
      }
    }

    const [row] = await db
      .update(agentTable)
      .set({ ...data, updatedAt: new Date() })
      .where(workspaceScopedWhere("agent", agentId, scope.ctx.workspaceId))
      .returning();
    if (!row) throw new NotFoundError("Agent not found");
    return { row };
  }

  const existing = await requireOrgScoped(db, "agent", agentId, scope.orgId);

  if (data.subAgentIds?.includes(agentId)) {
    return { error: SUB_AGENT_SELF_ASSIGNMENT_ERROR };
  }

  if (data.providerId === undefined) {
    throw new Error("A Shared Agent update must carry providerId");
  }
  const fallbackPair = mergedFallbackPair(existing, data);
  const fallbackError = await validateFallbackPair(
    { kind: "organization", orgId: scope.orgId },
    {
      providerId: data.providerId,
      modelId: data.modelId ?? existing.modelId,
    },
    fallbackPair,
  );
  if (fallbackError) return fallbackError;

  const blockers = await findNonSharedReferences(scope.orgId, {
    skillIds: data.skillIds,
    subAgentIds: data.subAgentIds,
    toolSetIds: data.toolSetIds,
  });
  if (blockers.length > 0) {
    return {
      error:
        "A shared agent may only reference other shared (organization-scoped) resources",
      blockers,
    };
  }

  const addedSubAgents = addedIds(data.subAgentIds, existing.subAgentIds);
  if (addedSubAgents.length > 0) {
    const found = await listOrgScopedIds(
      db,
      "agent",
      addedSubAgents,
      scope.orgId,
    );
    if (addedSubAgents.some((id) => !found.has(id))) {
      return {
        error: "One or more sub-agents are not available in this organization",
      };
    }
  }

  const orgPrimaryChanged =
    data.providerId !== existing.providerId ||
    (data.modelId !== undefined && data.modelId !== existing.modelId);
  if (orgPrimaryChanged) {
    const primaryError = await validatePrimaryPair(
      { kind: "organization", orgId: scope.orgId },
      {
        providerId: data.providerId,
        modelId: data.modelId ?? existing.modelId,
      },
    );
    if (primaryError) return primaryError;
  }

  const [row] = await db
    .update(agentTable)
    .set({ ...data, updatedAt: new Date() })
    .where(orgScopedWhere("agent", agentId, scope.orgId))
    .returning();
  if (!row) throw new NotFoundError("Agent not found");
  return { row };
}

export async function requireNoTriggers(
  tx: Tx,
  agentId: string,
  action: string,
  workspaceId?: string,
): Promise<void> {
  const triggers = await tx
    .select({ name: triggerTable.name })
    .from(triggerTable)
    .where(
      and(
        eq(triggerTable.agentId, agentId),
        workspaceId ? eq(triggerTable.workspaceId, workspaceId) : undefined,
      ),
    );
  if (triggers.length > 0) {
    throw inUseConflict(
      "agent",
      "trigger",
      triggers.map((t) => t.name),
      { action },
    );
  }
}

const AGENT_REPLYING_CONFLICT =
  "This Agent is replying. Stop it or wait until it finishes, then archive it";

const AGENT_DELEGATED_TASK_CONFLICT =
  "This Agent has a task it delegated that is still running. Stop it or wait until it finishes, then archive it";

async function lockAgentForScope(
  tx: Tx,
  scope: AgentScope,
  agentId: string,
): Promise<AgentRow> {
  if (scope.kind === "workspace") {
    const rows = await tx
      .select()
      .from(agentTable)
      .where(
        and(
          eq(agentTable.id, agentId),
          or(
            eq(agentTable.workspaceId, scope.ctx.workspaceId),
            and(
              isNull(agentTable.workspaceId),
              eq(agentTable.organizationId, scope.ctx.orgId),
            ),
          ),
        ),
      )
      .for("update")
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError("Agent not found");
    if (row.workspaceId !== scope.ctx.workspaceId) {
      const [attached] = await tx
        .select({ id: attachmentTable.id })
        .from(attachmentTable)
        .where(
          and(
            eq(attachmentTable.workspaceId, scope.ctx.workspaceId),
            eq(attachmentTable.resourceType, "agent"),
            eq(attachmentTable.resourceId, agentId),
          ),
        )
        .limit(1);
      if (!attached) throw new NotFoundError("Agent not found");
      throw new LockedError(workspaceMutationLockedMessage("agent"));
    }
    return row;
  }

  const rows = await tx
    .select()
    .from(agentTable)
    .where(orgScopedWhere("agent", agentId, scope.orgId))
    .for("update")
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError("Agent not found");
  return row;
}

export async function archiveAgent(
  scope: AgentScope,
  agentId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockAgentForScope(tx, scope, agentId);

    if (scope.kind === "organization" || row.workspaceId === null) {
      await requireSharedDeletable(tx, "agent", agentId, "archive");
    }

    await requireNoTriggers(tx, agentId, "archive");

    const [running] = await tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(and(eq(agentSessionTable.agentId, agentId), liveAgentSessionRun()))
      .limit(1);
    if (running) throw new ConflictError(AGENT_REPLYING_CONFLICT);
    if (await anyDelegatedTaskRunIsLive(tx, { parentAgentId: agentId })) {
      throw new ConflictError(AGENT_DELEGATED_TASK_CONFLICT);
    }

    if (row.archivedAt === null) {
      const now = new Date();
      await tx
        .update(agentTable)
        .set({ archivedAt: now, updatedAt: now })
        .where(eq(agentTable.id, agentId));
    }
  });
}

export async function restoreAgent(
  scope: AgentScope,
  agentId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockAgentForScope(tx, scope, agentId);
    if (row.archivedAt === null) return;
    await tx
      .update(agentTable)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(agentTable.id, agentId));
  });
}

type ArchivedAgentRow = {
  id: string;
  name: string;
  avatarKey: string | null;
  avatarColor: number;
};

const toArchivedAgent = (
  row: ArchivedAgentRow,
  baseUrl: string,
  reason: ArchivedAgent["reason"],
): ArchivedAgent => {
  const avatarUrl = avatarKeyToUrl(row.avatarKey, baseUrl);
  return {
    id: row.id,
    name: row.name,
    avatarColor: row.avatarColor,
    ...(avatarUrl ? { avatarUrl } : {}),
    reason,
  };
};

const listDetachedAgentsForWorkspace = async (
  ctx: ScopeContext,
  baseUrl: string,
): Promise<ArchivedAgent[]> => {
  const rows = await db
    .selectDistinct({
      id: agentTable.id,
      name: agentTable.name,
      avatarKey: agentTable.avatarKey,
      avatarColor: agentTable.avatarColor,
    })
    .from(agentTable)
    .innerJoin(agentSessionTable, eq(agentSessionTable.agentId, agentTable.id))
    .leftJoin(
      attachmentTable,
      and(
        eq(attachmentTable.workspaceId, ctx.workspaceId),
        eq(attachmentTable.resourceType, "agent"),
        eq(attachmentTable.resourceId, agentTable.id),
      ),
    )
    .where(
      and(
        eq(agentTable.organizationId, ctx.orgId),
        isNull(agentTable.workspaceId),
        eq(agentSessionTable.workspaceId, ctx.workspaceId),
        isNull(agentSessionTable.triggerRunId),
        isNull(attachmentTable.id),
      ),
    );
  return rows.map((row) => toArchivedAgent(row, baseUrl, "detached"));
};

export async function listArchivedAgents(
  scope: AgentScope,
  baseUrl: string,
): Promise<ArchivedAgent[]> {
  if (scope.kind === "workspace") {
    const [archivedRows, detached] = await Promise.all([
      db
        .select({
          id: agentTable.id,
          name: agentTable.name,
          avatarKey: agentTable.avatarKey,
          avatarColor: agentTable.avatarColor,
        })
        .from(agentTable)
        .where(
          and(
            eq(agentTable.workspaceId, scope.ctx.workspaceId),
            isNotNull(agentTable.archivedAt),
          ),
        ),
      listDetachedAgentsForWorkspace(scope.ctx, baseUrl),
    ]);
    return [
      ...archivedRows.map((row) => toArchivedAgent(row, baseUrl, "archived")),
      ...detached,
    ].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  const rows = await db
    .select({
      id: agentTable.id,
      name: agentTable.name,
      avatarKey: agentTable.avatarKey,
      avatarColor: agentTable.avatarColor,
    })
    .from(agentTable)
    .where(
      and(
        eq(agentTable.organizationId, scope.orgId),
        isNull(agentTable.workspaceId),
        isNotNull(agentTable.archivedAt),
      ),
    )
    .orderBy(asc(agentTable.name), asc(agentTable.id));
  return rows.map((row) => toArchivedAgent(row, baseUrl, "archived"));
}

async function requireAvatarTarget(
  scope: AgentScope,
  agentId: string,
): Promise<{ row: AgentRow; where: SQL }> {
  if (scope.kind === "workspace") {
    const { row } = await requireWorkspaceMutable(
      db,
      "agent",
      agentId,
      scope.ctx,
    );
    return {
      row,
      where: workspaceScopedWhere("agent", agentId, scope.ctx.workspaceId),
    };
  }
  return {
    row: await requireOrgScoped(db, "agent", agentId, scope.orgId),
    where: orgScopedWhere("agent", agentId, scope.orgId),
  };
}

async function writeAvatarKey(
  where: SQL,
  avatarKey: string | null,
): Promise<AgentRow> {
  const [row] = await db
    .update(agentTable)
    .set({ avatarKey, updatedAt: new Date() })
    .where(where)
    .returning();
  if (!row) throw new NotFoundError("Agent not found");
  return row;
}

export async function setAgentAvatar(
  scope: AgentScope,
  agentId: string,
  file: unknown,
): Promise<AgentRow> {
  const { row, where } = await requireAvatarTarget(scope, agentId);
  const stored = await storeAvatar(file, agentId);
  if (!stored.ok) throw new ValidationError(stored.error);
  let updated: AgentRow;
  try {
    updated = await writeAvatarKey(where, stored.key);
  } catch (err) {
    await deleteAvatar(stored.key);
    throw err;
  }
  await deleteAvatar(row.avatarKey);
  return updated;
}

export async function clearAgentAvatar(
  scope: AgentScope,
  agentId: string,
): Promise<AgentRow> {
  const { row, where } = await requireAvatarTarget(scope, agentId);
  await deleteAvatar(row.avatarKey);
  return writeAvatarKey(where, null);
}
