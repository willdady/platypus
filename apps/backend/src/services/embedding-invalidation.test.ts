import { describe, it, expect, beforeEach } from "vitest";
import { mockLogger } from "../test-setup.ts";
import { mockDb, renderSql, resetMockDb } from "../test-utils.ts";

import { nullifyEmbeddingsForProvider } from "./embedding-invalidation.ts";

describe("nullifyEmbeddingsForProvider", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("nullifies embeddings in the workspaces that embed with the provider, and logs the count", async () => {
    mockDb.execute.mockResolvedValue({ rowCount: 3 });

    await nullifyEmbeddingsForProvider("p1");

    expect(mockDb.execute).toHaveBeenCalledTimes(1);
    const rendered = renderSql(mockDb.execute.mock.calls[0][0]);
    expect(rendered.params).toEqual(["p1"]);
    expect(rendered.sql).toMatch(
      /UPDATE memory_daily_summary\s+SET embedding = NULL.*memory_embedding_provider_id = \$1/s,
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      { providerId: "p1", rowCount: 3 },
      expect.any(String),
    );
  });

  it("stays quiet when no rows are affected", async () => {
    mockDb.execute.mockResolvedValue({ rowCount: 0 });

    await expect(nullifyEmbeddingsForProvider("p1")).resolves.toBeUndefined();
    expect(mockLogger.info).not.toHaveBeenCalled();
  });
});
