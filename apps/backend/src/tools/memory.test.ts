import { describe, it, expect, vi, beforeEach } from "vitest";
import type { z } from "zod";
import {
  callTool,
  dbError,
  mockDb,
  renderSql,
  resetMockDb,
  seedDb,
} from "../test-utils.ts";

vi.mock("../services/embedding.ts", () => ({
  generateEmbedding: vi.fn(),
}));

import { createMemoryTools } from "./memory.ts";
import { generateEmbedding } from "../services/embedding.ts";
import { logger } from "../logger.ts";
import { capModelToolResults } from "../services/tool-result.ts";

const mockGenerateEmbedding = vi.mocked(generateEmbedding);

const workspaceId = "ws-1";
const userId = "user-1";

const EMBEDDING_PROVIDER = {
  id: "prov-1",
  organizationId: null,
  workspaceId,
  providerType: "openai",
  embeddingModelId: "text-embedding-3-small",
};

const mockEmbeddingConfig = (
  provider: Record<string, unknown> | null = EMBEDDING_PROVIDER,
) => {
  mockDb.limit.mockResolvedValueOnce([
    {
      organizationId: "org-1",
      memoryEmbeddingProviderId: provider ? provider.id : null,
    },
  ]);
  if (provider) mockDb.limit.mockResolvedValueOnce([provider]);
};

const createTools = () => createMemoryTools(workspaceId, userId, "chat-1");

