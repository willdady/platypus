import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { ConflictError } from "../errors.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { listArchivedAgents, archiveAgent } = await import("./agent.ts");
const { detachResource } = await import("./attachment.ts");
const { agentSessionAgentState } =
  await import("./agent-session-write-guard.ts");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'), ('ws-2', 'org-1', 'u1', 'Other');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_key", "archived_at", "avatar_color")
      VALUES
        ('det', NULL, 'org-1', 'p1', 'Beta Detached', 'Helps', 'm', 'avatar-det', NULL, 0),
        ('det-a2a', NULL, 'org-1', 'p1', 'Alpha A2A', 'Helps', 'm', NULL, NULL, 0),
        ('det-arch', NULL, 'org-1', 'p1', 'Gamma Detached Archived', 'Helps', 'm', NULL, now(), 0),
        ('ws-arch', 'ws-1', NULL, 'p1', 'Delta Archived', 'Helps', 'm', NULL, now(), 0),
        ('ws-live', 'ws-1', NULL, 'p1', 'Live Workspace', 'Helps', 'm', NULL, NULL, 0),
        ('attached', NULL, 'org-1', 'p1', 'Attached', 'Helps', 'm', NULL, NULL, 0),
        ('det-trigger', NULL, 'org-1', 'p1', 'Trigger Only', 'Helps', 'm', NULL, NULL, 0),
        ('det-delegated', NULL, 'org-1', 'p1', 'Zeta Delegated', 'Helps', 'm', NULL, NULL, 0),
        ('det-none', NULL, 'org-1', 'p1', 'No Sessions', 'Helps', 'm', NULL, NULL, 0),
        ('foreign', NULL, 'org-2', 'p1', 'Foreign', 'Helps', 'm', NULL, NULL, 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('trig-1', 'ws-1', 'det-trigger', 'event', 'Digest', 'Run', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id") VALUES ('run-1', 'trig-1');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "attachment";
  `);
});

const insertSession = (
  id: string,
  agentId: string,
  over: {
    workspaceId?: string;
    status?: string;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    heartbeatSql?: string;
  } = {},
) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "trigger_run_id", "a2a_endpoint_id", "created_at", "updated_at", "run_heartbeat_at")
     VALUES ($1, $2, $3, $4, $5, $6, now(), now(), ${over.heartbeatSql ?? "now()"})`,
    [
      id,
      over.workspaceId ?? "ws-1",
      agentId,
      over.status ?? "succeeded",
      over.triggerRunId ?? null,
      over.a2aEndpointId ?? null,
    ],
  );

describe("detached Agents on the migrated schema", () => {
  it("lists a detached Agent with interactive or A2A Sessions, including an archived one, and only that", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'attached');
    `);
    await insertSession("s1", "det");
    await insertSession("s2", "det-a2a", { a2aEndpointId: "ep-1" });
    await insertSession("s3", "det-arch");
    await insertSession("s4", "attached");
    await insertSession("s5", "foreign");
    await insertSession("s6", "det-trigger", { triggerRunId: "run-1" });
    await insertSession("s-parent", "attached");
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "parent_agent_session_id", "created_at", "updated_at", "run_heartbeat_at")
       VALUES ('s-delegated', 'ws-1', 'det-delegated', 's-parent', now(), now(), now())`,
    );

    const rows = await listArchivedAgents(
      { kind: "workspace", ctx: { orgId: "org-1", workspaceId: "ws-1" } },
      "http://test",
    );

    expect(rows.map((row) => [row.id, row.reason])).toEqual([
      ["det-a2a", "detached"],
      ["det", "detached"],
      ["ws-arch", "archived"],
      ["det-arch", "detached"],
      ["det-delegated", "detached"],
    ]);
    expect(rows[1]).toEqual({
      id: "det",
      name: "Beta Detached",
      avatarUrl: "http://test/files/avatar-det",
      avatarColor: 0,
      reason: "detached",
    });
    expect(Object.keys(rows[1] ?? {}).sort()).toEqual([
      "avatarColor",
      "avatarUrl",
      "id",
      "name",
      "reason",
    ]);
  });

  it("reports detached and archived Agent state on the migrated schema", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'attached');
    `);

    const state = (agentId: string) =>
      agentSessionAgentState(
        holder.db as unknown as Parameters<typeof agentSessionAgentState>[0],
        { agentId },
        "ws-1",
      );

    expect(await state("det")).toBe("detached");
    expect(await state("det-arch")).toBe("detached");
    expect(await state("attached")).toBeNull();
    expect(await state("ws-arch")).toBe("archived");
  });

  it("refuses detaching while a delegated Session is replying here", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'det');
    `);
    await insertSession("parent", "attached");
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "created_at", "updated_at", "run_heartbeat_at")
       VALUES ('delegated', 'ws-1', 'det', 'running', 'parent', now(), now(), now())`,
    );

    await expect(
      detachResource({ kind: "workspace" }, "org-1", {
        resourceType: "agent",
        resourceId: "det",
        workspaceId: "ws-1",
      }),
    ).rejects.toThrow(
      new ConflictError(
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      ),
    );
  });

  it("refuses detaching while a Session is replying here, and ignores a stale heartbeat", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'det');
    `);
    await insertSession("s1", "det", { status: "running" });

    await expect(
      detachResource({ kind: "workspace" }, "org-1", {
        resourceType: "agent",
        resourceId: "det",
        workspaceId: "ws-1",
      }),
    ).rejects.toThrow(
      new ConflictError(
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      ),
    );
    expect(
      (await pg.query("SELECT id FROM attachment WHERE workspace_id = 'ws-1'"))
        .rows,
    ).toHaveLength(1);

    await pg.exec(`
      UPDATE "agent_session"
      SET "run_heartbeat_at" = now() - interval '10 minutes'
      WHERE "id" = 's1';
    `);
    await detachResource({ kind: "workspace" }, "org-1", {
      resourceType: "agent",
      resourceId: "det",
      workspaceId: "ws-1",
    });
    expect(
      (await pg.query("SELECT id FROM attachment WHERE workspace_id = 'ws-1'"))
        .rows,
    ).toEqual([]);
  });

  it("refuses detaching while a Task the Agent delegated is still running here after its own reply ended", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'det');
    `);
    await insertSession("parent", "det");
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "created_at", "updated_at", "run_heartbeat_at")
       VALUES ('task', 'ws-1', 'attached', 'running', 'parent', now(), now(), now())`,
    );

    await expect(
      detachResource({ kind: "workspace" }, "org-1", {
        resourceType: "agent",
        resourceId: "det",
        workspaceId: "ws-1",
      }),
    ).rejects.toThrow(
      new ConflictError(
        "This Agent has a task it delegated that is still running in this Workspace. Stop it or wait until it finishes, then detach it",
      ),
    );

    await pg.exec(
      `UPDATE "agent_session" SET "status" = 'succeeded' WHERE "id" = 'task'`,
    );
    await detachResource({ kind: "workspace" }, "org-1", {
      resourceType: "agent",
      resourceId: "det",
      workspaceId: "ws-1",
    });
    expect(
      (await pg.query("SELECT id FROM attachment WHERE workspace_id = 'ws-1'"))
        .rows,
    ).toEqual([]);
  });

  it("ignores a Task the Agent delegated in another Workspace when detaching here", async () => {
    await pg.exec(`
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att', 'ws-1', 'agent', 'det');
    `);
    await insertSession("parent-other", "det", { workspaceId: "ws-2" });
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "created_at", "updated_at", "run_heartbeat_at")
       VALUES ('task-other', 'ws-2', 'attached', 'running', 'parent-other', now(), now(), now())`,
    );

    await detachResource({ kind: "workspace" }, "org-1", {
      resourceType: "agent",
      resourceId: "det",
      workspaceId: "ws-1",
    });
    expect(
      (await pg.query("SELECT id FROM attachment WHERE workspace_id = 'ws-1'"))
        .rows,
    ).toEqual([]);
  });

  it("refuses archiving the parent Agent while its Task runs, and allows it when only a waiting Inbox entry remains", async () => {
    await insertSession("parent", "ws-live");
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "created_at", "updated_at", "run_heartbeat_at")
       VALUES ('task', 'ws-1', 'det', 'running', 'parent', now(), now(), now())`,
    );
    const archive = () =>
      archiveAgent(
        { kind: "workspace", ctx: { orgId: "org-1", workspaceId: "ws-1" } },
        "ws-live",
      );

    await expect(archive()).rejects.toThrow(
      new ConflictError(
        "This Agent has a task it delegated that is still running. Stop it or wait until it finishes, then archive it",
      ),
    );
    await pg.exec(`
      UPDATE "agent_session" SET "status" = 'succeeded' WHERE "id" = 'task';
      INSERT INTO "agent_session_inbox"
        ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
      VALUES ('parent', 'waiting-1', 1, 'user', 'queue', '[]'::jsonb, 'waiting');
    `);
    await archive();
    expect(
      (
        await pg.query<{ archived_at: Date | null }>(
          `SELECT "archived_at" FROM "agent" WHERE "id" = 'ws-live'`,
        )
      ).rows[0]?.archived_at,
    ).not.toBeNull();
    await pg.exec(
      `UPDATE "agent" SET "archived_at" = NULL WHERE "id" = 'ws-live'`,
    );
  });
});
