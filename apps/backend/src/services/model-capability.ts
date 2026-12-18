import {
  modelReferenceFor,
  resolveExtractedTextCap,
  resolveModelReference,
  type ConcreteModelId,
  type ModelConfig,
  type ReasoningMap,
} from "@platypus/schemas";
import type { ProviderRow } from "./provider-write.ts";
import { jobInputBudgetChars } from "./job-input-budget.ts";

type ProviderModels = Pick<ProviderRow, "modelIds">;

export const resolveProviderModels = (
  provider: ProviderModels,
): ModelConfig[] => provider.modelIds;

export const providerModelReferences = (provider: ProviderModels): string[] =>
  resolveProviderModels(provider).map(modelReferenceFor);

export const dedupeModelConfigs = (models: ModelConfig[]): ModelConfig[] => {
  const byId = new Map<string, ModelConfig>();
  for (const model of models) {
    if (!byId.has(model.id)) byId.set(model.id, model);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
};

export const resolveModelId = (
  provider: ProviderModels,
  reference: string,
): ConcreteModelId | undefined =>
  resolveModelReference(resolveProviderModels(provider), reference);

export const providerModelNotListedMessage = (modelId: string): string =>
  `Model "${modelId}" is not one of this Provider's models.`;

export const firstUnlistedProviderPointer = (
  provider: ProviderModels,
  pointerIds: ReadonlyArray<string | null | undefined>,
): string | undefined =>
  pointerIds.find(
    (modelId): modelId is string =>
      typeof modelId === "string" &&
      modelId !== "" &&
      resolveModelId(provider, modelId) === undefined,
  );

export const pointerSettingModelId = (value: string): ConcreteModelId =>
  value as ConcreteModelId;

const modelEntry = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): ModelConfig | undefined =>
  resolveProviderModels(provider).find((m) => m.id === modelId);

export const passthroughFileTypesForModel = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): string[] => modelEntry(provider, modelId)?.passthroughFileTypes ?? [];

export const maxExtractedTextCharsForModel = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): number => {
  const entry = modelEntry(provider, modelId);
  const cap = resolveExtractedTextCap(entry?.maxExtractedTextChars);
  return entry?.contextWindow === undefined
    ? cap
    : Math.min(
        cap,
        Math.max(
          1,
          jobInputBudgetChars(entry.contextWindow, entry.maxOutputTokens ?? 0),
        ),
      );
};

export const maxOutputTokensForModel = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): number | undefined => modelEntry(provider, modelId)?.maxOutputTokens;

export const contextWindowForModel = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): number | undefined => modelEntry(provider, modelId)?.contextWindow;

export const reasoningMapForModel = (
  provider: ProviderModels,
  modelId: ConcreteModelId,
): ReasoningMap | undefined => modelEntry(provider, modelId)?.reasoning;
