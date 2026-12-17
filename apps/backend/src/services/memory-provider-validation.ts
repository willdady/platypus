import { db, type Executor } from "../index.ts";
import { provider as providerTable } from "../db/schema.ts";
import { ValidationError } from "../errors.ts";
import type { ScopeContext } from "../scope.ts";
import { orgScopedWhereIn, resolveScoped } from "./scoped-resource.ts";
import {
  providerEmbeddingsUnsupportedMessage,
  providerHasEmbeddings,
  type Provider,
} from "@platypus/schemas";

type MemoryProviderSettings = {
  memoryExtractionProviderId?: string | null;
  memoryEmbeddingProviderId?: string | null;
};

type MemoryProviderScope = ScopeContext | { orgId: string };

type MemoryModels = {
  providerType: Provider["providerType"];
  memoryExtractionModelId: string | null;
  embeddingModelId: string | null;
};

const SLOTS = [
  {
    field: "memoryExtractionProviderId",
    column: "memoryExtractionModelId",
    reason: "does not have a memory extraction model configured",
  },
  {
    field: "memoryEmbeddingProviderId",
    column: "embeddingModelId",
    reason: "does not have an embedding model configured",
  },
] as const;

const providersInScope = async (
  ids: string[],
  scope: MemoryProviderScope,
  exec: Executor,
): Promise<Map<string, MemoryModels>> => {
  if ("workspaceId" in scope) {
    const resolved = await Promise.all(
      ids.map((id) => resolveScoped(exec, "provider", id, scope)),
    );
    return new Map(
      resolved.flatMap((r) => (r ? [[r.row.id, r.row] as const] : [])),
    );
  }
  const rows = await exec
    .select({
      id: providerTable.id,
      providerType: providerTable.providerType,
      memoryExtractionModelId: providerTable.memoryExtractionModelId,
      embeddingModelId: providerTable.embeddingModelId,
    })
    .from(providerTable)
    .where(orgScopedWhereIn("provider", ids, scope.orgId));
  return new Map(rows.map((r) => [r.id, r]));
};

type InvalidMemoryProvider = {
  field: keyof MemoryProviderSettings;
  providerId: string;
  message: string;
};

export const invalidMemoryProviders = async (
  data: MemoryProviderSettings,
  scope: MemoryProviderScope,
  exec: Executor = db,
): Promise<InvalidMemoryProvider[]> => {
  const checks = SLOTS.flatMap((slot) => {
    const providerId = data[slot.field];
    return providerId ? [{ ...slot, providerId }] : [];
  });
  if (checks.length === 0) return [];

  const providers = await providersInScope(
    [...new Set(checks.map((c) => c.providerId))],
    scope,
    exec,
  );

  return checks.flatMap(({ field, providerId, column, reason }) => {
    const issue = (detail: string) => [
      { field, providerId, message: `${field} ${providerId}${detail}` },
    ];
    const provider = providers.get(providerId);
    if (!provider) return issue(" not found");
    if (
      field === "memoryEmbeddingProviderId" &&
      !providerHasEmbeddings(provider.providerType)
    ) {
      return issue(
        `: ${providerEmbeddingsUnsupportedMessage(provider.providerType)}`,
      );
    }
    return provider[column] ? [] : issue(` ${reason}`);
  });
};

export const requireMemoryProviderCapable = async (
  data: MemoryProviderSettings,
  scope: MemoryProviderScope,
  exec: Executor = db,
): Promise<void> => {
  const invalid = await invalidMemoryProviders(data, scope, exec);
  if (invalid.length > 0) {
    throw new ValidationError(
      `Invalid memory provider settings: ${invalid.map(({ message }) => message).join("; ")}`,
    );
  }
};
