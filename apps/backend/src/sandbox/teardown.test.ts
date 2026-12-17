import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import {
  dbError,
  loadedPluginsFixture,
  mockDb,
  resetMockDb,
  seedDb,
} from "../test-utils.ts";

import {
  destroySandboxRow,
  destroyWorkspaceSandboxes,
  prepareWorkspaceSandboxTeardown,
} from "./teardown.ts";
import { registerSandboxBackend } from "./index.ts";
import type { SandboxBackend } from "./types.ts";
import { setLoadedPlugins } from "../plugins/registry.ts";
import { logger } from "../logger.ts";
import type { sandbox as sandboxTable } from "../db/schema.ts";
import { sandboxTeardownFailure as sandboxTeardownFailureTable } from "../db/schema.ts";

type SandboxRow = typeof sandboxTable.$inferSelect;

const workspaceId = "ws-1";
const orgId = "org-1";
const userId = "owner-1";

// why: the registry keeps every registration, so each case names its own backend
let seq = 0;
let backendId: string;

const destroy = vi.fn<SandboxBackend["destroy"]>(() => Promise.resolve());
const close = vi.fn<() => Promise<void>>(() => Promise.resolve());
const create = vi.fn();

const stubBackend = (): SandboxBackend => ({
  shellExec: () =>
    Promise.resolve({
      stdout: "",
      stderr: "",
      exitCode: 0,
      truncated: false,
      durationMs: 0,
    }),
  fsRead: () =>
    Promise.resolve({ content: "", lineCount: 0, truncated: false }),
  fsWrite: () => Promise.resolve({ bytesWritten: 0 }),
  fsEdit: () => Promise.resolve({ replacements: 1 }),
  fsList: () => Promise.resolve({ entries: [], truncated: false }),
  destroy,
  close,
});

const registerBackend = ({
  backend = backendId,
  configSchema = z.object({ image: z.string() }),
  credentialsSchema = z.object({ token: z.string() }),
}: {
  backend?: string;
  configSchema?: z.ZodType<unknown>;
  credentialsSchema?: z.ZodType<unknown>;
} = {}) => {
  registerSandboxBackend({
    backend,
    name: `Test ${backend}`,
    configSchema,
    credentialsSchema,
    create: create.mockImplementation(() => stubBackend()),
  });
};

const makeRow = (over: Partial<SandboxRow> = {}): SandboxRow => ({
  id: "sb-1",
  workspaceId,
  name: "Sandbox",
  backend: backendId,
  config: { image: "node:24" },
  credentials: { token: "secret" },
  adminEnv: {},
  userEnv: {},
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetMockDb();
  backendId = `test-teardown-${(seq += 1)}`;
  setLoadedPlugins(loadedPluginsFixture());
  destroy.mockResolvedValue(undefined);
  close.mockResolvedValue(undefined);
  mockDb.limit.mockResolvedValue([{ orgId, userId }]);
});

