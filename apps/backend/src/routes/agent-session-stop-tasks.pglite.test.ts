import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockLogger } from "../test-setup.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../runs/run-cancel.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runs/run-cancel.ts")>();
  return { ...actual, cancelRun: vi.fn(actual.cancelRun) };
});

const { default: app } = await import("../server.ts");
const { mockSession } = await import("../test-utils.ts");
const { cancelRun } = await import("../runs/run-cancel.ts");
const cancelMock = vi.mocked(cancelRun);

const BASE = "/organizations/org-1/workspaces/ws-1/sessions";
let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now()),
             ('user-2', 'Nina', 'nina@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'member'),
             ('m2', 'org-1', 'user-2', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'Primary', 'OpenAI', 'k1', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('parent-agent', 'ws-1', NULL, 'p-1', 'Parent Agent', 'Helps', 'model-x', 0),
             ('child-agent', 'ws-1', NULL, 'p-1', 'Child Agent', 'Helps', 'model-x', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'parent-agent', 'cron', 'Digest', 'Go', '{}');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  cancelMock.mockReset();
  cancelMock.mockResolvedValue(undefined);
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "trigger_run";
    UPDATE "agent" SET "archived_at" = NULL WHERE "id" = 'child-agent';
  `);
  await pg.exec(
    `INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('run-1', 't1', 'success')`,
  );
});

const session = (
  id: string,
  over: {
    status?: string;
    runHeartbeatAt?: string;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    parentAgentSessionId?: string | null;
  } = {},
) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
        "trigger_run_id", "a2a_endpoint_id", "run_heartbeat_at")
     VALUES ($1, 'ws-1', '${over.parentAgentSessionId ? "child-agent" : "parent-agent"}',
             $2, $3, $4, $5, ${over.runHeartbeatAt ?? "now()"})`,
    [
      id,
      over.status ?? "succeeded",
      over.parentAgentSessionId ?? null,
      over.triggerRunId ?? null,
      over.a2aEndpointId ?? null,
    ],
  );

const stopTasks = (id: string) =>
  app.request(`${BASE}/${id}/tasks/cancel`, { method: "POST" });

describe("POST /sessions/:agentSessionId/tasks/cancel", () => {
  it("stops every live task of an own Session and leaves the reply alone", async () => {
    await session("ui", { status: "running" });
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-2", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-3", {
      status: "running",
      parentAgentSessionId: "ui",
    });

    const res = await stopTasks("ui");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: 3, failed: 0 });
    expect(cancelMock.mock.calls.map(([id]) => id).sort()).toEqual([
      "task-1",
      "task-2",
      "task-3",
    ]);
    const reply = (
      await pg.query<{ status: string }>(
        `SELECT "status" FROM "agent_session" WHERE "id" = 'ui'`,
      )
    ).rows[0];
    expect(reply.status).toBe("running");
  });

  it("stops every running task when a Session has more than 100", async () => {
    await session("ui");
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "run_heartbeat_at")
       SELECT 'task-' || n, 'ws-1', 'child-agent', 'running', 'ui', now()
       FROM generate_series(1, 105) AS n`,
    );

    const res = await stopTasks("ui");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: 105, failed: 0 });
    expect(cancelMock).toHaveBeenCalledTimes(105);
    expect(new Set(cancelMock.mock.calls.map(([id]) => id)).size).toBe(105);
  });

  it("leaves tasks of another Session untouched", async () => {
    await session("ui");
    await session("other");
    await session("task-ui", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-other", {
      status: "running",
      parentAgentSessionId: "other",
    });

    const res = await stopTasks("ui");

    expect(await res.json()).toEqual({ stopped: 1, failed: 0 });
    expect(cancelMock.mock.calls).toEqual([
      ["task-ui", { workspaceId: "ws-1" }],
    ]);
  });

  it("succeeds with none when nothing is running or the heartbeat is stale", async () => {
    await session("ui");
    await session("task-done", { parentAgentSessionId: "ui" });
    await session("task-stale", {
      status: "running",
      runHeartbeatAt: "now() - interval '10 minutes'",
      parentAgentSessionId: "ui",
    });

    const res = await stopTasks("ui");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: 0, failed: 0 });
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it("does not stop a task that starts after the request", async () => {
    await session("ui");
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    cancelMock.mockImplementationOnce(async () => {
      await session("task-late", {
        status: "running",
        parentAgentSessionId: "ui",
      });
    });

    const res = await stopTasks("ui");

    expect(await res.json()).toEqual({ stopped: 1, failed: 0 });
    expect(cancelMock.mock.calls).toEqual([
      ["task-1", { workspaceId: "ws-1" }],
    ]);
    const late = (
      await pg.query<{ status: string }>(
        `SELECT "status" FROM "agent_session" WHERE "id" = 'task-late'`,
      )
    ).rows[0];
    expect(late.status).toBe("running");
  });

  it("keeps stopping the other tasks when one fails, and logs it", async () => {
    await session("ui");
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-2", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-3", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    cancelMock.mockImplementation((id) => {
      if (id === "task-2")
        return Promise.reject(new TypeError("notify failed"));
      return Promise.resolve();
    });

    const res = await stopTasks("ui");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: 2, failed: 1 });
    expect(cancelMock).toHaveBeenCalledTimes(3);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentSessionId: "ui",
        taskAgentSessionId: "task-2",
        errorName: "TypeError",
      }),
      "Failed to stop a delegated task",
    );
  });

  it("answers with an error only when every task failed to stop", async () => {
    await session("ui");
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    await session("task-2", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    cancelMock.mockRejectedValue(new Error("notify failed"));

    const res = await stopTasks("ui");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not stop the tasks" });
    expect(cancelMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a Trigger run", { triggerRunId: "run-1" }],
    ["an A2A Session", { a2aEndpointId: "ep-1" }],
    ["a delegated Session", { parentAgentSessionId: "ui" }],
  ])("refuses %s with a conflict", async (_label, overrides) => {
    await session("ui");
    await session("not-own", overrides);
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "not-own",
    });

    const res = await stopTasks("not-own");

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Only your own Session can stop its tasks on their own",
    });
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it("refuses an Org Admin who is not the Workspace Owner", async () => {
    await session("ui");
    await session("task-1", {
      status: "running",
      parentAgentSessionId: "ui",
    });
    mockSession({ id: "user-2", role: "user" });

    const res = await stopTasks("ui");

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Only the workspace owner can perform this action",
    });
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it("returns 404 for an absent Session", async () => {
    const res = await stopTasks("missing");

    expect(res.status).toBe(404);
    expect(cancelMock).not.toHaveBeenCalled();
  });
});
