import { sql } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import { logger } from "../logger.ts";

export async function nullifyEmbeddingsForProvider(
  providerId: string,
  exec: Executor = db,
): Promise<void> {
  const result = await exec.execute(sql`
    UPDATE memory_daily_summary
    SET embedding = NULL, updated_at = NOW()
    WHERE workspace_id IN (
      SELECT id FROM workspace WHERE memory_embedding_provider_id = ${providerId}
    )
    AND embedding IS NOT NULL
  `);

  if (result.rowCount && result.rowCount > 0) {
    logger.info(
      { providerId, rowCount: result.rowCount },
      "Nullified memory embeddings due to provider embedding config change",
    );
  }
}
