import { nanoid } from "nanoid";
import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import {
  sandbox as sandboxTable,
  sandboxTeardownFailure as sandboxTeardownFailureTable,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { getSandboxBackendPlugin } from "../plugins/registry.ts";
import {
  createSandboxBackend,
  openSandboxRow,
  resolveSandboxContext,
} from "./open-row.ts";
import type { SandboxBackend, SandboxContext } from "./types.ts";
import { runCloser } from "../tools/closers.ts";
import { errorMessage } from "../utils/error-message.ts";

type SandboxRow = typeof sandboxTable.$inferSelect;

export const destroySandboxRow = async (row: SandboxRow): Promise<void> => {
  const { backend, ctx } = await openSandboxRow(row, "destroy");
  try {
    await backend.destroy(ctx);
  } finally {
    await runCloser(() => backend.close?.(), {
      workspaceId: row.workspaceId,
      sandboxId: row.id,
    });
  }
};

export const destroyWorkspaceSandboxes = async (
  workspaceId: string,
): Promise<void> => (await prepareWorkspaceSandboxTeardown(workspaceId))();

// why: callers prepare before a transaction that deletes the Workspace row and run after it commits; a backend created here would leak if that transaction threw
export const prepareWorkspaceSandboxTeardown = async (
  workspaceId: string,
): Promise<() => Promise<void>> => {
  const rows = await db
    .select()
    .from(sandboxTable)
    .where(eq(sandboxTable.workspaceId, workspaceId));
  const resolved = await Promise.all(
    rows.map((row) =>
      resolveSandboxContext(row, "destroy").then(
        (ctx) => ({ row, ctx }),
        (error: unknown) => ({ row, error }),
      ),
    ),
  );

  return () => destroyResolved(workspaceId, resolved);
};

const destroyResolved = async (
  workspaceId: string,
  resolved: (
    | { row: SandboxRow; ctx: SandboxContext }
    | { row: SandboxRow; error: unknown }
  )[],
): Promise<void> => {
  await Promise.all(
    resolved.map(async (entry) => {
      const { row } = entry;
      let backend: SandboxBackend | undefined;
      try {
        if ("error" in entry) throw entry.error;
        backend = createSandboxBackend(row, "destroy");
        await backend.destroy(entry.ctx);
      } catch (err) {
        const message = errorMessage(err);
        const plugin = getSandboxBackendPlugin(row.backend) ?? null;
        logger.warn(
          { workspaceId, sandboxId: row.id, backend: row.backend, plugin, err },
          "Sandbox destroy() failed during workspace cascade; recording ledger entry",
        );
        try {
          await db.insert(sandboxTeardownFailureTable).values({
            id: nanoid(),
            workspaceId,
            backend: row.backend,
            config: row.config,
            error: message,
          });
        } catch (ledgerErr) {
          logger.error(
            {
              workspaceId,
              sandboxId: row.id,
              backend: row.backend,
              plugin,
              err: ledgerErr,
            },
            "Failed to record sandbox teardown failure",
          );
        }
      } finally {
        if (backend) {
          const created = backend;
          await runCloser(() => created.close?.(), {
            workspaceId,
            sandboxId: row.id,
          });
        }
      }
    }),
  );
};
