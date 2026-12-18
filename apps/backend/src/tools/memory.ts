import { tool, type Tool } from "ai";
import { z } from "zod";
import { eq, and, sql } from "drizzle-orm";
import { db } from "../index.ts";
import {
  memoryDailySummary as memoryDailySummaryTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { generateEmbedding } from "../services/embedding.ts";
import { resolveScoped } from "../services/scoped-resource.ts";
import { pointerSettingModelId } from "../services/model-capability.ts";
import { logger } from "../logger.ts";
import { errorMessage } from "../utils/error-message.ts";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import { capContextText } from "../services/context-text.ts";
import {
  capToolResult,
  registerToolResultReshaper,
} from "../services/tool-result.ts";

export const MEMORY_GET_TOOL_NAME = "memoryGet";

export const MEMORY_SEARCH_TOOL_NAME = "memorySearch";

registerToolResultReshaper(MEMORY_SEARCH_TOOL_NAME, ({ value, capDefault }) =>
  capDefault(value, { notice: "[truncated: Memory]" }),
);

// why: memorySearch exists only with an embedding Provider configured, so building the Tool set cannot reveal the full inventory
export const MEMORY_TOOL_NAMES: readonly string[] = [
  MEMORY_SEARCH_TOOL_NAME,
  MEMORY_GET_TOOL_NAME,
];

const loadEmbeddingConfig = async (workspaceId: string) => {
  const [ws] = await db
    .select({
      organizationId: workspaceTable.organizationId,
      memoryEmbeddingProviderId: workspaceTable.memoryEmbeddingProviderId,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);

  if (!ws?.memoryEmbeddingProviderId) return null;

  const found = await resolveScoped(
    db,
    "provider",
    ws.memoryEmbeddingProviderId,
    { orgId: ws.organizationId, workspaceId },
  );
  const provider = found?.row;
  if (!provider?.embeddingModelId) return null;

  return { provider, modelId: provider.embeddingModelId };
};

export const createMemoryTools = async (
  workspaceId: string,
  userId: string,
  sessionId: string,
  textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
): Promise<Record<string, Tool>> => {
  const embedding = await loadEmbeddingConfig(workspaceId);

  const memoryGet = tool({
    description:
      "Get the daily memory summary for a specific date. Long summaries are truncated.",
    inputSchema: z.object({
      date: z
        .string()
        .describe("The date to retrieve the summary for (YYYY-MM-DD format)"),
    }),
    execute: async ({ date }) => {
      try {
        const [result] = await db
          .select()
          .from(memoryDailySummaryTable)
          .where(
            and(
              eq(memoryDailySummaryTable.userId, userId),
              eq(memoryDailySummaryTable.workspaceId, workspaceId),
              eq(memoryDailySummaryTable.summaryDate, date),
            ),
          )
          .limit(1);

        if (!result) {
          return { error: `No memory summary found for date ${date}` };
        }

        return {
          date: result.summaryDate,
          summary: capContextText(
            result.summary,
            textBudgetChars,
            "Memory summary",
          ),
        };
      } catch (error) {
        logger.error({ error }, "memoryGet tool failed");
        const message = errorMessage(error);
        return { error: `Memory get failed: ${message}` };
      }
    },
  });

  if (!embedding) return { [MEMORY_GET_TOOL_NAME]: memoryGet };

  const memorySearch = tool({
    description:
      "Search past conversation memories by semantic similarity. Returns the most relevant daily summaries matching the query, with a notice if summaries were shortened or matches omitted.",
    inputSchema: z.object({
      query: z.string().describe("The search query to find relevant memories"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(5)
        .describe("Maximum number of results to return (1-20, default 5)"),
    }),
    execute: async ({ query, limit }, { abortSignal }) => {
      try {
        const queryEmbedding = await generateEmbedding(
          embedding.provider,
          pointerSettingModelId(embedding.modelId),
          query,
          sessionId,
          abortSignal,
        );

        const results = await db.execute(sql`
          SELECT
            id,
            summary_date,
            summary,
            1 - (embedding <=> ${JSON.stringify(queryEmbedding)}::vector) as relevance
          FROM memory_daily_summary
          WHERE user_id = ${userId}
            AND workspace_id = ${workspaceId}
            AND embedding IS NOT NULL
          ORDER BY embedding <=> ${JSON.stringify(queryEmbedding)}::vector
          LIMIT ${limit}
        `);

        const rows = results.rows as Array<{
          summary_date: string;
          summary: string;
          relevance: number;
        }>;
        const matches = rows.map((row) => ({
          date: row.summary_date,
          summary: row.summary,
          relevance: Math.round(Number(row.relevance) * 1000) / 1000,
        }));
        return await capToolResult(
          { results: matches },
          MEMORY_SEARCH_TOOL_NAME,
          textBudgetChars,
        );
      } catch (error) {
        logger.error({ error }, "memorySearch tool failed");
        const message = errorMessage(error);
        return { error: `Memory search failed: ${message}` };
      }
    },
  });

  return {
    [MEMORY_SEARCH_TOOL_NAME]: memorySearch,
    [MEMORY_GET_TOOL_NAME]: memoryGet,
  };
};
