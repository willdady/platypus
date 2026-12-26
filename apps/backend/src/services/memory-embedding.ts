import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { ConcreteModelId } from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionRecap as agentSessionRecapTable,
  workspace as workspaceTable,
  type provider as providerTable,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { generateEmbedding } from "./embedding.ts";
import { errorLogFields } from "./error-log-fields.ts";
import { listScopedByIdsForWorkspaces } from "./scoped-resource.ts";

export const RECAP_EMBED_BATCH_LIMIT = 100;

type RecapToEmbed = { agentSessionId: string; recap: string };

export type EmbedPendingRecapsArgs = {
  deadline: number;
  signal?: AbortSignal;
};

const recapsToEmbedIn = async (
  workspaceId: string,
  provider: typeof providerTable.$inferSelect,
  limit: number,
): Promise<RecapToEmbed[]> => {
  const rows = await db
    .select({
      agentSessionId: agentSessionRecapTable.agentSessionId,
      recap: agentSessionRecapTable.recap,
    })
    .from(agentSessionRecapTable)
    .innerJoin(
      agentSessionTable,
      eq(agentSessionTable.id, agentSessionRecapTable.agentSessionId),
    )
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        sql`(
          ${agentSessionRecapTable.embedding} IS NULL
          OR ${agentSessionRecapTable.embeddingProviderId} IS DISTINCT FROM ${provider.id}
          OR ${agentSessionRecapTable.embeddingModelId} IS DISTINCT FROM ${provider.embeddingModelId}
          OR ${agentSessionRecapTable.embeddingDimensions} IS DISTINCT FROM ${provider.embeddingDimensions}
        )`,
      ),
    )
    .orderBy(sql`${agentSessionRecapTable.updatedAt} DESC`)
    .limit(limit);
  return rows;
};

const storeEmbedding = async (
  agentSessionId: string,
  recap: string,
  provider: typeof providerTable.$inferSelect,
  vector: number[],
): Promise<void> => {
  if (!provider.embeddingModelId) return;
  await db.execute(sql`
    UPDATE "agent_session_recap"
    SET "embedding" = ${JSON.stringify(vector)}::vector,
        "embedding_provider_id" = ${provider.id},
        "embedding_model_id" = ${provider.embeddingModelId},
        "embedding_dimensions" = ${provider.embeddingDimensions}
    WHERE "agent_session_id" = ${agentSessionId}
      AND "recap" = ${recap}
  `);
};

export const embedPendingSessionRecaps = async ({
  deadline,
  signal,
}: EmbedPendingRecapsArgs): Promise<void> => {
  const workspaces = await db
    .select()
    .from(workspaceTable)
    .where(
      and(
        isNotNull(workspaceTable.memoryExtractionProviderId),
        isNotNull(workspaceTable.memoryEmbeddingProviderId),
      ),
    );
  if (workspaces.length === 0) return;

  const providerIds = [
    ...new Set(
      workspaces
        .map((workspace) => workspace.memoryEmbeddingProviderId)
        .filter((id): id is string => !!id),
    ),
  ];
  const visible = await listScopedByIdsForWorkspaces(
    db,
    "provider",
    providerIds,
    workspaces.map((workspace) => ({
      orgId: workspace.organizationId,
      workspaceId: workspace.id,
    })),
  );

  let handled = 0;
  for (const workspace of workspaces) {
    if (handled >= RECAP_EMBED_BATCH_LIMIT) break;
    if (signal?.aborted) {
      logger.info(
        "Memory embedding stopped for shutdown, before the next Workspace",
      );
      return;
    }
    if (Date.now() >= deadline) {
      logger.warn(
        "Memory extraction batch hit its deadline, before embedding the next Workspace's recaps",
      );
      return;
    }
    const providerId = workspace.memoryEmbeddingProviderId;
    if (!providerId) continue;
    const provider = visible.get(workspace.id)?.get(providerId)?.row;
    if (!provider) {
      logger.warn(
        { workspaceId: workspace.id, providerId },
        "Memory recap embedding skipped: the embedding Provider is not visible in this workspace",
      );
      continue;
    }
    if (!provider.embeddingModelId) {
      logger.warn(
        { workspaceId: workspace.id, providerId },
        "Memory recap embedding skipped: the embedding Provider has no embedding model configured",
      );
      continue;
    }
    const rows = await recapsToEmbedIn(
      workspace.id,
      provider,
      RECAP_EMBED_BATCH_LIMIT - handled,
    );
    for (const row of rows) {
      if (signal?.aborted) {
        logger.info(
          "Memory embedding stopped for shutdown, before the next recap",
        );
        return;
      }
      if (Date.now() >= deadline) {
        logger.warn(
          "Memory extraction batch hit its deadline, before the next recap",
        );
        return;
      }
      handled++;
      try {
        const vector = await generateEmbedding(
          provider,
          provider.embeddingModelId as ConcreteModelId,
          row.recap,
          row.agentSessionId,
          signal,
        );
        await storeEmbedding(row.agentSessionId, row.recap, provider, vector);
      } catch (error) {
        logger.warn(
          {
            ...errorLogFields(error),
            workspaceId: workspace.id,
            agentSessionId: row.agentSessionId,
            providerId: provider.id,
          },
          "Memory recap embedding failed; skipping the rest of this Workspace until the next run",
        );
        break;
      }
    }
  }
  if (handled > 0) {
    logger.info(
      { recapCount: handled },
      "Memory recap embedding batch completed",
    );
  }
};
