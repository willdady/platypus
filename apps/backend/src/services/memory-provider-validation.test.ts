import { describe, it, expect, beforeEach } from "vitest";
import { resetMockDb, seedDb } from "../test-utils.ts";
import { requireMemoryProviderCapable } from "./memory-provider-validation.ts";

const orgId = "org-1";
const workspaceScope = { orgId, workspaceId: "ws-1" };
const orgScope = { orgId };

const provider = (
  id: string,
  organizationId: string,
  models: { memoryExtractionModelId?: string; embeddingModelId?: string },
  providerType = "OpenAI",
) => ({
  id,
  providerType,
  organizationId,
  memoryExtractionModelId: models.memoryExtractionModelId ?? null,
  embeddingModelId: models.embeddingModelId ?? null,
});

describe("requireMemoryProviderCapable", () => {
  beforeEach(() => {
    resetMockDb();
    seedDb({
      provider: [
        provider("ws-capable", orgId, {
          memoryExtractionModelId: "m",
          embeddingModelId: "e",
        }),
        provider("ws-bare", orgId, {}),
        provider("shared-capable", orgId, {
          memoryExtractionModelId: "m",
          embeddingModelId: "e",
        }),
        provider("shared-bare", orgId, {}),
        provider(
          "legacy-anthropic",
          orgId,
          { embeddingModelId: "old-embedding" },
          "Anthropic",
        ),
        provider("other-workspace-only", orgId, {
          memoryExtractionModelId: "m",
          embeddingModelId: "e",
        }),
        provider("other-org", "org-2", {
          memoryExtractionModelId: "m",
          embeddingModelId: "e",
        }),
      ],
      attachment: [
        {
          id: "att-1",
          workspaceId: "ws-1",
          resourceType: "provider",
          resourceId: "ws-capable",
        },
        {
          id: "att-2",
          workspaceId: "ws-1",
          resourceType: "provider",
          resourceId: "ws-bare",
        },
        {
          id: "att-3",
          workspaceId: "ws-1",
          resourceType: "provider",
          resourceId: "shared-capable",
        },
        {
          id: "att-4",
          workspaceId: "ws-1",
          resourceType: "provider",
          resourceId: "legacy-anthropic",
        },
        {
          id: "att-5",
          workspaceId: "ws-2",
          resourceType: "provider",
          resourceId: "other-workspace-only",
        },
      ],
    });
  });

  it("passes when no memory provider is set", async () => {
    await expect(
      requireMemoryProviderCapable({}, workspaceScope),
    ).resolves.toBeUndefined();
  });

  it("passes for providers visible in the workspace with the models", async () => {
    await expect(
      requireMemoryProviderCapable(
        {
          memoryExtractionProviderId: "ws-capable",
          memoryEmbeddingProviderId: "shared-capable",
        },
        workspaceScope,
      ),
    ).resolves.toBeUndefined();
  });

  it("passes for an Organization provider with the model in org scope", async () => {
    await expect(
      requireMemoryProviderCapable(
        { memoryEmbeddingProviderId: "shared-capable" },
        orgScope,
      ),
    ).resolves.toBeUndefined();
  });

  it.each([workspaceScope, orgScope])(
    "rejects an unsupported legacy embedding provider in %j",
    async (scope) => {
      await expect(
        requireMemoryProviderCapable(
          { memoryEmbeddingProviderId: "legacy-anthropic" },
          scope,
        ),
      ).rejects.toThrow(
        "Provider type 'Anthropic' does not support text embeddings.",
      );
    },
  );

  it("rejects a provider missing from the scope", async () => {
    await expect(
      requireMemoryProviderCapable(
        { memoryExtractionProviderId: "nope" },
        workspaceScope,
      ),
    ).rejects.toThrow(
      "Invalid memory provider settings: memoryExtractionProviderId nope not found",
    );
  });

  it("rejects a provider of another Organization in org scope", async () => {
    await expect(
      requireMemoryProviderCapable(
        { memoryEmbeddingProviderId: "other-org" },
        orgScope,
      ),
    ).rejects.toThrow("memoryEmbeddingProviderId other-org not found");
  });

  it("rejects a provider attached only to another Workspace in workspace scope", async () => {
    await expect(
      requireMemoryProviderCapable(
        { memoryExtractionProviderId: "other-workspace-only" },
        workspaceScope,
      ),
    ).rejects.toThrow(
      "Invalid memory provider settings: memoryExtractionProviderId other-workspace-only not found",
    );
  });

  it("rejects a provider without the model its slot needs", async () => {
    await expect(
      requireMemoryProviderCapable(
        { memoryEmbeddingProviderId: "ws-bare" },
        workspaceScope,
      ),
    ).rejects.toThrow(
      "Invalid memory provider settings: memoryEmbeddingProviderId ws-bare does not have an embedding model configured",
    );
  });

  it("names every offender when both fields are invalid", async () => {
    await expect(
      requireMemoryProviderCapable(
        {
          memoryExtractionProviderId: "shared-bare",
          memoryEmbeddingProviderId: "nope",
        },
        orgScope,
      ),
    ).rejects.toThrow(
      "Invalid memory provider settings: memoryExtractionProviderId shared-bare does not have a memory extraction model configured; memoryEmbeddingProviderId nope not found",
    );
  });
});