describe("createMemoryTools", () => {
  let tools: Awaited<ReturnType<typeof createMemoryTools>>;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
    mockGenerateEmbedding.mockResolvedValue([0.1, 0.2, 0.3]);
  });

  it("offers memorySearch and memoryGet when the workspace has an embedding provider", async () => {
    mockEmbeddingConfig();

    expect(Object.keys(await createTools())).toEqual([
      "memorySearch",
      "memoryGet",
    ]);
  });

  describe("without a usable embedding provider, offers only memoryGet", () => {
    it("when none is configured", async () => {
      mockEmbeddingConfig(null);

      expect(Object.keys(await createTools())).toEqual(["memoryGet"]);
    });

    it("when the workspace row is missing", async () => {
      mockDb.limit.mockResolvedValueOnce([]);

      expect(Object.keys(await createTools())).toEqual(["memoryGet"]);
    });

    it("when the configured provider has no embedding model", async () => {
      mockEmbeddingConfig({ ...EMBEDDING_PROVIDER, embeddingModelId: null });

      expect(Object.keys(await createTools())).toEqual(["memoryGet"]);
    });

    it("when the Shared embedding provider is not attached", async () => {
      mockEmbeddingConfig({
        ...EMBEDDING_PROVIDER,
        organizationId: "org-1",
        workspaceId: null,
      });
      mockDb.limit.mockResolvedValueOnce([]);

      expect(Object.keys(await createTools())).toEqual(["memoryGet"]);
    });
  });

  describe("memorySearch input schema", () => {
    beforeEach(async () => {
      mockEmbeddingConfig();
      tools = await createTools();
    });

    const schema = () =>
      tools.memorySearch.inputSchema as unknown as z.ZodType<{
        query: string;
        limit: number;
      }>;

    it("defaults limit to 5", () => {
      expect(schema().parse({ query: "standups" })).toEqual({
        query: "standups",
        limit: 5,
      });
    });

    it("bounds limit to 1-20", () => {
      expect(schema().safeParse({ query: "x", limit: 0 }).success).toBe(false);
      expect(schema().safeParse({ query: "x", limit: 21 }).success).toBe(false);
      expect(schema().safeParse({ query: "x", limit: 20 }).success).toBe(true);
    });

    it("rejects a non-integer limit", () => {
      expect(schema().safeParse({ query: "x", limit: 2.5 }).success).toBe(
        false,
      );
    });
  });

  describe("memorySearch", () => {
    beforeEach(async () => {
      mockEmbeddingConfig();
      tools = await createTools();
    });

    it("embeds the query with the workspace's provider and model", async () => {
      mockDb.execute.mockResolvedValueOnce({ rows: [] });

      const { signal } = new AbortController();
      await callTool(
        tools.memorySearch,
        { query: "meeting notes", limit: 5 },
        {
          toolCallId: "test",
          messages: [],
          context: undefined,
          abortSignal: signal,
        },
      );

      expect(mockGenerateEmbedding).toHaveBeenCalledWith(
        EMBEDDING_PROVIDER,
        "text-embedding-3-small",
        "meeting notes",
        "chat-1",
        signal,
      );
    });

    it("searches only this user's memories in this workspace, up to the limit", async () => {
      mockDb.execute.mockResolvedValueOnce({ rows: [] });

      await callTool(tools.memorySearch, { query: "x", limit: 7 });

      const { sql, params } = renderSql(mockDb.execute.mock.calls[0][0]);
      expect(sql).toMatch(/user_id = \$2\s+AND workspace_id = \$3/);
      expect(sql).toMatch(/LIMIT \$5\s*$/);
      expect(params[1]).toBe(userId);
      expect(params[2]).toBe(workspaceId);
      expect(params[4]).toBe(7);
    });

    it("maps matched rows to date, summary and relevance", async () => {
      mockDb.execute.mockResolvedValueOnce({
        rows: [
          {
            summary_date: "2026-08-01",
            summary: "Shipped the plugin API",
            relevance: 0.87654321,
          },
          {
            summary_date: "2026-07-30",
            summary: "Reviewed the cascade contract",
            relevance: 0.5,
          },
        ],
      });

      expect(
        await callTool(tools.memorySearch, { query: "plugins", limit: 5 }),
      ).toEqual({
        results: [
          {
            date: "2026-08-01",
            summary: "Shipped the plugin API",
            relevance: 0.877,
          },
          {
            date: "2026-07-30",
            summary: "Reviewed the cascade contract",
            relevance: 0.5,
          },
        ],
      });
    });

    it("coerces a string relevance from the driver", async () => {
      mockDb.execute.mockResolvedValueOnce({
        rows: [
          {
            summary_date: "2026-08-01",
            summary: "Notes",
            relevance: "0.4567" as unknown as number,
          },
        ],
      });

      expect(
        await callTool(tools.memorySearch, { query: "notes", limit: 5 }),
      ).toEqual({
        results: [{ date: "2026-08-01", summary: "Notes", relevance: 0.457 }],
      });
    });

    it("loads the embedding config once per tool set", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });

      await callTool(tools.memorySearch, { query: "first", limit: 5 });
      await callTool(tools.memorySearch, { query: "second", limit: 5 });

      expect(mockDb.select).toHaveBeenCalledTimes(2);
      expect(mockGenerateEmbedding).toHaveBeenCalledTimes(2);
    });

    it("returns an error and logs when the search query fails", async () => {
      mockDb.execute.mockRejectedValueOnce(
        dbError("42P01", "relation is missing"),
      );

      expect(
        await callTool(tools.memorySearch, { query: "x", limit: 5 }),
      ).toEqual({
        error: expect.stringMatching(
          /^Memory search failed: Failed query/,
        ) as string,
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(Error) as unknown }),
        "memorySearch tool failed",
      );
    });

    it("stringifies a non-Error rejection", async () => {
      mockGenerateEmbedding.mockRejectedValueOnce("provider exploded");

      expect(
        await callTool(tools.memorySearch, { query: "x", limit: 5 }),
      ).toEqual({ error: "Memory search failed: provider exploded" });
    });

    it("caps the serialized search result and reports omitted matches", async () => {
      mockEmbeddingConfig();
      const budget = 120;
      const bounded = await createMemoryTools(
        workspaceId,
        userId,
        "chat-1",
        budget,
      );
      const firstSummary = "a".repeat(160);
      mockDb.execute.mockResolvedValueOnce({
        rows: [
          {
            summary_date: "2026-08-01",
            summary: firstSummary,
            relevance: 0.9,
          },
          {
            summary_date: "2026-07-31",
            summary: "Second summary",
            relevance: 0.7,
          },
        ],
      });

      const res = (await callTool(bounded.memorySearch, {
        query: "summaries",
        limit: 5,
      })) as {
        results: Array<{ date: string; summary: string }>;
        _truncation: string;
      };

      expect(JSON.stringify(res).length).toBeLessThanOrEqual(budget);
      expect(res.results).toHaveLength(1);
      expect(res.results[0]?.date).toBe("2026-08-01");
      expect(res.results[0]?.summary).toMatch(/^```\na+\n```$/);
      expect(res._truncation).toBe("[truncated: Memory]");
    });

    it("keeps the Memory notice within the model budget after replay", async () => {
      mockEmbeddingConfig();
      const budget = 100;
      const bounded = await createMemoryTools(
        workspaceId,
        userId,
        "chat-1",
        budget,
      );
      mockDb.execute.mockResolvedValueOnce({
        rows: [
          {
            summary_date: "2026-08-01",
            summary: "a".repeat(100),
            relevance: 0.9,
          },
          {
            summary_date: "2026-07-31",
            summary: "Second summary",
            relevance: 0.7,
          },
        ],
      });

      const res = (await callTool(bounded.memorySearch, {
        query: "summaries",
        limit: 5,
      })) as {
        results: Array<{ date: string; summary: string }>;
        _truncation: string;
      };

      const [message] = await capModelToolResults(
        [
          {
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: "memory-call",
                toolName: "memorySearch",
                output: { type: "json", value: res },
              },
            ],
          },
        ],
        budget,
      );
      if (message.role !== "tool") throw new Error("expected tool message");
      const part = message.content[0];
      if (part.type !== "tool-result" || part.output.type !== "json") {
        throw new Error("expected JSON tool result");
      }
      expect(part.output.value).toEqual(res);
      expect(JSON.stringify(part.output.value).length).toBeLessThanOrEqual(
        budget,
      );
      expect(res.results).toHaveLength(1);
      expect(res._truncation).toBe("[truncated: Memory]");
    });
  });

  describe("memoryGet", () => {
    const summary = (over: Record<string, unknown>) => ({
      id: `m-${String(over.summary)}`,
      userId,
      workspaceId,
      summaryDate: "2026-08-01",
      ...over,
    });

    it("returns this user's summary for a date in this workspace", async () => {
      seedDb({
        memory_daily_summary: [
          summary({ userId: "user-2", summary: "Another user's day" }),
          summary({ workspaceId: "ws-2", summary: "Another workspace's day" }),
          summary({ summaryDate: "2026-07-31", summary: "The day before" }),
          summary({ summary: "Shipped the plugin API" }),
        ],
      });
      tools = await createTools();

      expect(await callTool(tools.memoryGet, { date: "2026-08-01" })).toEqual({
        date: "2026-08-01",
        summary: "Shipped the plugin API",
      });
    });

    it("does not return another user's or workspace's summary for that date", async () => {
      seedDb({
        memory_daily_summary: [
          summary({ userId: "user-2", summary: "Another user's day" }),
          summary({ workspaceId: "ws-2", summary: "Another workspace's day" }),
        ],
      });
      tools = await createTools();

      expect(await callTool(tools.memoryGet, { date: "2026-08-01" })).toEqual({
        error: "No memory summary found for date 2026-08-01",
      });
    });

    it("returns an error and logs when the lookup throws", async () => {
      mockEmbeddingConfig(null);
      tools = await createTools();
      mockDb.limit.mockRejectedValueOnce(dbError("08006", "connection reset"));

      expect(await callTool(tools.memoryGet, { date: "2026-08-01" })).toEqual({
        error: expect.stringMatching(
          /^Memory get failed: Failed query/,
        ) as string,
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(Error) as unknown }),
        "memoryGet tool failed",
      );
    });

    it("stringifies a non-Error rejection", async () => {
      mockEmbeddingConfig(null);
      tools = await createTools();
      mockDb.limit.mockRejectedValueOnce("boom");

      expect(await callTool(tools.memoryGet, { date: "2026-08-01" })).toEqual({
        error: "Memory get failed: boom",
      });
    });

    it("truncates an oversized daily summary to textBudgetChars with a notice", async () => {
      const budget = 120;
      const longSummary = `${"0123456789".repeat(15)}TAIL_TEXT`;
      seedDb({
        memory_daily_summary: [summary({ summary: longSummary })],
      });
      const bounded = await createMemoryTools(
        workspaceId,
        userId,
        "chat-1",
        budget,
      );

      const res = (await callTool(bounded.memoryGet, {
        date: "2026-08-01",
      })) as { date: string; summary: string };

      expect(res.date).toBe("2026-08-01");
      expect(res.summary.length).toBeLessThanOrEqual(budget);
      expect(res.summary).not.toContain("TAIL_TEXT");
      expect(res.summary).toMatch(
        new RegExp(
          `\\[truncated: Memory summary; kept \\d+ of ${longSummary.length} characters\\]`,
        ),
      );
    });
  });
});
