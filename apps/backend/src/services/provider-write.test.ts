import { describe, it, expect, vi, beforeEach } from "vitest";
import { asDb, mockDb, resetMockDb, seedDb } from "../test-utils.ts";

vi.mock("./embedding-invalidation.ts", () => ({
  handleEmbeddingConfigChange: vi.fn().mockResolvedValue(undefined),
  nullifyEmbeddingsForProvider: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./model-alias-migration.ts", () => ({
  currentProviderModels: vi.fn().mockResolvedValue(null),
  deMigrateOrphanedAliases: vi.fn().mockResolvedValue([]),
}));

import {
  createProvider,
  updateProvider,
  deleteProvider,
} from "./provider-write.ts";
import type {
  ProviderCreateFields,
  ProviderUpdateFields,
} from "./provider-write.ts";
import {
  handleEmbeddingConfigChange,
  nullifyEmbeddingsForProvider,
} from "./embedding-invalidation.ts";
import {
  currentProviderModels,
  deMigrateOrphanedAliases,
} from "./model-alias-migration.ts";
import { orgScopedWhere, workspaceScopedWhere } from "./scoped-resource.ts";
import {
  ConflictError,
  LockedError,
  NotFoundError,
  ValidationError,
} from "../errors.ts";

const workspaceCtx = { orgId: "org-1", workspaceId: "ws-1" };

const baseFields = (): ProviderCreateFields => ({
  name: "OpenAI",
  providerType: "OpenAI",
  apiKey: "sk-123",
  apiMode: "responses",
  searchSource: "native",
  modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
  memoryExtractionModelId: "gpt-4",
});

const updateFields = (): ProviderUpdateFields => baseFields();

// why: distinct from mockDb, so a helper handed db instead of tx fails the match
const tx = new Proxy(mockDb, {});
const exec = asDb<Parameters<typeof createProvider>[2]>(mockDb);

