import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockDb, resetMockDb, asDb } from "../test-utils.ts";
import { eq } from "drizzle-orm";
import { workspace as workspaceTable } from "../db/schema.ts";
import { applyBlueprintsToWorkspace } from "./blueprint-apply.ts";
import { logger } from "../logger.ts";

describe("applyBlueprintsToWorkspace", () => {
  const scope = { orgId: "org-1", workspaceId: "ws-1" };
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockDb.where.mockReturnValue(mockDb);
  });

  const tier2 = (over: Record<string, unknown> = {}) => ({
    memoryExtractionProviderId: null,
    memoryEmbeddingProviderId: null,
    context: null,
    ...over,
  });

  it("runs no queries and returns zero counts for an empty set", async () => {
    const result = await applyBlueprintsToWorkspace(asDb(mockDb), scope, []);
    expect(result).toEqual({ attached: 0, skipped: 0, total: 0 });
    expect(mockDb.select).not.toHaveBeenCalled();
    expect(mockDb.insert).not.toHaveBeenCalled();
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("attaches the deduped union across blueprints (Tier 1)", async () => {
    mockDb.where
      .mockResolvedValueOnce([
        { id: "bp-1", ...tier2() },
        { id: "bp-2", ...tier2() },
      ])
      .mockResolvedValueOnce([
        { resourceType: "agent", resourceId: "agent-1" },
        { resourceType: "agent", resourceId: "agent-1" },
        { resourceType: "skill", resourceId: "skill-1" },
      ]);
    mockDb.returning.mockResolvedValueOnce([{ id: "att-1" }, { id: "att-2" }]);

    const result = await applyBlueprintsToWorkspace(asDb(mockDb), scope, [
      "bp-1",
      "bp-2",
    ]);

    expect(result).toEqual({ attached: 2, skipped: 0, total: 2 });
    const inserted = mockDb.values.mock.calls.at(-1)?.[0] as Array<{
      resourceId: string;
      workspaceId: string;
    }>;
    expect(inserted).toHaveLength(2);
    expect(inserted.map((a) => a.resourceId).sort()).toEqual([
      "agent-1",
      "skill-1",
    ]);
    expect(inserted.every((a) => a.workspaceId === "ws-1")).toBe(true);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("counts already-attached rows as skipped (idempotent re-apply)", async () => {
    mockDb.where
      .mockResolvedValueOnce([{ id: "bp-1", ...tier2() }])
      .mockResolvedValueOnce([
        { resourceType: "agent", resourceId: "agent-1" },
        { resourceType: "skill", resourceId: "skill-1" },
      ]);
    mockDb.returning.mockResolvedValueOnce([{ id: "att-1" }]);

    const result = await applyBlueprintsToWorkspace(asDb(mockDb), scope, [
      "bp-1",
    ]);

    expect(result).toEqual({ attached: 1, skipped: 1, total: 2 });
  });

  it("resolves Tier 2 conflicts last-write-wins by blueprint order; null never clobbers", async () => {
    mockDb.where
      .mockResolvedValueOnce([
        { id: "bp-2", ...tier2({ memoryExtractionProviderId: "prov-B" }) },
        {
          id: "bp-1",
          ...tier2({ memoryExtractionProviderId: "prov-A", context: "ctx-1" }),
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "prov-A",
          providerType: "OpenAI",
          memoryExtractionModelId: "extract",
          embeddingModelId: null,
        },
        {
          id: "prov-B",
          providerType: "OpenAI",
          memoryExtractionModelId: "extract",
          embeddingModelId: null,
        },
      ])
      .mockReturnValueOnce(mockDb)
      .mockResolvedValueOnce([]);
    mockDb.for.mockResolvedValueOnce([
      { memoryExtractionProviderId: null },
    ]);

    const result = await applyBlueprintsToWorkspace(asDb(mockDb), scope, [
      "bp-1",
      "bp-2",
    ]);

    expect(result).toEqual({ attached: 0, skipped: 0, total: 0 });
    expect(mockDb.insert).not.toHaveBeenCalled();
    expect(mockDb.update).toHaveBeenCalledWith(workspaceTable);
    expect(mockDb.where).toHaveBeenLastCalledWith(
      eq(workspaceTable.id, "ws-1"),
    );
    const set = mockDb.set.mock.calls.at(-1)?.[0];
    expect(set).toMatchObject({
      memoryExtractionProviderId: "prov-B",
      context: "ctx-1",
    });
    expect(set).not.toHaveProperty("memoryEmbeddingProviderId");
  });

  it("skips a missing blueprint id without throwing", async () => {
    mockDb.where
      .mockResolvedValueOnce([
        { id: "bp-1", ...tier2({ memoryExtractionProviderId: "prov-A" }) },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "prov-A",
          providerType: "OpenAI",
          memoryExtractionModelId: "extract",
          embeddingModelId: null,
        },
      ])
      .mockReturnValueOnce(mockDb)
      .mockResolvedValueOnce([]);
    mockDb.for.mockResolvedValueOnce([
      { memoryExtractionProviderId: null },
    ]);

    const result = await applyBlueprintsToWorkspace(asDb(mockDb), scope, [
      "bp-1",
      "missing",
    ]);

    expect(result).toEqual({ attached: 0, skipped: 0, total: 0 });
    const set = mockDb.set.mock.calls.at(-1)?.[0];
    expect(set).toMatchObject({ memoryExtractionProviderId: "prov-A" });
  });

  it("logs and skips an unsupported embedding Provider without updating the Workspace", async () => {
    const warn = vi.spyOn(logger, "warn");
    mockDb.where
      .mockResolvedValueOnce([
        { id: "bp-1", ...tier2({ memoryEmbeddingProviderId: "p1" }) },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "p1",
          providerType: "Anthropic",
          embeddingModelId: "old-embedding",
        },
      ]);

    await expect(
      applyBlueprintsToWorkspace(asDb(mockDb), scope, ["bp-1"]),
    ).resolves.toEqual({ attached: 0, skipped: 0, total: 0 });
    expect(warn).toHaveBeenCalledWith(
      {
        ...scope,
        blueprintIds: ["bp-1"],
        field: "memoryEmbeddingProviderId",
        providerId: "p1",
        message:
          "memoryEmbeddingProviderId p1: Provider type 'Anthropic' does not support text embeddings.",
      },
      "Skipped an incompatible Blueprint memory provider setting",
    );
    expect(mockDb.update).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
