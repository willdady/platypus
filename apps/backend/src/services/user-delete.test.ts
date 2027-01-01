import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";

const { holder, mockPrepare, mockCleanUp, mockCancelRun } = vi.hoisted(() => {
  const holder: { db?: ReturnType<typeof drizzle> } = {};
  const mockCleanUp = vi.fn();
  return {
    holder,
    mockCleanUp,
    mockCancelRun: vi.fn(),
    mockPrepare: vi.fn((_scope: { orgId: string; workspaceId: string }) =>
      Promise.resolve(mockCleanUp),
    ),
  };
});
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: mockCancelRun }));
vi.mock("./workspace-delete.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./workspace-delete.ts")>()),
  prepareWorkspaceCleanup: mockPrepare,
}));

const { deleteOwnedWorkspaces } = await import("./user-delete.ts");

let pg: PGlite;
beforeEach(async () => {
  vi.clearAllMocks();
  mockCancelRun.mockReset();
  mockCancelRun.mockResolvedValue(undefined);
  mockCleanUp.mockReset();
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now()),
             ('u2', 'John', 'john@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'), ('ws-2', 'org-2', 'u1', 'Sales'),
             ('ws-3', 'org-1', 'u2', 'Kept');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('shared-p', 'org-1', 'Shared P', 'openai', 'k', 'm', '[]'),
             ('ws-1-p', 'org-1', 'WS 1 P', 'openai', 'k', 'm', '[]'),
             ('ws-2-p', 'org-2', 'WS 2 P', 'openai', 'k', 'm', '[]'),
             ('ws-3-p', 'org-1', 'WS 3 P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'ws-1-p' || '-' || 'ws-1', 'ws-1', 'provider', 'ws-1-p'),
             ('att-' || 'ws-2-p' || '-' || 'ws-2', 'ws-2', 'provider', 'ws-2-p'),
             ('att-' || 'ws-3-p' || '-' || 'ws-3', 'ws-3', 'provider', 'ws-3-p');
    INSERT INTO "agent" ("id", "organization_id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('ws-1-a', NULL, 'ws-1', 'ws-1-p', 'Own', 'Helps', 'm', 0),
             ('ws-1-shared', NULL, 'ws-1', 'shared-p', 'Shared', 'Helps', 'm', 0),
             ('ws-2-a', NULL, 'ws-2', 'ws-2-p', 'Own', 'Helps', 'm', 0),
             ('ws-3-a', NULL, 'ws-3', 'ws-3-p', 'Own', 'Helps', 'm', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'ws-1-a', 'cron', 'Nightly', 'Go', '{}');
  `);
}, 60_000);
afterEach(() => pg.close());

const ids = async (table: string) =>
  (
    await pg.query<{ id: string }>(`SELECT "id" FROM "${table}" ORDER BY 1`)
  ).rows.map((r) => r.id);

describe("deleteOwnedWorkspaces", () => {
  it("deletes every Workspace the User owns, leaves its Providers in the Organization, then runs each Workspace's cleanup", async () => {
    await deleteOwnedWorkspaces("u1");
    await pg.exec(`DELETE FROM "user" WHERE "id" = 'u1'`);

    expect(await ids("workspace")).toEqual(["ws-3"]);
    expect(await ids("provider")).toEqual([
      "shared-p",
      "ws-1-p",
      "ws-2-p",
      "ws-3-p",
    ]);
    expect(await ids("agent")).toEqual(["ws-3-a"]);
    expect(await ids("trigger")).toEqual([]);
    expect(mockPrepare.mock.calls.map(([scope]) => scope)).toEqual(
      expect.arrayContaining([
        { orgId: "org-1", workspaceId: "ws-1" },
        { orgId: "org-2", workspaceId: "ws-2" },
      ]),
    );
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(mockCleanUp).toHaveBeenCalledTimes(2);
  });

  it("revokes every pending invitation issued by the deleted user", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at") VALUES
        ('inv-u1-pending', 'one@example.com', 'org-1', 'u1', 'pending', 'tok-1', now() + interval '7 days'),
        ('inv-u1-accepted', 'two@example.com', 'org-1', 'u1', 'accepted', 'tok-2', now() + interval '7 days'),
        ('inv-u2-pending', 'three@example.com', 'org-2', 'u2', 'pending', 'tok-3', now() + interval '7 days');
    `);

    await deleteOwnedWorkspaces("u1");

    expect(await ids("invitation")).toEqual([
      "inv-u1-accepted",
      "inv-u2-pending",
    ]);
  });

  it("revokes pending invitations even when the user owns no Workspaces", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at") VALUES
        ('inv-u2-pending', 'one@example.com', 'org-1', 'u2', 'pending', 'tok-1', now() + interval '7 days');
    `);

    await deleteOwnedWorkspaces("u2");

    expect(await ids("invitation")).toEqual([]);
  });

  it("cancels every deleted Workspace's live Session and Trigger runs and waits before cleaning up", async () => {
    await pg.exec(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
        VALUES ('chat-live', 'ws-1', 'ws-1-a', 'running', now());
      INSERT INTO "trigger_run" ("id", "trigger_id", "status")
        VALUES ('run-live', 't1', 'running');
    `);
    const stopped = new Set<string>();
    mockCancelRun.mockImplementation((runId: string) => {
      expect(["chat-live", "run-live"]).toContain(runId);
      setTimeout(() => {
        stopped.add(runId);
        void pg.exec(
          runId === "chat-live"
            ? `UPDATE "agent_session" SET "status" = 'cancelled' WHERE "id" = 'chat-live'`
            : `UPDATE "trigger_run" SET "status" = 'cancelled' WHERE "id" = 'run-live'`,
        );
      }, 30);
      return Promise.resolve();
    });
    let cleanupSawStopped = false;
    mockCleanUp.mockImplementation(() => {
      cleanupSawStopped = stopped.size === 2;
      return Promise.resolve();
    });

    await deleteOwnedWorkspaces("u1");

    expect(mockCancelRun).toHaveBeenCalledWith("chat-live", {
      workspaceId: "ws-1",
    });
    expect(mockCancelRun).toHaveBeenCalledWith("run-live", {
      workspaceId: "ws-1",
    });
    expect(stopped).toEqual(new Set(["chat-live", "run-live"]));
    expect(cleanupSawStopped).toBe(true);
    expect(await ids("workspace")).toEqual(["ws-3"]);
    expect(mockCleanUp).toHaveBeenCalledTimes(2);
  });
});