describe("provider-write module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
    vi.mocked(handleEmbeddingConfigChange).mockResolvedValue(undefined);
    vi.mocked(nullifyEmbeddingsForProvider).mockResolvedValue(undefined);
    vi.mocked(currentProviderModels).mockResolvedValue(null);
    vi.mocked(deMigrateOrphanedAliases).mockResolvedValue([]);
    mockDb.transaction.mockImplementation((cb) => cb(tx));
  });

  describe("createProvider", () => {
    it("inserts a workspace-scoped provider with a generated id", async () => {
      const inserted = { id: "p1", workspaceId: "ws-1" };
      mockDb.returning.mockResolvedValueOnce([inserted]);

      const row = await createProvider(
        { kind: "workspace", ctx: workspaceCtx },
        baseFields(),
        exec,
      );

      expect(row).toEqual(inserted);
      const values = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
      expect(values.workspaceId).toBe("ws-1");
      expect(values.organizationId).toBeNull();
      expect(typeof values.id).toBe("string");
    });

    it("inserts an organization-scoped provider with no workspace", async () => {
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await createProvider(
        { kind: "organization", orgId: "org-1" },
        baseFields(),
        exec,
      );

      const values = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
      expect(values.organizationId).toBe("org-1");
      expect(values.workspaceId).toBeNull();
    });

    it("dedupes modelIds before insert", async () => {
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await createProvider(
        { kind: "workspace", ctx: workspaceCtx },
        {
          ...baseFields(),
          modelIds: [
            { id: "gpt-4", passthroughFileTypes: [] },
            { id: "gpt-4", passthroughFileTypes: [] },
          ],
        },
        exec,
      );

      const values = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
      expect(values.modelIds).toEqual([
        { id: "gpt-4", passthroughFileTypes: [] },
      ]);
    });

    it.each([["memoryExtractionModelId", "gpt-3.5"]] as const)(
      "rejects a %s that is not among the provider modelIds with the Test wording",
      async (field, modelId) => {
        await expect(
          createProvider(
            { kind: "workspace", ctx: workspaceCtx },
            { ...baseFields(), [field]: modelId },
            exec,
          ),
        ).rejects.toThrow(
          new ValidationError(
            `Model "${modelId}" is not one of this Provider's models.`,
          ),
        );
        expect(mockDb.values).not.toHaveBeenCalled();
      },
    );

    it("accepts the chat pointers when each is listed in modelIds", async () => {
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);
      await expect(
        createProvider(
          { kind: "workspace", ctx: workspaceCtx },
          baseFields(),
          exec,
        ),
      ).resolves.toBeDefined();
    });

    it("keeps embeddingModelId free text that need not be in modelIds", async () => {
      // why: embeddingModelId is typed free text and the embedding Test probe never resolves it against modelIds
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);
      await expect(
        createProvider(
          { kind: "workspace", ctx: workspaceCtx },
          {
            ...baseFields(),
            modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
            embeddingModelId: "text-embedding-3-large",
          },
          exec,
        ),
      ).resolves.toBeDefined();
    });
  });

  describe("updateProvider", () => {
    it("updates a workspace-scoped provider, checking it exists before touching embeddings", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);
      const updated = { id: "p1", workspaceId: "ws-1", name: "Renamed" };
      mockDb.returning.mockResolvedValueOnce([updated]);

      const result = await updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        { ...updateFields(), name: "Renamed" },
      );

      expect(result).toEqual({ row: updated, aliasRepoints: [] });
      expect(mockDb.transaction).toHaveBeenCalledOnce();
      expect(handleEmbeddingConfigChange).toHaveBeenCalledWith(
        "p1",
        { embeddingModelId: undefined, embeddingDimensions: undefined },
        tx,
      );
      expect(mockDb.where).toHaveBeenLastCalledWith(
        workspaceScopedWhere("provider", "p1", "ws-1"),
      );
    });

    it("rejects a changed pointer that is not listed in the submitted modelIds", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);

      const update = updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        {
          ...updateFields(),
          memoryExtractionModelId: "gpt-3.5",
        },
      );
      await expect(update).rejects.toThrow(ValidationError);
      await expect(update).rejects.toThrow(
        'Model "gpt-3.5" is not one of this Provider\'s models.',
      );
      expect(mockDb.update).not.toHaveBeenCalled();
      expect(handleEmbeddingConfigChange).not.toHaveBeenCalled();
    });

    it("rejects when shrinking modelIds strands an unchanged pointer", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [
            { id: "gpt-4", passthroughFileTypes: [] },
            { id: "gpt-3.5", passthroughFileTypes: [] },
          ],
        },
      ]);

      const update = updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        {
          ...updateFields(),
          modelIds: [{ id: "gpt-3.5", passthroughFileTypes: [] }],
        },
      );
      await expect(update).rejects.toThrow(ValidationError);
      await expect(update).rejects.toThrow(/Model "gpt-4"/);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("does not re-validate an unchanged pointer that is already a stale row", async () => {
      // why: unchanged stale pointers are out of scope and must not block an unrelated edit; both stay "m" with empty modelIds
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "m",
          embeddingModelId: null,
          modelIds: [],
        },
      ]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await expect(
        updateProvider({ kind: "workspace", ctx: workspaceCtx }, "p1", {
          ...updateFields(),
          modelIds: [],
          memoryExtractionModelId: "m",
        }),
      ).resolves.toBeDefined();
    });

    it("throws NotFoundError when the provider is deleted before the write", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);
      mockDb.returning.mockResolvedValueOnce([]);
      await expect(
        updateProvider(
          { kind: "workspace", ctx: workspaceCtx },
          "p1",
          updateFields(),
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it("clears incompatible stored settings when a provider changes type", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await updateProvider({ kind: "workspace", ctx: workspaceCtx }, "p1", {
        ...updateFields(),
        providerType: "Anthropic",
      });

      const clearedEmbedding = {
        embeddingModelId: null,
        embeddingDimensions: null,
      };
      expect(handleEmbeddingConfigChange).toHaveBeenCalledWith(
        "p1",
        clearedEmbedding,
        tx,
      );
      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: "Anthropic",
          extraBody: null,
          region: null,
          organization: null,
          project: null,
          ...clearedEmbedding,
        }),
      );
    });

    it("throws NotFoundError for a workspace-scoped provider not visible here, before touching embeddings", async () => {
      mockDb.limit.mockResolvedValueOnce([]);

      await expect(
        updateProvider(
          { kind: "workspace", ctx: workspaceCtx },
          "missing",
          updateFields(),
        ),
      ).rejects.toThrow(NotFoundError);
      expect(handleEmbeddingConfigChange).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("throws LockedError for an attached Shared provider on the workspace surface", async () => {
      mockDb.limit
        .mockResolvedValueOnce([
          { id: "p1", organizationId: "org-1", workspaceId: null },
        ])
        .mockResolvedValueOnce([{ id: "att-1" }]);

      await expect(
        updateProvider(
          { kind: "workspace", ctx: workspaceCtx },
          "p1",
          updateFields(),
        ),
      ).rejects.toThrow(LockedError);
      expect(handleEmbeddingConfigChange).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("updates an organization-scoped provider after checking it is a Shared resource here (#605)", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          organizationId: "org-1",
          workspaceId: null,
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);
      const updated = { id: "p1", organizationId: "org-1" };
      mockDb.returning.mockResolvedValueOnce([updated]);

      const result = await updateProvider(
        { kind: "organization", orgId: "org-1" },
        "p1",
        updateFields(),
      );

      expect(result).toEqual({ row: updated, aliasRepoints: [] });
      expect(handleEmbeddingConfigChange).toHaveBeenCalledWith(
        "p1",
        { embeddingModelId: undefined, embeddingDimensions: undefined },
        tx,
      );
      expect(mockDb.where).toHaveBeenLastCalledWith(
        orgScopedWhere("provider", "p1", "org-1"),
      );
    });

    it("throws NotFoundError for an organization-scoped provider that is not Shared here, before touching embeddings (#605)", async () => {
      mockDb.limit.mockResolvedValueOnce([]);

      await expect(
        updateProvider(
          { kind: "organization", orgId: "org-1" },
          "missing",
          updateFields(),
        ),
      ).rejects.toThrow(NotFoundError);
      expect(handleEmbeddingConfigChange).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("snapshots models before the write and de-migrates orphaned aliases after", async () => {
      mockDb.limit.mockResolvedValueOnce([
        {
          id: "p1",
          workspaceId: "ws-1",
          memoryExtractionModelId: "gpt-4",
          modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        },
      ]);
      const previousModels = [
        { id: "gpt-4", alias: "flagship", passthroughFileTypes: [] },
      ];
      const nextModels = [{ id: "gpt-4", passthroughFileTypes: [] }];
      vi.mocked(currentProviderModels).mockResolvedValueOnce(previousModels);
      vi.mocked(deMigrateOrphanedAliases).mockResolvedValueOnce([
        { alias: "flagship", modelId: "gpt-4", agents: 2 },
      ]);
      const updated = { id: "p1" };
      mockDb.returning.mockResolvedValueOnce([updated]);

      const result = await updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        { ...updateFields(), modelIds: nextModels },
      );

      expect(currentProviderModels).toHaveBeenCalledWith("p1", tx);
      expect(deMigrateOrphanedAliases).toHaveBeenCalledWith(
        "p1",
        previousModels,
        nextModels,
        tx,
      );
      expect(result.aliasRepoints).toEqual([
        { alias: "flagship", modelId: "gpt-4", agents: 2 },
      ]);
    });

    it("throws ConflictError when switching to a non-embedding type while a Workspace uses the provider for memory embeddings", async () => {
      const fake = seedDb({
        provider: [
          {
            id: "p1",
            workspaceId: null,
            organizationId: "org-1",
            providerType: "OpenAI",
            embeddingModelId: "text-embedding-3-small",
            modelIds: [],
          },
        ],
        workspace: [
          {
            id: "ws-1",
            organizationId: "org-1",
            name: "Support",
            memoryEmbeddingProviderId: "p1",
          },
          {
            id: "ws-2",
            organizationId: "org-1",
            name: "Billing",
            memoryEmbeddingProviderId: "p1",
          },
        ],
      });

      const updating = updateProvider(
        { kind: "organization", orgId: "org-1" },
        "p1",
        {
          ...updateFields(),
          providerType: "Anthropic",
        },
      );

      await expect(updating).rejects.toThrow(ConflictError);
      await expect(updating).rejects.toThrow(
        'Cannot switch to Anthropic: this provider is used for memory embeddings by 2 workspaces ("Support", "Billing"). Switch them to another embedding provider first.',
      );
      expect(handleEmbeddingConfigChange).not.toHaveBeenCalled();
      expect(fake.tables.provider[0]?.providerType).toBe("OpenAI");
    });

    it("allows renaming a non-embedding Provider a Workspace uses for memory embeddings when its type is unchanged", async () => {
      seedDb({
        provider: [
          {
            id: "p1",
            workspaceId: "ws-1",
            organizationId: null,
            providerType: "Anthropic",
            name: "Legacy",
            embeddingModelId: "old-embedding",
            modelIds: [],
          },
        ],
        workspace: [
          {
            id: "ws-1",
            organizationId: "org-1",
            name: "Support",
            memoryEmbeddingProviderId: "p1",
          },
        ],
      });

      const result = await updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        {
          ...updateFields(),
          providerType: "Anthropic",
          name: "Renamed",
        },
      );

      expect(result.row.name).toBe("Renamed");
    });

    it("allows switching to another embedding-capable type while a Workspace uses the provider for memory embeddings", async () => {
      seedDb({
        provider: [
          {
            id: "p1",
            workspaceId: "ws-1",
            organizationId: null,
            providerType: "OpenAI",
            embeddingModelId: "text-embedding-3-small",
            modelIds: [],
          },
        ],
        workspace: [
          {
            id: "ws-1",
            organizationId: "org-1",
            name: "Support",
            memoryEmbeddingProviderId: "p1",
          },
        ],
      });

      const result = await updateProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
        {
          ...updateFields(),
          providerType: "Google",
          embeddingModelId: "gemini-embedding-001",
        },
      );

      expect(result.row.providerType).toBe("Google");
    });
  });

  describe("deleteProvider", () => {
    it("deletes a workspace-scoped provider and invalidates embeddings, without de-migrating aliases", async () => {
      mockDb.limit.mockResolvedValueOnce([{ id: "p1", workspaceId: "ws-1" }]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await deleteProvider({ kind: "workspace", ctx: workspaceCtx }, "p1");

      expect(mockDb.transaction).toHaveBeenCalledOnce();
      expect(nullifyEmbeddingsForProvider).toHaveBeenCalledWith("p1", tx);
      expect(deMigrateOrphanedAliases).not.toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenLastCalledWith(
        workspaceScopedWhere("provider", "p1", "ws-1"),
      );
    });

    it("throws LockedError for an attached Shared provider on the workspace surface, before invalidating embeddings", async () => {
      mockDb.limit
        .mockResolvedValueOnce([
          { id: "p1", organizationId: "org-1", workspaceId: null },
        ])
        .mockResolvedValueOnce([{ id: "att-1" }]);

      await expect(
        deleteProvider({ kind: "workspace", ctx: workspaceCtx }, "p1"),
      ).rejects.toThrow(LockedError);
      expect(nullifyEmbeddingsForProvider).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it("throws ConflictError naming the Agent that still uses a workspace-scoped provider, before invalidating embeddings", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", workspaceId: "ws-1", organizationId: null }],
        agent: [
          { id: "a1", workspaceId: "ws-1", providerId: "p1", name: "Helper" },
          { id: "a2", workspaceId: "ws-1", providerId: "p2", name: "Other" },
        ],
      });

      const deleting = deleteProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
      );

      await expect(deleting).rejects.toThrow(ConflictError);
      await expect(deleting).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Helper"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
      expect(nullifyEmbeddingsForProvider).not.toHaveBeenCalled();
    });

    it("still counts an archived Agent and marks it archived in the conflict", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", workspaceId: "ws-1", organizationId: null }],
        agent: [
          {
            id: "a1",
            workspaceId: "ws-1",
            providerId: "p1",
            name: "Helper",
            archivedAt: "2026-01-01",
          },
        ],
      });

      const deleting = deleteProvider(
        { kind: "workspace", ctx: workspaceCtx },
        "p1",
      );

      await expect(deleting).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Helper (archived)"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("refuses to delete a Provider an Agent uses as its Fallback model", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", workspaceId: "ws-1", organizationId: null }],
        agent: [
          {
            id: "a1",
            workspaceId: "ws-1",
            providerId: "p2",
            fallbackProviderId: "p1",
            name: "Fallback user",
          },
        ],
      });

      await expect(
        deleteProvider({ kind: "workspace", ctx: workspaceCtx }, "p1"),
      ).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Fallback user"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
      expect(nullifyEmbeddingsForProvider).not.toHaveBeenCalled();
    });

    it("throws ConflictError naming the Agents that still use an organization-scoped provider", async () => {
      const fake = seedDb({
        provider: [{ id: "p2", workspaceId: null, organizationId: "org-1" }],
        agent: [
          { id: "a1", workspaceId: null, providerId: "p2", name: "Shared" },
          { id: "a2", workspaceId: "ws-1", providerId: "p2", name: "Local" },
        ],
      });

      await expect(
        deleteProvider({ kind: "organization", orgId: "org-1" }, "p2"),
      ).rejects.toThrow(
        'Cannot delete: this provider is used by 2 agents ("Shared", "Local"). Delete them or switch them to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
      expect(nullifyEmbeddingsForProvider).not.toHaveBeenCalled();
    });

    it("deletes an organization-scoped provider once it is confirmed deletable", async () => {
      mockDb.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await deleteProvider({ kind: "organization", orgId: "org-1" }, "p1");

      expect(nullifyEmbeddingsForProvider).toHaveBeenCalledWith("p1", tx);
      expect(mockDb.where).toHaveBeenLastCalledWith(
        orgScopedWhere("provider", "p1", "org-1"),
      );
    });

    it("throws ConflictError while an Attachment still references the organization-scoped provider", async () => {
      mockDb.limit.mockResolvedValueOnce([{ id: "att-1" }]);

      await expect(
        deleteProvider({ kind: "organization", orgId: "org-1" }, "p1"),
      ).rejects.toThrow(ConflictError);
      expect(nullifyEmbeddingsForProvider).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the organization-scoped delete matches no row", async () => {
      mockDb.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([]);

      await expect(
        deleteProvider({ kind: "organization", orgId: "org-1" }, "missing"),
      ).rejects.toThrow(NotFoundError);
    });
  });
});
