import { nanoid } from "nanoid";
import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import {
  sandbox as sandboxTable,
  sandboxTeardownFailure as sandboxTeardownFailureTable,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { getSandboxBackendPlugin } from "../plugins/registry.ts";
import { openSandboxRow } from "./open-row.ts";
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

type OpenedSandbox =
  | { row: SandboxRow; open: Awaited<ReturnType<typeof openSandboxRow>> }
  | { row: SandboxRow; error: unknown };

/**
 * Runs the destroy step. Call it after the Workspace rows are deleted.
 * If the delete fails instead, call `release` so the backends opened here are closed.
 */
export type WorkspaceSandboxTeardown = (() => Promise<void>) & {
  release: () => Promise<void>;
};

export const prepareWorkspaceSandboxTeardown = async (
  workspaceId: string,
): Promise<WorkspaceSandboxTeardown> => {
  const rows = await db
    .select()
    .from(sandboxTable)
    .where(eq(sandboxTable.workspaceId, workspaceId));
  const opened = await Promise.all(
    rows.map((row) =>
      openSandboxRow(row, "destroy").then(
        (open): OpenedSandbox => ({ row, open }),
        (error: unknown): OpenedSandbox => ({ row, error }),
      ),
    ),
  );

  return Object.assign(() => destroyOpened(workspaceId, opened), {
    release: () => closeOpened(workspaceId, opened),
  });
};

const closeOpened = async (
  workspaceId: string,
  opened: OpenedSandbox[],
): Promise<void> => {
  await Promise.all(
    opened.map((entry) =>
      "open" in entry
        ? runCloser(() => entry.open.backend.close?.(), {
            workspaceId,
            sandboxId: entry.row.id,
          })
        : undefined,
    ),
  );
};

const destroyOpened = async (
  workspaceId: string,
  opened: OpenedSandbox[],
): Promise<void> => {
  await Promise.all(
    opened.map(async (entry) => {
      const { row } = entry;
      try {
        if ("error" in entry) throw entry.error;
        await entry.open.backend.destroy(entry.open.ctx);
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
        if ("open" in entry) {
          const { backend } = entry.open;
          await runCloser(() => backend.close?.(), {
            workspaceId,
            sandboxId: row.id,
          });
        }
      }
    }),
  );
};
