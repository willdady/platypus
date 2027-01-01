import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import {
  A2A_AGENT_SESSION_READ_ONLY_MESSAGE,
  AGENT_SESSION_AGENT_ARCHIVED_MESSAGE,
  AGENT_SESSION_AGENT_DETACHED_MESSAGE,
  DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE,
} from "../services/agent-session-write-guard.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { default: app } = await import("../server.ts");
const { mockSession } = await import("../test-utils.ts");

const BASE = "/organizations/org-1/workspaces/ws-1/sessions";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Owner', 'owner@example.com', true, now(), now()),
             ('user-2', 'Admin', 'admin@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin'),
             ('m2', 'org-1', 'user-2', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'Primary', 'OpenAI', 'k1', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-p-1-ws-1', 'ws-1', 'provider', 'p-1');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('active-agent', 'ws-1', NULL, 'p-1', 'Active', 'Helps', 'model-x', 0),
             ('archived-agent', 'ws-1', NULL, 'p-1', 'Archived', 'Helps', 'model-x', 1),
             ('detached-agent', NULL, 'org-1', 'p-1', 'Detached', 'Helps', 'model-x', 2);
    UPDATE "agent" SET "archived_at" = '2026-01-01T00:00:00Z' WHERE "id" = 'archived-agent';
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'active-agent', 'cron', 'Digest', 'Go', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('run-1', 't1', 'success');
  `);
}, 60_000);

afterAll(() => pg.close());

const session = (
  id: string,
  over: {
    agentId?: string;
    status?: string;
    title?: string | null;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    a2aClientName?: string | null;
    parentAgentSessionId?: string | null;
  } = {},
) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "title", "trigger_run_id",
        "a2a_endpoint_id", "a2a_client_name", "parent_agent_session_id",
        "last_turn_at", "created_at", "updated_at", "run_heartbeat_at")
     VALUES ($1, 'ws-1', $2, $3, $4, $5, $6, $7, $8,
             '2026-03-10T00:00:00Z', '2026-03-01T00:00:00Z', '2026-03-02T00:00:00Z', now())`,
    [
      id,
      over.agentId ?? "active-agent",
      over.status ?? "succeeded",
      over.title ?? null,
      over.triggerRunId ?? null,
      over.a2aEndpointId ?? null,
      over.a2aClientName ?? null,
      over.parentAgentSessionId ?? null,
    ],
  );

const addMessage = (sessionId: string, text = "First line") =>
  pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES ($1, $2, NULL, 'user', $3::jsonb, '2026-03-01T00:00:00Z')`,
    [sessionId, `${sessionId}-u1`, JSON.stringify([{ type: "text", text }])],
  );

const patch = (id: string, body: unknown) =>
  app.request(`${BASE}/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

beforeEach(async () => {
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`DELETE FROM "agent_session"`);
  await session("ui");
  await addMessage("ui", "First line\nSecond line");
  await session("running", { status: "running" });
  await session("trigger-run", { triggerRunId: "run-1" });
  await session("a2a", { a2aEndpointId: "ep-1", a2aClientName: "Hermes" });
  await session("delegated", { parentAgentSessionId: "ui" });
  await session("archived", { agentId: "archived-agent" });
  await session("detached", { agentId: "detached-agent" });
});

describe("PATCH /sessions/:agentSessionId", () => {
  it("renames a Session and shows the title in the list and detail labels", async () => {
    const res = await patch("ui", { title: "  Budget review  " });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "Session updated" });

    const list = (await (await app.request(BASE)).json()) as {
      results: { id: string; labelText?: string; label?: string }[];
    };
    const row = list.results.find((entry) => entry.id === "ui");
    expect(row?.labelText).toBe("Budget review");
    expect(row).not.toHaveProperty("title");

    const detail = (await (await app.request(`${BASE}/ui`)).json()) as Record<
      string,
      unknown
    >;
    expect(detail.labelText).toBe("Budget review");
    expect(detail).not.toHaveProperty("title");
  });

  it("refuses a blank or 121-character name without changing the stored title", async () => {
    const blank = await patch("ui", { title: "   " });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({
      error: [expect.objectContaining({ path: ["title"] })],
    });

    const tooLong = await patch("ui", { title: "x".repeat(121) });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({
      error: [expect.objectContaining({ path: ["title"] })],
    });

    const [row] = (
      await pg.query<{ title: string | null }>(
        `SELECT "title" FROM "agent_session" WHERE "id" = 'ui'`,
      )
    ).rows;
    expect(row.title).toBeNull();

    const longest = await patch("ui", { title: "x".repeat(120) });
    expect(longest.status).toBe(200);
    expect(await longest.json()).toEqual({ message: "Session updated" });
  });

  it("refuses an Org Admin who is not the Workspace Owner", async () => {
    mockSession({ id: "user-2", role: "user" });

    const res = await patch("ui", { title: "Renamed" });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Only the workspace owner can perform this action",
    });
  });

  it.each([
    ["a Trigger run", "trigger-run", "A Trigger run's Session is read-only"],
    [
      "a delegated task",
      "delegated",
      DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE,
    ],
    ["an A2A Session", "a2a", A2A_AGENT_SESSION_READ_ONLY_MESSAGE],
    [
      "an archived Agent's Session",
      "archived",
      AGENT_SESSION_AGENT_ARCHIVED_MESSAGE,
    ],
    [
      "a detached Agent's Session",
      "detached",
      AGENT_SESSION_AGENT_DETACHED_MESSAGE,
    ],
  ])("refuses %s", async (_, id, error) => {
    const res = await patch(id, { title: "Renamed" });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error });
  });

  it("leaves lastTurnAt and updatedAt unchanged", async () => {
    const before = (
      await pg.query<{ last_turn_at: Date; updated_at: Date }>(
        `SELECT "last_turn_at", "updated_at" FROM "agent_session" WHERE "id" = 'ui'`,
      )
    ).rows[0];

    expect((await patch("ui", { title: "Renamed" })).status).toBe(200);

    const after = (
      await pg.query<{ last_turn_at: Date; updated_at: Date; title: string }>(
        `SELECT "last_turn_at", "updated_at", "title" FROM "agent_session" WHERE "id" = 'ui'`,
      )
    ).rows[0];
    expect(after.last_turn_at).toEqual(before.last_turn_at);
    expect(after.updated_at).toEqual(before.updated_at);
    expect(after.title).toBe("Renamed");
  });

  it("renames a Session while its Agent is replying", async () => {
    const res = await patch("running", { title: "Still replying" });

    expect(res.status).toBe(200);
    const detail = (await (
      await app.request(`${BASE}/running`)
    ).json()) as Record<string, unknown>;
    expect(detail.labelText).toBe("Still replying");
  });
});
