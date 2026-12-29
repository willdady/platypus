import { sql, type SQL } from "drizzle-orm";
import { logger } from "../logger.ts";

type Database = {
  execute: (query: SQL) => Promise<{ rows: unknown[] }>;
};

export type ConvertedWorkspaceProvider = {
  id: string;
  oldName: string;
  workspaceName: string;
};

type BeforeRow = {
  id: string;
  old_name: string;
  workspace_name: string;
};

type AfterRow = {
  id: string;
  name: string;
};

// why: captured before the migration runs, because afterwards there is no Workspace column to read from
export const providersToConvert = async (
  database: Database,
): Promise<ConvertedWorkspaceProvider[]> => {
  const table = await database.execute(sql`
    SELECT to_regclass('public.provider') IS NOT NULL AS "present"
  `);
  if (!(table.rows[0] as { present?: boolean } | undefined)?.present) return [];

  const column = await database.execute(sql`
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'provider'
      AND column_name = 'workspace_id'
    LIMIT 1
  `);
  if (column.rows.length === 0) return [];

  const rows = await database.execute(sql`
    SELECT p."id", p."name" AS "old_name", w."name" AS "workspace_name"
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
    ORDER BY w."organization_id", w."name", w."id", p."id"
  `);
  return (rows.rows as BeforeRow[]).map((row) => ({
    id: row.id,
    oldName: row.old_name,
    workspaceName: row.workspace_name,
  }));
};

// why: logs one warning per converted Provider after the migration commits, never keys or headers
export const logProviderConversions = async (
  database: Database,
  converted: readonly ConvertedWorkspaceProvider[],
): Promise<void> => {
  if (converted.length === 0) return;

  const ids = sql.join(
    converted.map((provider) => sql`${provider.id}`),
    sql`, `,
  );
  const rows = await database.execute(sql`
    SELECT "id", "name" FROM "provider" WHERE "id" IN (${ids})
  `);
  const names = new Map(
    (rows.rows as AfterRow[]).map((row) => [row.id, row.name]),
  );

  for (const provider of converted) {
    const newName = names.get(provider.id);
    if (newName === undefined) {
      throw new Error(
        `Converted Provider ${provider.id} is missing after the migration`,
      );
    }
    logger.warn(
      {
        providerId: provider.id,
        oldName: provider.oldName,
        newName,
        workspace: provider.workspaceName,
      },
      `Converted Workspace Provider "${provider.oldName}" to Organization Provider "${newName}" in Workspace "${provider.workspaceName}"`,
    );
  }
};