describe("destroySandboxRow", () => {
  it("throws when the row's backend is not registered", async () => {
    await expect(
      destroySandboxRow(makeRow({ backend: "ghost" })),
    ).rejects.toThrow(
      "Sandbox backend 'ghost' is not registered; cannot destroy",
    );
  });

  it("throws when the stored config fails adapter validation", async () => {
    registerBackend({ configSchema: z.object({ image: z.string() }) });

    await expect(
      destroySandboxRow(makeRow({ config: { image: 42 } })),
    ).rejects.toThrow(/Sandbox config failed adapter validation/);
    expect(create).not.toHaveBeenCalled();
  });

  it("throws when the stored credentials fail adapter validation", async () => {
    registerBackend({ credentialsSchema: z.object({ token: z.string() }) });

    await expect(
      destroySandboxRow(makeRow({ credentials: {} })),
    ).rejects.toThrow(/Sandbox credentials failed adapter validation/);
    expect(create).not.toHaveBeenCalled();
  });

  it("builds the adapter from the parsed config and destroys it with the Workspace's context", async () => {
    registerBackend();
    seedDb({
      workspace: [
        { id: "ws-other", organizationId: "org-other", ownerId: "user-other" },
        { id: workspaceId, organizationId: orgId, ownerId: userId },
      ],
    });

    await destroySandboxRow(makeRow());

    expect(create).toHaveBeenCalledWith(
      { image: "node:24" },
      { token: "secret" },
    );
    expect(destroy).toHaveBeenCalledWith({ orgId, workspaceId, userId });
  });

  it("throws without destroying when the Workspace row is gone", async () => {
    registerBackend();
    seedDb({ workspace: [] });

    await expect(destroySandboxRow(makeRow())).rejects.toThrow(
      "Workspace 'ws-1' not found; cannot destroy its sandbox",
    );
    expect(destroy).not.toHaveBeenCalled();
  });

  it("closes the backend it created when the Workspace row is gone", async () => {
    registerBackend();
    seedDb({ workspace: [] });

    await expect(destroySandboxRow(makeRow())).rejects.toThrow(
      "Workspace 'ws-1' not found; cannot destroy its sandbox",
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps the missing-Workspace error when closing the backend fails", async () => {
    registerBackend();
    seedDb({ workspace: [] });
    close.mockRejectedValueOnce(new Error("close failed"));

    await expect(destroySandboxRow(makeRow())).rejects.toThrow(
      "Workspace 'ws-1' not found; cannot destroy its sandbox",
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("propagates the adapter's destroy() rejection", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("API returned 500"));

    await expect(destroySandboxRow(makeRow())).rejects.toThrow(
      "API returned 500",
    );
  });

  it("closes the backend after destroy() succeeds", async () => {
    registerBackend();

    await destroySandboxRow(makeRow());

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(
      destroy.mock.invocationCallOrder[0],
    );
  });

  it("closes the backend after destroy() fails", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("API returned 500"));

    await expect(destroySandboxRow(makeRow())).rejects.toThrow(
      "API returned 500",
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("resolves when destroy() succeeds but closing the backend fails", async () => {
    registerBackend();
    close.mockRejectedValueOnce(new Error("close failed"));

    await expect(destroySandboxRow(makeRow())).resolves.toBeUndefined();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("destroyWorkspaceSandboxes", () => {
  it("does nothing when the workspace has no sandboxes", async () => {
    mockDb.where.mockResolvedValueOnce([]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(destroy).not.toHaveBeenCalled();
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it("destroys every row and records nothing when all succeed", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(destroy).toHaveBeenCalledTimes(2);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it("closes every backend it opened after destroy()", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(close).toHaveBeenCalledTimes(2);
  });

  it("closes the backend when destroy() fails, and still records the ledger entry", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("droplet already gone"));
    close.mockRejectedValueOnce(new Error("close failed"));
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    await expect(
      destroyWorkspaceSandboxes(workspaceId),
    ).resolves.toBeUndefined();

    expect(close).toHaveBeenCalledTimes(1);
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({ error: "droplet already gone" }),
    );
  });

  it("records a ledger entry when destroy() fails", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("droplet already gone"));
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(mockDb.insert).toHaveBeenCalledWith(sandboxTeardownFailureTable);
    expect(mockDb.values).toHaveBeenCalledWith({
      id: expect.any(String) as unknown,
      workspaceId,
      backend: backendId,
      config: { image: "node:24" },
      error: "droplet already gone",
    });
  });

  it("stringifies a non-Error rejection into the ledger", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce("socket hang up");
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({ error: "socket hang up" }),
    );
  });

  it("names the owning plugin in the warning", async () => {
    registerBackend();
    setLoadedPlugins(
      loadedPluginsFixture([], {
        sandboxBackends: new Map([[backendId, "docker"]]),
      }),
    );
    destroy.mockRejectedValueOnce(new Error("boom"));
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        sandboxId: "sb-1",
        backend: backendId,
        plugin: "docker",
      }),
      expect.stringContaining("Sandbox destroy() failed"),
    );
  });

  it("logs a null plugin when the backend belongs to no loaded plugin", async () => {
    mockDb.where.mockResolvedValueOnce([makeRow({ backend: "orphaned" })]);

    await destroyWorkspaceSandboxes(workspaceId);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ backend: "orphaned", plugin: null }),
      expect.any(String),
    );
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({
        backend: "orphaned",
        error: expect.stringContaining("is not registered") as unknown,
      }),
    );
  });

  it("tears down the sibling row when one fails, and does not throw", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("first one failed"));
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    await expect(
      destroyWorkspaceSandboxes(workspaceId),
    ).resolves.toBeUndefined();

    expect(destroy).toHaveBeenCalledTimes(2);
    expect(mockDb.insert).toHaveBeenCalledTimes(1);
  });

  it("logs an error when the ledger insert fails, and still resolves", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("boom"));
    mockDb.where.mockResolvedValueOnce([makeRow()]);
    mockDb.values.mockRejectedValueOnce(
      dbError("42P01", "ledger table is gone"),
    );

    await expect(
      destroyWorkspaceSandboxes(workspaceId),
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        sandboxId: "sb-1",
        backend: backendId,
        err: expect.any(Error) as unknown,
      }),
      "Failed to record sandbox teardown failure",
    );
  });
});

