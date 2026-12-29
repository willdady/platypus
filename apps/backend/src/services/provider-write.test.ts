import { describe, it, expect, vi, beforeEach } from "vitest";
import { asDb, mockDb, resetMockDb, seedDb } from "../test-utils.ts";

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
  currentProviderModels,
  deMigrateOrphanedAliases,
} from "./model-alias-migration.ts";
import { orgScopedWhere } from "./scoped-resource.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";

const orgScope = { kind: "organization" as const, orgId: "org-1" };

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

const existingProvider = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  organizationId: "org-1",
  name: "OpenAI",
  memoryExtractionModelId: "gpt-4",
  embeddingModelId: null,
  providerType: "OpenAI",
  modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
  ...over,
});

// why: distinct from mockDb, so a helper handed db instead of tx fails the match
const tx = new Proxy(mockDb, {});
const exec = asDb<Parameters<typeof createProvider>[2]>(mockDb);

describe("provider-write module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
    vi.mocked(currentProviderModels).mockResolvedValue(null);
    vi.mocked(deMigrateOrphanedAliases).mockResolvedValue([]);
    mockDb.transaction.mockImplementation((cb) => cb(tx));
  });

  describe("createProvider", () => {
    it("inserts an organization-scoped provider with a generated id", async () => {
      const inserted = { id: "p1", organizationId: "org-1" };
      mockDb.limit.mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([inserted]);

      const row = await createProvider(orgScope, baseFields(), exec);

      expect(row).toEqual(inserted);
      const values = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
      expect(values.organizationId).toBe("org-1");
      expect(values).not.toHaveProperty("workspaceId");
      expect(typeof values.id).toBe("string");
    });

    it("rejects a name already used in the Organization before inserting", async () => {
      mockDb.limit.mockResolvedValueOnce([{ id: "other" }]);

      await expect(
        createProvider(orgScope, baseFields(), exec),
      ).rejects.toThrow(
        'A Provider named "OpenAI" already exists in this Organization',
      );
      expect(mockDb.values).not.toHaveBeenCalled();
    });

    it("turns a raced unique-name violation into the name field error", async () => {
      mockDb.limit.mockResolvedValueOnce([]);
      mockDb.returning.mockRejectedValueOnce(
        Object.assign(new Error("duplicate key"), { code: "23505" }),
      );

      await expect(
        createProvider(orgScope, baseFields(), exec),
      ).rejects.toMatchObject({
        name: "ValidationError",
        issues: [
          {
            path: ["name"],
            message:
              'A Provider named "OpenAI" already exists in this Organization',
          },
        ],
      });
    });

    it("dedupes modelIds before insert", async () => {
      mockDb.limit.mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await createProvider(
        orgScope,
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
          createProvider(orgScope, { ...baseFields(), [field]: modelId }, exec),
        ).rejects.toThrow(
          new ValidationError(
            `Model "${modelId}" is not one of this Provider's models.`,
          ),
        );
        expect(mockDb.values).not.toHaveBeenCalled();
      },
    );

    it("accepts the chat pointers when each is listed in modelIds", async () => {
      mockDb.limit.mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);
      await expect(
        createProvider(orgScope, baseFields(), exec),
      ).resolves.toBeDefined();
    });

    it("keeps embeddingModelId free text that need not be in modelIds", async () => {
      // why: embeddingModelId is typed free text and the embedding Test probe never resolves it against modelIds
      mockDb.limit.mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);
      await expect(
        createProvider(
          orgScope,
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
    it("updates an organization provider, checking it exists before touching embeddings", async () => {
      mockDb.limit
        .mockResolvedValueOnce([existingProvider()])
        .mockResolvedValueOnce([]);
      const updated = { id: "p1", organizationId: "org-1", name: "Renamed" };
      mockDb.returning.mockResolvedValueOnce([updated]);

      const result = await updateProvider(orgScope, "p1", {
        ...updateFields(),
        name: "Renamed",
      });

      expect(result).toEqual({ row: updated, aliasRepoints: [] });
      expect(mockDb.transaction).toHaveBeenCalledOnce();
      expect(mockDb.where).toHaveBeenLastCalledWith(
        orgScopedWhere("provider", "p1", "org-1"),
      );
    });

    it("rejects renaming onto another Provider's name in the Organization", async () => {
      mockDb.limit
        .mockResolvedValueOnce([existingProvider()])
        .mockResolvedValueOnce([{ id: "other" }]);

      await expect(
        updateProvider(orgScope, "p1", {
          ...updateFields(),
          name: "Taken",
        }),
      ).rejects.toMatchObject({
        name: "ValidationError",
        issues: [
          {
            path: ["name"],
            message:
              'A Provider named "Taken" already exists in this Organization',
          },
        ],
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("rejects a changed pointer that is not listed in the submitted modelIds", async () => {
      mockDb.limit.mockResolvedValueOnce([existingProvider()]);

      const update = updateProvider(orgScope, "p1", {
        ...updateFields(),
        memoryExtractionModelId: "gpt-3.5",
      });
      await expect(update).rejects.toThrow(ValidationError);
      await expect(update).rejects.toThrow(
        'Model "gpt-3.5" is not one of this Provider\'s models.',
      );
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("rejects when shrinking modelIds strands an unchanged pointer", async () => {
      mockDb.limit.mockResolvedValueOnce([
        existingProvider({
          modelIds: [
            { id: "gpt-4", passthroughFileTypes: [] },
            { id: "gpt-3.5", passthroughFileTypes: [] },
          ],
        }),
      ]);

      const update = updateProvider(orgScope, "p1", {
        ...updateFields(),
        modelIds: [{ id: "gpt-3.5", passthroughFileTypes: [] }],
      });
      await expect(update).rejects.toThrow(ValidationError);
      await expect(update).rejects.toThrow(/Model "gpt-4"/);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("does not re-validate an unchanged pointer that is already a stale row", async () => {
      mockDb.limit.mockResolvedValueOnce([
        existingProvider({
          memoryExtractionModelId: "m",
          embeddingModelId: null,
          modelIds: [],
        }),
      ]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await expect(
        updateProvider(orgScope, "p1", {
          ...updateFields(),
          name: "OpenAI",
          modelIds: [],
          memoryExtractionModelId: "m",
        }),
      ).resolves.toBeDefined();
    });

    it("throws NotFoundError when the provider is deleted before the write", async () => {
      mockDb.limit.mockResolvedValueOnce([existingProvider()]);
      mockDb.returning.mockResolvedValueOnce([]);
      await expect(
        updateProvider(orgScope, "p1", updateFields()),
      ).rejects.toThrow(NotFoundError);
    });

    it("clears incompatible stored settings when a provider changes type", async () => {
      mockDb.limit.mockResolvedValueOnce([existingProvider()]);
      mockDb.where
        .mockImplementationOnce(() => mockDb)
        .mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await updateProvider(orgScope, "p1", {
        ...updateFields(),
        providerType: "Anthropic",
      });

      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: "Anthropic",
          extraBody: null,
          region: null,
          organization: null,
          project: null,
          embeddingModelId: null,
        }),
      );
    });

    it("throws NotFoundError for a provider outside this Organization, before touching embeddings", async () => {
      mockDb.limit.mockResolvedValueOnce([]);

      await expect(
        updateProvider(orgScope, "missing", updateFields()),
      ).rejects.toThrow(NotFoundError);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("snapshots models before the write and de-migrates orphaned aliases after", async () => {
      mockDb.limit.mockResolvedValueOnce([existingProvider()]);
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

      const result = await updateProvider(orgScope, "p1", {
        ...updateFields(),
        modelIds: nextModels,
      });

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
            organizationId: "org-1",
            providerType: "OpenAI",
            name: "OpenAI",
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

      const updating = updateProvider(orgScope, "p1", {
        ...updateFields(),
        providerType: "Anthropic",
      });

      await expect(updating).rejects.toThrow(ConflictError);
      await expect(updating).rejects.toThrow(
        'Cannot switch to Anthropic: this provider is used for memory embeddings by 2 workspaces ("Support", "Billing"). Switch them to another embedding provider first.',
      );
      expect(fake.tables.provider[0]?.providerType).toBe("OpenAI");
    });

    it("allows renaming a non-embedding Provider a Workspace uses for memory embeddings when its type is unchanged", async () => {
      seedDb({
        provider: [
          {
            id: "p1",
            organizationId: "org-1",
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

      const result = await updateProvider(orgScope, "p1", {
        ...updateFields(),
        providerType: "Anthropic",
        name: "Renamed",
      });

      expect(result.row.name).toBe("Renamed");
    });

    it("allows switching to another embedding-capable type while a Workspace uses the provider for memory embeddings", async () => {
      seedDb({
        provider: [
          {
            id: "p1",
            organizationId: "org-1",
            providerType: "OpenAI",
            name: "OpenAI",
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

      const result = await updateProvider(orgScope, "p1", {
        ...updateFields(),
        providerType: "Google",
        embeddingModelId: "gemini-embedding-001",
      });

      expect(result.row.providerType).toBe("Google");
    });
  });

  describe("deleteProvider", () => {
    it("deletes an organization-scoped provider once it is confirmed deletable", async () => {
      mockDb.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([{ id: "p1" }]);

      await deleteProvider(orgScope, "p1");

      expect(mockDb.transaction).toHaveBeenCalledOnce();
      expect(deMigrateOrphanedAliases).not.toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenLastCalledWith(
        orgScopedWhere("provider", "p1", "org-1"),
      );
    });

    it("throws ConflictError naming the Agent that still uses the provider", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", organizationId: "org-1" }],
        agent: [
          { id: "a1", workspaceId: "ws-1", providerId: "p1", name: "Helper" },
          { id: "a2", workspaceId: "ws-1", providerId: "p2", name: "Other" },
        ],
      });

      const deleting = deleteProvider(orgScope, "p1");

      await expect(deleting).rejects.toThrow(ConflictError);
      await expect(deleting).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Helper"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("still counts an archived Agent and marks it archived in the conflict", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", organizationId: "org-1" }],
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

      const deleting = deleteProvider(orgScope, "p1");

      await expect(deleting).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Helper (archived)"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("refuses to delete a Provider an Agent uses as its Fallback model", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", organizationId: "org-1" }],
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

      await expect(deleteProvider(orgScope, "p1")).rejects.toThrow(
        'Cannot delete: this provider is used by 1 agent ("Fallback user"). Delete it or switch it to another provider first.',
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("throws ConflictError while an Attachment still references the provider", async () => {
      const fake = seedDb({
        provider: [{ id: "p1", organizationId: "org-1" }],
        attachment: [
          {
            id: "att-1",
            workspaceId: "ws-1",
            resourceType: "provider",
            resourceId: "p1",
          },
        ],
      });

      const deleting = deleteProvider(orgScope, "p1");

      await expect(deleting).rejects.toThrow(ConflictError);
      await expect(deleting).rejects.toThrow(
        "Cannot delete: this provider is attached to one or more workspaces. Detach it first.",
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("throws NotFoundError when the delete matches no row", async () => {
      mockDb.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      mockDb.returning.mockResolvedValueOnce([]);

      await expect(deleteProvider(orgScope, "missing")).rejects.toThrow(
        NotFoundError,
      );
    });
  });
});
