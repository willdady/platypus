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
import {
  isUniqueViolation,
  NotFoundError,
  ValidationError,
} from "../errors.ts";
import {
  dedupeModelConfigs,
  firstUnlistedProviderPointer,
  providerModelNotListedMessage,
} from "./model-capability.ts";
import {
  currentProviderModels,
  deMigrateOrphanedAliases,
} from "./model-alias-migration.ts";
import {
  inUseConflict,
  orgScopedWhere,
  requireOrgScoped,
  requireSharedDeletable,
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

export const providerNameTakenMessage = (name: string) =>
  `A Provider named "${name}" already exists in this Organization`;

const providerNameTakenError = (name: string) =>
  new ValidationError(providerNameTakenMessage(name), [
    { path: ["name"], message: providerNameTakenMessage(name) },
  ]);

const dedupeModels = <T extends { modelIds: ProviderRow["modelIds"] }>(
  fields: T,
): T => ({
  ...fields,
  modelIds: dedupeModelConfigs(fields.modelIds),
});

export async function createProvider(
  orgId: string,
  fields: ProviderCreateFields,
  exec: Executor,
): Promise<ProviderRow> {
  const data = dedupeModels(fields);
  requireBedrockCredentials(data);

  // why: embeddingModelId is free text (form input + embedding Test probe), not a model-list member
  const unlisted = firstUnlistedProviderPointer(data, [
    data.memoryExtractionModelId,
  ]);
  if (unlisted) {
    throw new ValidationError(providerModelNotListedMessage(unlisted));
  }

  try {
    const row = oneRow(
      await exec
        .insert(providerTable)
        .values({
          id: nanoid(),
          ...data,
          apiKey: data.apiKey ?? "",
          organizationId: orgId,
        })
        .returning(),
    );
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw providerNameTakenError(data.name);
    throw error;
  }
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
  orgId: string,
  providerId: string,
  fields: ProviderUpdateFields,
): Promise<ProviderUpdateResult> {
  const data = dedupeModels(fields);
  const { providerType } = data;
  requireBedrockCredentials(data);
  const stripped = stripUnsupportedProviderFields(data, null);

  return db.transaction(async (tx) => {
    const existing = await requireOrgScoped(tx, "provider", providerId, orgId);
    const where: SQL = orgScopedWhere("provider", providerId, orgId);

    // why: an unchanged pointer is exempt only while modelIds is unchanged; shrinking the list must re-validate the pointer (#2346)
    const nextModelIds = data.modelIds.map((model) => model.id).sort();
    const prevModelIds = existing.modelIds.map((model) => model.id).sort();
    const modelListChanged =
      nextModelIds.length !== prevModelIds.length ||
      nextModelIds.some((id, index) => id !== prevModelIds[index]);

    const pointersToCheck = modelListChanged
      ? [data.memoryExtractionModelId]
      : [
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
    const previousModels = await currentProviderModels(providerId, tx);

    let row: ProviderRow | undefined;
    try {
      [row] = await tx
        .update(providerTable)
        .set({
          ...data,
          apiKey: data.apiKey ?? "",
          ...stripped,
          updatedAt: new Date(),
        })
        .where(where)
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) throw providerNameTakenError(data.name);
      throw error;
    }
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
    .select({ name: agentTable.name, archivedAt: agentTable.archivedAt })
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
      agents.map((a) => `${a.name}${a.archivedAt ? " (archived)" : ""}`),
    );
  }
}

export async function deleteProvider(
  orgId: string,
  providerId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await requireSharedDeletable(tx, "provider", providerId);
    const where: SQL = orgScopedWhere("provider", providerId, orgId);
    await requireNoAgents(providerId, tx);

    const result = await tx.delete(providerTable).where(where).returning();

    if (result.length === 0) {
      throw new NotFoundError("Provider not found");
    }
  });
}