describe("prepareWorkspaceSandboxTeardown", () => {
  it("creates no backend when the teardown is prepared but never run", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    await prepareWorkspaceSandboxTeardown(workspaceId);

    expect(create).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("creates each backend when the teardown runs, then destroys and closes it", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    const teardown = await prepareWorkspaceSandboxTeardown(workspaceId);
    expect(create).not.toHaveBeenCalled();
    await teardown();

    expect(create).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledWith({ orgId, workspaceId, userId });
    expect(close).toHaveBeenCalledTimes(2);
    for (const i of [0, 1]) {
      expect(create.mock.invocationCallOrder[i]).toBeLessThan(
        destroy.mock.invocationCallOrder[i],
      );
      expect(destroy.mock.invocationCallOrder[i]).toBeLessThan(
        close.mock.invocationCallOrder[i],
      );
    }
  });

  it("closes the backend it created after destroy() fails", async () => {
    registerBackend();
    destroy.mockRejectedValueOnce(new Error("droplet already gone"));
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    const teardown = await prepareWorkspaceSandboxTeardown(workspaceId);
    await expect(teardown()).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(
      destroy.mock.invocationCallOrder[0],
    );
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({ error: "droplet already gone" }),
    );
  });

  it("destroys with the context read at preparation, after the Workspace row is gone", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([makeRow()]);

    const teardown = await prepareWorkspaceSandboxTeardown(workspaceId);
    mockDb.limit.mockResolvedValue([]);
    await teardown();

    expect(destroy).toHaveBeenCalledWith({ orgId, workspaceId, userId });
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it("records a ledger entry and creates no backend when the Workspace owner is missing, and still destroys the others", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);
    mockDb.limit.mockResolvedValueOnce([]);

    await expect(
      destroyWorkspaceSandboxes(workspaceId),
    ).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockDb.insert).toHaveBeenCalledTimes(1);
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        error: "Workspace 'ws-1' not found; cannot destroy its sandbox",
      }),
    );
  });

  it("records a ledger entry when the backend can't be created, and still destroys the others", async () => {
    registerBackend();
    mockDb.where.mockResolvedValueOnce([
      makeRow({ id: "sb-1" }),
      makeRow({ id: "sb-2" }),
    ]);

    const teardown = await prepareWorkspaceSandboxTeardown(workspaceId);
    create.mockImplementationOnce(() => {
      throw new Error("cannot reach the host");
    });
    await expect(teardown()).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockDb.insert).toHaveBeenCalledTimes(1);
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({ error: "cannot reach the host" }),
    );
  });
});
