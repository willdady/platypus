import type { ProviderRow } from "./provider-write.ts";

export const makeProviderRow = (
  over: Partial<ProviderRow> = {},
): ProviderRow => ({
  id: "p1",
  name: "Test",
  organizationId: "org-1",
  providerType: "OpenAI",
  apiKey: "sk-test",
  apiMode: "chat",
  searchSource: "native",
  modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
  memoryExtractionModelId: "gpt-4",
  memoryExtractionModelSettings: null,
  region: null,
  baseUrl: null,
  headers: null,
  extraBody: null,
  organization: null,
  project: null,
  securityGuardrails: null,
  embeddingModelId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});
