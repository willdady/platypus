import type { z } from "zod";
import { eq, or, type SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, type Executor } from "../index.ts";
import {
  agent as agentTable,
  provider as providerTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  providerHasEmbeddings,
  stripUnsupportedProviderFields,
  type providerCreateSchema,
  type ProviderUpdateData,
  type AliasRepoint,
} from "@platypus/schemas";
import type { ScopeContext } from "../scope.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import {
  dedupeModelConfigs,
  firstUnlistedProviderPointer,
  providerModelNotListedMessage,
} from "./model-capability.ts";
import {
  handleEmbeddingConfigChange,
  nullifyEmbeddingsForProvider,
} from "./embedding-invalidation.ts";
import {
  currentProviderModels,
  deMigrateOrphanedAliases,
} from "./model-alias-migration.ts";
import {
  inUseConflict,
  orgScopedWhere,
  requireOrgScoped,
  requireSharedDeletable,
  requireWorkspaceMutable,
  workspaceScopedWhere,
} from "./scoped-resource.ts";
import { oneRow } from "../db/one-row.ts";
import { requireBedrockCredentials } from "./provider-credentials.ts";

export type ProviderRow = typeof providerTable.$inferSelect;

export type ProviderCreateFields = z.infer<typeof providerCreateSchema>;

export type ProviderUpdateFields = ProviderUpdateData;

export type ProviderUpdateResult = {
  row: ProviderRow;
  aliasRepoints: AliasRepoint[];
};

export type ProviderScope =
  | { kind: "workspace"; ctx: ScopeContext }
  | { kind: "organization"; orgId: string };

const dedupeModels = <T extends { modelIds: ProviderRow["modelIds"] }>(
  fields: T,
): T => ({
  ...fields,
  modelIds: dedupeModelConfigs(fields.modelIds),
});

export async function createProvider(
  scope: ProviderScope,
  fields: ProviderCreateFields,
  exec: Executor,
): Promise<ProviderRow> {
  const data = dedupeModels(fields);
  if (data.providerType === "Bedrock") requireBedrockCredentials(data.apiKey);

  // why: embeddingModelId is free text (form input + embedding Test probe), not a model-list member
  const unlisted = firstUnlistedProviderPointer(data, [
    data.taskModelId,
    data.memoryExtractionModelId,
  ]);
  if (unlisted) {
    throw new ValidationError(providerModelNotListedMessage(unlisted));
  }

  const row = oneRow(
    await exec
      .insert(providerTable)
      .values({
        id: nanoid(),
        ...data,
        apiKey: data.apiKey ?? "",
        ...(scope.kind === "workspace"
          ? { workspaceId: scope.ctx.workspaceId, organizationId: null }
          : { organizationId: scope.orgId, workspaceId: null }),
      })
      .returning(),
  );
  return row;
}

async function requireNoEmbeddingDowngrade(
  providerId: string,
  existingType: ProviderRow["providerType"],
  nextType: ProviderRow["providerType"],
  exec: Executor,
): Promise<void> {
  if (!providerHasEmbeddings(existingType) || providerHasEmbeddings(nextType)) {
    return;
  }
  const workspaces = await exec
    .select({ name: workspaceTable.name })
    .from(workspaceTable)
    .where(eq(workspaceTable.memoryEmbeddingProviderId, providerId));
  if (workspaces.length === 0) return;
  throw inUseConflict(
    "provider",
    "workspace",
    workspaces.map((w) => w.name),
    {
      action: `switch to ${nextType}`,
      usedFor: "memory embeddings",
      remedy: (one) =>
        `Switch ${one ? "it" : "them"} to another embedding provider first.`,
    },
  );
}

export async function updateProvider(
  scope: ProviderScope,
  providerId: string,
  fields: ProviderUpdateFields,
): Promise<ProviderUpdateResult> {
  const data = dedupeModels(fields);
  const { providerType } = data;
  if (providerType === "Bedrock") requireBedrockCredentials(data.apiKey);
  const stripped = stripUnsupportedProviderFields(data, null);

  return db.transaction(async (tx) => {
    let where: SQL;
    let existing: ProviderRow;
    if (scope.kind === "workspace") {
      existing = (
        await requireWorkspaceMutable(tx, "provider", providerId, scope.ctx)
      ).row;
      where = workspaceScopedWhere(
        "provider",
        providerId,
        scope.ctx.workspaceId,
      );
    } else {
      existing = await requireOrgScoped(
        tx,
        "provider",
        providerId,
        scope.orgId,
      );
      where = orgScopedWhere("provider", providerId, scope.orgId);
    }

    // why: an unchanged pointer is exempt only while modelIds is unchanged; shrinking the list must re-validate both pointers (#2346)
    const nextModelIds = data.modelIds.map((model) => model.id).sort();
    const prevModelIds = existing.modelIds.map((model) => model.id).sort();
    const modelListChanged =
      nextModelIds.length !== prevModelIds.length ||
      nextModelIds.some((id, index) => id !== prevModelIds[index]);

    const pointersToCheck = modelListChanged
      ? [data.taskModelId, data.memoryExtractionModelId]
      : [
          data.taskModelId !== existing.taskModelId
            ? data.taskModelId
            : undefined,
          data.memoryExtractionModelId !== existing.memoryExtractionModelId
            ? data.memoryExtractionModelId
            : undefined,
        ];
    const unlisted = firstUnlistedProviderPointer(data, pointersToCheck);
    if (unlisted) {
      throw new ValidationError(providerModelNotListedMessage(unlisted));
    }

    await requireNoEmbeddingDowngrade(
      providerId,
      existing.providerType,
      providerType,
      tx,
    );
    await handleEmbeddingConfigChange(
      providerId,
      {
        embeddingModelId: stripped.embeddingModelId,
        embeddingDimensions: stripped.embeddingDimensions,
      },
      tx,
    );

    const previousModels = await currentProviderModels(providerId, tx);

    const [row] = await tx
      .update(providerTable)
      .set({
        ...data,
        apiKey: data.apiKey ?? "",
        ...stripped,
        updatedAt: new Date(),
      })
      .where(where)
      .returning();
    if (!row) throw new NotFoundError("Provider not found");

    const aliasRepoints = previousModels
      ? await deMigrateOrphanedAliases(
          providerId,
          previousModels,
          data.modelIds,
          tx,
        )
      : [];

    return { row, aliasRepoints };
  });
}

async function requireNoAgents(
  providerId: string,
  exec: Executor,
): Promise<void> {
  const agents = await exec
    .select({ name: agentTable.name })
    .from(agentTable)
    .where(
      or(
        eq(agentTable.providerId, providerId),
        eq(agentTable.fallbackProviderId, providerId),
      ),
    );
  if (agents.length > 0) {
    throw inUseConflict(
      "provider",
      "agent",
      agents.map((a) => a.name),
    );
  }
}

export async function deleteProvider(
  scope: ProviderScope,
  providerId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    let where: SQL;
    if (scope.kind === "workspace") {
      await requireWorkspaceMutable(tx, "provider", providerId, scope.ctx);
      where = workspaceScopedWhere(
        "provider",
        providerId,
        scope.ctx.workspaceId,
      );
    } else {
      await requireSharedDeletable(tx, "provider", providerId);
      where = orgScopedWhere("provider", providerId, scope.orgId);
    }
    await requireNoAgents(providerId, tx);

    await nullifyEmbeddingsForProvider(providerId, tx);

    const result = await tx.delete(providerTable).where(where).returning();

    if (scope.kind === "organization" && result.length === 0) {
      throw new NotFoundError("Provider not found");
    }
  });
}
