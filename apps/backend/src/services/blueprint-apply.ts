import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { Tx } from "../index.ts";
import type { ScopeContext } from "../scope.ts";
import { invalidMemoryProviders } from "./memory-provider-validation.ts";
import { applyMemoryLimitOnEnable } from "./memory-session-limit.ts";
import { logger } from "../logger.ts";
import { attachmentNeeds } from "./attachment-needs.ts";
import {
  blueprint as blueprintTable,
  blueprintItem as blueprintItemTable,
  attachment as attachmentTable,
  workspace as workspaceTable,
} from "../db/schema.ts";

const TIER2_FIELDS = [
  "memoryExtractionProviderId",
  "memoryEmbeddingProviderId",
  "context",
] as const;

export interface ApplyBlueprintsResult {
  attached: number;
  skipped: number;
  total: number;
}

export const applyBlueprintsToWorkspace = async (
  exec: Tx,
  { orgId, workspaceId }: ScopeContext,
  blueprintIds: string[],
): Promise<ApplyBlueprintsResult> => {
  if (blueprintIds.length === 0) {
    return { attached: 0, skipped: 0, total: 0 };
  }

  const blueprints = await exec
    .select({
      id: blueprintTable.id,
      memoryExtractionProviderId: blueprintTable.memoryExtractionProviderId,
      memoryEmbeddingProviderId: blueprintTable.memoryEmbeddingProviderId,
      context: blueprintTable.context,
    })
    .from(blueprintTable)
    .where(
      and(
        eq(blueprintTable.organizationId, orgId),
        inArray(blueprintTable.id, blueprintIds),
      ),
    );
  const byId = new Map(blueprints.map((b) => [b.id, b]));
  const foundIds = blueprints.map(({ id }) => id);

  const itemRows =
    foundIds.length === 0
      ? []
      : await exec
          .select({
            resourceType: blueprintItemTable.resourceType,
            resourceId: blueprintItemTable.resourceId,
          })
          .from(blueprintItemTable)
          .where(inArray(blueprintItemTable.blueprintId, foundIds));

  const needs =
    itemRows.length === 0 ? [] : await attachmentNeeds(exec, orgId, itemRows);

  const seen = new Set<string>();
  const attachValues: {
    id: string;
    workspaceId: string;
    resourceType: (typeof itemRows)[number]["resourceType"];
    resourceId: string;
  }[] = [];
  for (const row of [...itemRows, ...needs]) {
    const key = `${row.resourceType}:${row.resourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    attachValues.push({
      id: nanoid(),
      workspaceId,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
    });
  }

  let attached = 0;
  if (attachValues.length > 0) {
    const inserted = await exec
      .insert(attachmentTable)
      .values(attachValues)
      .onConflictDoNothing()
      .returning();
    attached = inserted.length;
  }

  const merged: Partial<Record<(typeof TIER2_FIELDS)[number], string>> = {};
  for (const id of blueprintIds) {
    const bp = byId.get(id);
    if (!bp) continue;
    for (const field of TIER2_FIELDS) {
      const value = bp[field];
      if (value !== null) {
        merged[field] = value;
      }
    }
  }
  for (const issue of await invalidMemoryProviders(merged, { orgId }, exec)) {
    delete merged[issue.field];
    logger.warn(
      { orgId, workspaceId, blueprintIds, ...issue },
      "Skipped an incompatible Blueprint memory provider setting",
    );
  }
  if (Object.keys(merged).length > 0) {
    await applyMemoryLimitOnEnable(
      exec,
      workspaceId,
      merged.memoryExtractionProviderId,
    );
    await exec
      .update(workspaceTable)
      .set({ ...merged, updatedAt: new Date() })
      .where(eq(workspaceTable.id, workspaceId));
  }

  return {
    attached,
    skipped: attachValues.length - attached,
    total: attachValues.length,
  };
};
