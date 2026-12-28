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
import { DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE } from "../services/agent-session-write-guard.ts";
import { getStorage } from "../storage/index.ts";
import { mockLogger } from "../test-setup.ts";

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
const { runRegistry } = await import("../runs/run-registry.ts");
const { recoverStuckAgentSessions } =
  await import("../services/agent-session-run-lifecycle.ts");
const { hasLiveWorkspaceRuns, stopLiveWorkspaceRuns } =
  await import("../runs/workspace-runs.ts");

const BASE = "/organizations/org-1/workspaces/ws-1/sessions";
const ARTIFACTS = "/organizations/org-1/workspaces/ws-1/artifacts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now()),
             ('user-2', 'Nina', 'nina@example.com', true, now(), now()),
             ('user-3', 'Ada', 'ada@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin'),
             ('m2', 'org-1', 'user-2', 'member'),
             ('m3', 'org-1', 'user-3', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support'),
             ('ws-2', 'org-1', 'user-1', 'Other');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'ws-1', NULL, 'Primary', 'OpenAI', 'k1', '[]', 'model-x'),
             ('p-2', 'ws-2', NULL, 'Other', 'OpenAI', 'k2', '[]', 'model-x');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('parent-agent', 'ws-1', NULL, 'p-1', 'Parent Agent', 'Helps', 'model-x'),
             ('trigger-parent-agent', 'ws-1', NULL, 'p-1', 'Trigger Parent Agent', 'Helps', 'model-x'),
             ('a2a-parent-agent', 'ws-1', NULL, 'p-1', 'A2A Parent Agent', 'Helps', 'model-x'),
             ('child-agent', 'ws-1', NULL, 'p-1', 'Delegated Agent', 'Helps', 'model-x'),
             ('child-agent-2', 'ws-1', NULL, 'p-1', 'Second Delegated Agent', 'Helps', 'model-x'),
             ('ws-2-agent', 'ws-2', NULL, 'p-2', 'Other Workspace Agent', 'Helps', 'model-x');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'trigger-parent-agent', 'cron', 'Digest', 'Go', '{}');
  `);
}, 60_000);

afterAll(() => pg.close());

const session = (
  id: string,
  over: {
    workspaceId?: string;
    agentId?: string;
    status?: string;
    lastTurnAt?: string;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    a2aClientName?: string | null;
    parentAgentSessionId?: string | null;
    activeLeafId?: string | null;
    runHeartbeatAt?: string;
  } = {},
) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "updated_at",
        "trigger_run_id", "a2a_endpoint_id", "a2a_client_name", "parent_agent_session_id",
        "active_leaf_id", "run_heartbeat_at")
     VALUES ($1, $2, $3, $4, $5, '2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z',
             $6, $7, $8, $9, $10, ${over.runHeartbeatAt ?? "now()"})`,
    [
      id,
      over.workspaceId ?? "ws-1",
      over.agentId ?? "parent-agent",
      over.status ?? "succeeded",
      over.lastTurnAt ?? "2026-03-01T00:00:00Z",
      over.triggerRunId ?? null,
      over.a2aEndpointId ?? null,
      over.a2aClientName ?? null,
      over.parentAgentSessionId ?? null,
      over.activeLeafId ?? null,
    ],
  );

const seedWorld = async () => {
  await session("ui", {
    agentId: "parent-agent",
    lastTurnAt: "2026-03-10T00:00:00Z",
  });
  await session("a2a", {
    agentId: "a2a-parent-agent",
    a2aEndpointId: "ep-1",
    a2aClientName: "Hermes",
    lastTurnAt: "2026-03-09T00:00:00Z",
  });
  await session("run-1", {
    agentId: "trigger-parent-agent",
    triggerRunId: "run-1",
    lastTurnAt: "2026-03-08T00:00:00Z",
  });
  await session("ui-running", {
    agentId: "parent-agent",
    status: "running",
    lastTurnAt: "2026-03-07T00:00:00Z",
  });
  await session("a2a-running", {
    agentId: "a2a-parent-agent",
    status: "running",
    a2aEndpointId: "ep-1",
    a2aClientName: "Hermes",
    lastTurnAt: "2026-03-06T00:00:00Z",
  });
  await session("del-interactive", {
    agentId: "child-agent",
    parentAgentSessionId: "ui",
    lastTurnAt: "2026-03-05T00:00:00Z",
  });
  await session("del-trigger", {
    agentId: "child-agent",
    parentAgentSessionId: "run-1",
    lastTurnAt: "2026-03-04T00:00:00Z",
  });
  await session("del-a2a", {
    agentId: "child-agent-2",
    parentAgentSessionId: "a2a",
    lastTurnAt: "2026-03-03T00:00:00Z",
  });
  await session("del-running", {
    agentId: "child-agent-2",
    status: "running",
    parentAgentSessionId: "ui",
    lastTurnAt: "2026-03-02T00:00:00Z",
  });
  await session("ui-ws2", {
    workspaceId: "ws-2",
    agentId: "ws-2-agent",
    lastTurnAt: "2026-03-20T00:00:00Z",
  });
  await session("del-other-ws", {
    workspaceId: "ws-2",
    agentId: "ws-2-agent",
    parentAgentSessionId: "ui-ws2",
    lastTurnAt: "2026-03-21T00:00:00Z",
  });
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES ('del-interactive', 'm-del-user', NULL, 'user',
             '[{"type":"text","text":"Summarise the report\\nMore detail"}]'::jsonb,
             '2026-03-05T00:00:00Z')`,
  );
  await pg.query(
    `UPDATE "agent_session" SET "active_leaf_id" = 'm-del-user' WHERE "id" = 'del-interactive'`,
  );
};

beforeEach(async () => {
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session_summary";
    DELETE FROM "agent_session_recap";
    DELETE FROM "trigger_run";
    DELETE FROM "artifact_version";
    DELETE FROM "artifact";
    DELETE FROM "agent" WHERE "id" = 'detached-agent';
    UPDATE "agent" SET "archived_at" = NULL WHERE "id" = 'child-agent';
  `);
  await pg.query(
    `INSERT INTO "trigger_run" ("id", "trigger_id", "status")
     VALUES ('run-1', 't1', 'success')`,
  );
  await seedWorld();
});

const list = async (query = "") => {
  const res = await app.request(`${BASE}${query ? `?${query}` : ""}`);
  expect(res.status).toBe(200);
  return (await res.json()) as {
    results: Record<string, unknown>[];
    totalCount: number;
  };
};

describe("delegated Sessions API", () => {
  describe("GET /sessions", () => {
    it("leaves delegated Sessions out of every unkinded and non-delegated list, including running ones", async () => {
      const all = await list();
      expect(all.results.map((row) => row.id)).toEqual([
        "ui",
        "a2a",
        "ui-running",
        "a2a-running",
      ]);
      expect(all.totalCount).toBe(4);

      const interactive = await list("kind=interactive");
      expect(interactive.results.map((row) => row.id)).toEqual([
        "ui",
        "ui-running",
      ]);
      expect(interactive.totalCount).toBe(2);

      const a2a = await list("kind=a2a");
      expect(a2a.results.map((row) => row.id)).toEqual(["a2a", "a2a-running"]);
      expect(a2a.totalCount).toBe(2);

      const running = await list("status=running");
      expect(running.results.map((row) => row.id)).toEqual([
        "ui-running",
        "a2a-running",
      ]);
      expect(running.totalCount).toBe(2);
    });

    it("lists the three automated kinds together and each alone under kind, scoped to the Workspace", async () => {
      const automated = await list("kind=automated");
      expect(automated.results.map((row) => row.id)).toEqual([
        "a2a",
        "run-1",
        "a2a-running",
        "del-interactive",
        "del-trigger",
        "del-a2a",
        "del-running",
      ]);
      expect(automated.totalCount).toBe(7);

      const triggerRuns = await list("kind=trigger_run");
      expect(triggerRuns.results.map((row) => row.id)).toEqual(["run-1"]);
      expect(triggerRuns.totalCount).toBe(1);
      expect(triggerRuns.results[0]).toMatchObject({
        id: "run-1",
        status: "succeeded",
        triggerName: "Digest",
      });
      expect(triggerRuns.results[0]).not.toHaveProperty("labelText");
      expect(triggerRuns.results[0]).not.toHaveProperty("a2aClientName");
      expect(triggerRuns.results[0]).not.toHaveProperty("delegatedBy");

      const interactive = await list("kind=interactive");
      expect(interactive.results.map((row) => row.id)).toEqual([
        "ui",
        "ui-running",
      ]);
      expect(interactive.totalCount).toBe(2);

      const all = await list();
      expect(all.results.map((row) => row.id)).toEqual([
        "ui",
        "a2a",
        "ui-running",
        "a2a-running",
      ]);
      expect(all.totalCount).toBe(4);

      for (const query of [
        "kind=automated&agentId=child-agent",
        "kind=trigger_run&agentId=trigger-parent-agent",
        "kind=automated&agentId=trigger-parent-agent",
      ]) {
        const scoped = await list(query);
        expect(
          scoped.results.every((row) => row.workspaceId === undefined),
        ).toBe(true);
      }

      const childAutomated = await list("kind=automated&agentId=child-agent");
      expect(childAutomated.results.map((row) => row.id)).toEqual([
        "del-interactive",
        "del-trigger",
      ]);
      expect(childAutomated.totalCount).toBe(2);

      const triggerAutomated = await list(
        "kind=automated&agentId=trigger-parent-agent",
      );
      expect(triggerAutomated.results.map((row) => row.id)).toEqual(["run-1"]);
      expect(triggerAutomated.totalCount).toBe(1);
    });

    it("returns the Trigger's name only on Trigger run items and keeps the other automated kinds distinct", async () => {
      const automated = await list("kind=automated");
      const byId = (id: string) =>
        automated.results.find((row) => row.id === id);
      expect(byId("run-1")).toMatchObject({ triggerName: "Digest" });
      expect(byId("run-1")).not.toHaveProperty("a2aClientName");
      expect(byId("run-1")).not.toHaveProperty("delegatedBy");

      expect(byId("a2a")).toHaveProperty("a2aClientName", "Hermes");
      expect(byId("a2a")).not.toHaveProperty("triggerName");
      expect(byId("a2a")).not.toHaveProperty("delegatedBy");

      expect(byId("del-interactive")).toMatchObject({
        delegatedBy: {
          agentId: "parent-agent",
          agentName: "Parent Agent",
        },
      });
      expect(byId("del-interactive")).not.toHaveProperty("triggerName");
      expect(byId("del-interactive")).not.toHaveProperty("a2aClientName");
    });

    it("lets an Org Admin who does not own the Workspace read both tabs' lists", async () => {
      mockSession({ id: "user-3", role: "user" });
      const sessions = await list("kind=interactive");
      expect(sessions.results.map((row) => row.id)).toEqual([
        "ui",
        "ui-running",
      ]);
      const automated = await list("kind=automated");
      expect(automated.totalCount).toBe(7);
    });

    it("returns only delegated Sessions for kind=delegated, and those done by an Agent with agentId", async () => {
      const delegated = await list("kind=delegated");
      expect(delegated.results.map((row) => row.id)).toEqual([
        "del-interactive",
        "del-trigger",
        "del-a2a",
        "del-running",
      ]);
      expect(delegated.totalCount).toBe(4);

      const running = await list("kind=delegated&status=running");
      expect(running.results.map((row) => row.id)).toEqual(["del-running"]);
      expect(running.totalCount).toBe(1);

      const byAgent = await list("kind=delegated&agentId=child-agent");
      expect(byAgent.results.map((row) => row.id)).toEqual([
        "del-interactive",
        "del-trigger",
      ]);
      expect(byAgent.totalCount).toBe(2);

      const byOtherAgent = await list("kind=delegated&agentId=child-agent-2");
      expect(byOtherAgent.results.map((row) => row.id)).toEqual([
        "del-a2a",
        "del-running",
      ]);
      expect(byOtherAgent.totalCount).toBe(2);

      const notDelegated = await list("kind=interactive&agentId=child-agent");
      expect(notDelegated.results).toEqual([]);
      expect(notDelegated.totalCount).toBe(0);
    });

    it("returns only a parent's delegated Sessions for parentAgentSessionId, whatever kind says", async () => {
      for (const query of [
        "parentAgentSessionId=ui",
        "parentAgentSessionId=ui&kind=a2a",
        "parentAgentSessionId=ui&kind=interactive",
        "parentAgentSessionId=ui&kind=trigger_run",
        "parentAgentSessionId=ui&kind=automated",
      ]) {
        const body = await list(query);
        expect(body.results.map((row) => row.id)).toEqual([
          "del-interactive",
          "del-running",
        ]);
        expect(body.totalCount).toBe(2);
      }

      const absent = await list("parentAgentSessionId=missing");
      expect(absent.results).toEqual([]);
      expect(absent.totalCount).toBe(0);

      const scoped = await list("parentAgentSessionId=ui-ws2");
      expect(scoped.results).toEqual([]);
      expect(scoped.totalCount).toBe(0);
    });

    it("includes delegatedBy for each parent kind and leaves it off other Sessions", async () => {
      const delegated = await list("kind=delegated");
      const byId = (id: string) =>
        delegated.results.find((row) => row.id === id);
      expect(byId("del-interactive")).toMatchObject({
        labelText: "Summarise the report",
        delegatedBy: {
          agentSessionId: "ui",
          agentId: "parent-agent",
          agentName: "Parent Agent",
          triggerRunId: null,
        },
      });
      expect(byId("del-trigger")).toMatchObject({
        delegatedBy: {
          agentSessionId: "run-1",
          agentId: "trigger-parent-agent",
          agentName: "Trigger Parent Agent",
          triggerRunId: "run-1",
        },
      });
      expect(byId("del-a2a")).toMatchObject({
        delegatedBy: {
          agentSessionId: "a2a",
          agentId: "a2a-parent-agent",
          agentName: "A2A Parent Agent",
          triggerRunId: null,
        },
      });
      for (const row of delegated.results) {
        expect(row).not.toHaveProperty("parentAgentSessionId");
      }

      const all = await list();
      for (const row of all.results) {
        expect(row).not.toHaveProperty("delegatedBy");
      }
    });

    it("reads a delegated Session with delegatedBy, its task label and delegated_task readOnlyReason", async () => {
      const res = await app.request(`${BASE}/del-interactive`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        id: "del-interactive",
        agentId: "child-agent",
        labelText: "Summarise the report",
        readOnlyReason: "delegated_task",
        delegatedBy: {
          agentSessionId: "ui",
          agentId: "parent-agent",
          agentName: "Parent Agent",
          triggerRunId: null,
        },
      });
      expect(body).not.toHaveProperty("parentAgentSessionId");
      expect(body).not.toHaveProperty("a2aEndpointId");
    });

    it("lets an Org Admin who does not own the Workspace read a delegated Session", async () => {
      mockSession({ id: "user-3", role: "user" });
      const res = await app.request(`${BASE}/del-interactive`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        id: "del-interactive",
        agentId: "child-agent",
        readOnlyReason: "delegated_task",
        delegatedBy: {
          agentSessionId: "ui",
          agentName: "Parent Agent",
          triggerRunId: null,
        },
      });
    });

    it("leaves delegatedBy off other Sessions and gives them their own readOnlyReason", async () => {
      const ui = (await (await app.request(`${BASE}/ui`)).json()) as Record<
        string,
        unknown
      >;
      expect(ui).not.toHaveProperty("delegatedBy");
      expect(ui).not.toHaveProperty("readOnlyReason");

      const trigger = (await (
        await app.request(`${BASE}/run-1`)
      ).json()) as Record<string, unknown>;
      expect(trigger).not.toHaveProperty("delegatedBy");
      expect(trigger.readOnlyReason).toBe("trigger_run");

      const a2a = (await (await app.request(`${BASE}/a2a`)).json()) as Record<
        string,
        unknown
      >;
      expect(a2a).not.toHaveProperty("delegatedBy");
      expect(a2a.readOnlyReason).toBe("a2a_client");
    });

    it("keeps delegated_task ahead of agent_archived and agent_detached", async () => {
      await pg.exec(`
        UPDATE "agent" SET "archived_at" = now() WHERE "id" = 'child-agent';
        INSERT INTO "agent"
          ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
          VALUES ('detached-agent', NULL, 'org-1', 'p-1', 'Detached Agent', 'Helps', 'model-x');
      `);
      await session("del-detached", {
        agentId: "detached-agent",
        parentAgentSessionId: "ui",
        lastTurnAt: "2026-03-01T00:00:00Z",
      });

      for (const id of ["del-interactive", "del-detached"]) {
        const body = (await (
          await app.request(`${BASE}/${id}`)
        ).json()) as Record<string, unknown>;
        expect(body.readOnlyReason, id).toBe("delegated_task");
      }
    });
  });

  describe("writing a delegated Session", () => {
    const delegatedError = DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE;
    const ask = (path: string, method: string, body?: unknown) =>
      app.request(`${BASE}${path}`, {
        method,
        ...(body === undefined
          ? {}
          : {
              body: JSON.stringify(body),
              headers: { "Content-Type": "application/json" },
            }),
      });

    const state = async () => {
      const sessions = (
        await pg.query<{
          id: string;
          status: string;
          active_leaf_id: string | null;
        }>(
          `SELECT "id", "status", "active_leaf_id" FROM "agent_session" WHERE "id" = 'del-interactive'`,
        )
      ).rows;
      const messages = (
        await pg.query<{ id: string; parts: unknown }>(
          `SELECT "id", "parts" FROM "agent_session_message" WHERE "agent_session_id" = 'del-interactive' ORDER BY "id"`,
        )
      ).rows;
      const summaries = (
        await pg.query(`SELECT "id" FROM "agent_session_summary"`)
      ).rows;
      return { sessions, messages, summaries };
    };

    it.each([
      [
        "a Turn",
        () =>
          ask("/del-interactive/turns", "POST", {
            trigger: "submit",
            agentId: "child-agent",
            message: {
              id: "u2",
              role: "user",
              parts: [{ type: "text", text: "hi" }],
            },
            parentId: "m-del-user",
          }),
      ],
      [
        "an edit",
        () =>
          ask("/del-interactive/turns", "POST", {
            trigger: "submit",
            agentId: "child-agent",
            message: {
              id: "m-del-user",
              role: "user",
              parts: [{ type: "text", text: "edited" }],
            },
            parentId: null,
          }),
      ],
      [
        "a regenerate",
        () =>
          ask("/del-interactive/turns", "POST", {
            trigger: "regenerate-message",
            agentId: "child-agent",
            messageId: "m-del-user",
          }),
      ],
      [
        "an approval answer",
        () =>
          ask("/del-interactive/turns", "POST", {
            trigger: "respond-to-approvals",
            agentId: "child-agent",
            messageId: "m-del-user",
            responses: [{ approvalId: "ap1", approved: true }],
          }),
      ],
      ["a compaction", () => ask("/del-interactive/compact", "POST", {})],
      [
        "a message delete",
        () => ask("/del-interactive/messages/m-del-user", "DELETE"),
      ],
      [
        "an active-leaf switch",
        () =>
          ask("/del-interactive/active-leaf", "PUT", {
            messageId: "m-del-user",
          }),
      ],
    ])("refuses %s with 409 and changes nothing", async (_, request) => {
      const before = await state();

      const res = await request();

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: delegatedError });
      expect(await state()).toEqual(before);
    });

    it("does nothing for a delegated Session's recap", async () => {
      const res = await ask("/del-interactive/recap", "POST");
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ message: "Recap started" });
      expect(
        (
          await pg.query(
            `SELECT 1 FROM "agent_session_recap" WHERE "agent_session_id" = 'del-interactive'`,
          )
        ).rows,
      ).toEqual([]);
    });

    it("lets only the Workspace Owner cancel a delegated Session", async () => {
      const aborted = vi.fn();
      const release = runRegistry.onCancel("del-running", "ws-1", aborted);
      try {
        mockSession({ id: "user-2", role: "user" });
        const forbidden = await ask("/del-running/cancel", "POST");
        expect(forbidden.status).toBe(403);
        expect(aborted).not.toHaveBeenCalled();

        mockSession({ id: "user-1", role: "user" });
        const res = await ask("/del-running/cancel", "POST");
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
          message: "Cancellation requested",
        });
        expect(aborted).toHaveBeenCalledTimes(1);
      } finally {
        release();
      }
    });

    it("lets only the Workspace Owner delete a delegated Session, and refuses it while it runs", async () => {
      mockSession({ id: "user-2", role: "user" });
      const forbidden = await ask("/del-a2a", "DELETE");
      expect(forbidden.status).toBe(403);
      expect(
        (
          await pg.query(
            `SELECT "id" FROM "agent_session" WHERE "id" = 'del-a2a'`,
          )
        ).rows,
      ).toEqual([{ id: "del-a2a" }]);

      mockSession({ id: "user-1", role: "user" });
      const running = await ask("/del-running", "DELETE");
      expect(running.status).toBe(409);
      expect(await running.json()).toEqual({
        error: "A reply is still being written in this Session",
      });
      expect(
        (
          await pg.query(
            `SELECT "id" FROM "agent_session" WHERE "id" = 'del-running'`,
          )
        ).rows,
      ).toEqual([{ id: "del-running" }]);

      const deleted = await ask("/del-a2a", "DELETE");
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({ message: "Session deleted" });
      expect(
        (
          await pg.query(
            `SELECT "id" FROM "agent_session" WHERE "id" = 'del-a2a'`,
          )
        ).rows,
      ).toEqual([]);
      expect(
        (await pg.query(`SELECT "id" FROM "agent_session" WHERE "id" = 'a2a'`))
          .rows,
      ).toEqual([{ id: "a2a" }]);
    });
  });

  describe("deleting Sessions with delegated tasks", () => {
    const deletePrefix = () =>
      vi.spyOn(getStorage(), "deletePrefix").mockResolvedValue(undefined);

    it("refuses to delete a parent while a delegated Session runs, and allows it once the heartbeat is stale", async () => {
      mockSession({ id: "user-1", role: "user" });
      const prefix = deletePrefix();
      await pg.query(
        `INSERT INTO "artifact"
           ("id", "workspace_id", "source_agent_session_id", "created_by_agent_id",
            "title", "type", "created_at", "updated_at")
         VALUES ('art-delegated', 'ws-1', 'del-interactive', 'child-agent', 'Kept', 'markdown', now(), now())`,
      );

      const live = await app.request(`${BASE}/ui`, { method: "DELETE" });
      expect(live.status).toBe(409);
      expect(await live.json()).toEqual({
        error: "A task this Session delegated is still running",
      });
      expect(prefix).not.toHaveBeenCalled();

      await pg.query(
        `UPDATE "agent_session"
         SET "run_heartbeat_at" = now() - interval '10 minutes'
         WHERE "id" = 'del-running'`,
      );

      const stale = await app.request(`${BASE}/ui`, { method: "DELETE" });
      expect(stale.status).toBe(200);
      expect(await stale.json()).toEqual({ message: "Session deleted" });
      expect(
        (
          await pg.query<{ id: string }>(
            `SELECT "id" FROM "agent_session" WHERE "workspace_id" = 'ws-1' ORDER BY "id"`,
          )
        ).rows.map(({ id }) => id),
      ).toEqual([
        "a2a",
        "a2a-running",
        "del-a2a",
        "del-trigger",
        "run-1",
        "ui-running",
      ]);
      expect(
        (
          await pg.query(
            `SELECT "id", "source_agent_session_id" FROM "artifact" WHERE "id" = 'art-delegated'`,
          )
        ).rows,
      ).toEqual([{ id: "art-delegated", source_agent_session_id: null }]);
      expect(prefix.mock.calls.map(([value]) => value).sort()).toEqual([
        "org-1/ws-1/del-interactive/",
        "org-1/ws-1/del-running/",
        "org-1/ws-1/ui/",
      ]);
      prefix.mockRestore();
    });

    it("still allows deleting a message and switching Alternatives while a delegated task runs", async () => {
      mockSession({ id: "user-1", role: "user" });
      await pg.query(
        `INSERT INTO "agent_session_message"
           ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
         VALUES ('ui', 'm-keep', NULL, 'user', '[{"type":"text","text":"keep"}]'::jsonb, '2026-03-01T00:00:00Z'),
                ('ui', 'm-delete', 'm-keep', 'assistant', '[{"type":"text","text":"delete"}]'::jsonb, '2026-03-01T00:00:01Z'),
                ('ui', 'm-switch', 'm-keep', 'assistant', '[{"type":"text","text":"switch"}]'::jsonb, '2026-03-01T00:00:02Z')`,
      );
      await pg.query(
        `UPDATE "agent_session" SET "active_leaf_id" = 'm-delete' WHERE "id" = 'ui'`,
      );

      const deleted = await app.request(`${BASE}/ui/messages/m-delete`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({ message: "Message deleted" });

      const switched = await app.request(`${BASE}/ui/active-leaf`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: "m-switch" }),
      });
      expect(switched.status).toBe(200);
      const row = await pg.query<{ active_leaf_id: string }>(
        `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = 'ui'`,
      );
      expect(row.rows[0]?.active_leaf_id).toBe("m-switch");
    });

    it("logs a storage failure and still deletes the parent and its delegated Sessions", async () => {
      mockSession({ id: "user-1", role: "user" });
      await pg.query(
        `UPDATE "agent_session"
         SET "run_heartbeat_at" = now() - interval '10 minutes'
         WHERE "id" = 'del-running'`,
      );
      const prefix = deletePrefix();
      prefix.mockRejectedValue(new Error("storage down"));

      const res = await app.request(`${BASE}/ui`, { method: "DELETE" });

      expect(res.status).toBe(200);
      expect(
        (
          await pg.query(
            `SELECT "id" FROM "agent_session" WHERE "id" IN ('ui', 'del-interactive', 'del-running')`,
          )
        ).rows,
      ).toEqual([]);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ prefix: "org-1/ws-1/ui/" }),
        "Failed to delete files from storage",
      );
      prefix.mockRestore();
    });

    it.each([
      ["del-a2a", "a2a"],
      ["del-trigger", "run-1"],
    ])(
      "deletes %s alone, keeping its parent %s, the parent's messages and its Artifacts",
      async (delegatedId, parentId) => {
        mockSession({ id: "user-1", role: "user" });
        const prefix = deletePrefix();
        await pg.query(
          `INSERT INTO "agent_session_message"
             ("agent_session_id", "id", "role", "parts")
           VALUES ($1, 'parent-message', 'user', '[{"type":"text","text":"keep"}]'::jsonb)`,
          [parentId],
        );
        await pg.query(
          `INSERT INTO "artifact"
             ("id", "workspace_id", "source_agent_session_id", "created_by_agent_id",
              "title", "type", "created_at", "updated_at")
           VALUES ('art-kept', 'ws-1', $1, 'child-agent', 'Kept', 'markdown', now(), now())`,
          [delegatedId],
        );

        const res = await app.request(`${BASE}/${delegatedId}`, {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(
          (
            await pg.query(
              `SELECT "id" FROM "agent_session" WHERE "id" IN ($1, $2)`,
              [delegatedId, parentId],
            )
          ).rows,
        ).toEqual([{ id: parentId }]);
        expect(
          (
            await pg.query(
              `SELECT "id" FROM "agent_session_message" WHERE "agent_session_id" = $1`,
              [parentId],
            )
          ).rows,
        ).toEqual([{ id: "parent-message" }]);
        expect(
          (
            await pg.query(
              `SELECT "id", "source_agent_session_id" FROM "artifact" WHERE "id" = 'art-kept'`,
            )
          ).rows,
        ).toEqual([{ id: "art-kept", source_agent_session_id: null }]);
        expect(prefix.mock.calls.map(([value]) => value)).toEqual([
          `org-1/ws-1/${delegatedId}/`,
        ]);
        prefix.mockRestore();
      },
    );

    it("refuses an Org Admin who does not own the Workspace", async () => {
      mockSession({ id: "user-3", role: "user" });
      const prefix = deletePrefix();

      const res = await app.request(`${BASE}/del-a2a`, { method: "DELETE" });

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: "Only the workspace owner can perform this action",
      });
      expect(prefix).not.toHaveBeenCalled();
      prefix.mockRestore();
    });
  });

  describe("delegated Sessions as live runs", () => {
    it("includes a stale delegated Session in restart recovery", async () => {
      await pg.query(
        `UPDATE "agent_session"
         SET "run_heartbeat_at" = now() - interval '10 minutes'
         WHERE "id" = 'del-running'`,
      );

      await recoverStuckAgentSessions();

      const rows = await pg.query<{ id: string; status: string }>(
        `SELECT "id", "status" FROM "agent_session"
         WHERE "id" IN ('del-running', 'ui-running') ORDER BY "id"`,
      );
      expect(rows.rows).toEqual([
        { id: "del-running", status: "failed" },
        { id: "ui-running", status: "running" },
      ]);
    });

    it("recovers stale delegated Sessions of A2A and Trigger parents without saving a parent result", async () => {
      await pg.query(
        `INSERT INTO "agent_session"
           ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "run_heartbeat_at")
         VALUES ('del-a2a-stale', 'ws-1', 'child-agent', 'running', 'a2a', now() - interval '10 minutes'),
                ('del-trigger-stale', 'ws-1', 'child-agent', 'running', 'run-1', now() - interval '10 minutes')`,
      );

      await recoverStuckAgentSessions();

      const rows = await pg.query<{ id: string; status: string }>(
        `SELECT "id", "status" FROM "agent_session"
         WHERE "id" IN ('del-a2a-stale', 'del-trigger-stale') ORDER BY "id"`,
      );
      expect(rows.rows).toEqual([
        { id: "del-a2a-stale", status: "failed" },
        { id: "del-trigger-stale", status: "failed" },
      ]);
      const inbox = await pg.query(
        `SELECT "id" FROM "agent_session_inbox"
         WHERE "agent_session_id" IN ('a2a', 'run-1')`,
      );
      expect(inbox.rows).toEqual([]);
    });

    it("detects and stops a Workspace's live delegated run", async () => {
      await pg.exec(`
        UPDATE "agent_session"
        SET "status" = 'succeeded'
        WHERE "status" = 'running' AND "id" <> 'del-running';
      `);

      expect(
        await hasLiveWorkspaceRuns(
          holder.db as unknown as Parameters<typeof hasLiveWorkspaceRuns>[0],
          ["ws-1"],
        ),
      ).toBe(true);

      const handle = runRegistry.register("del-running");
      handle.signal.addEventListener("abort", () => {
        void pg.query(
          `UPDATE "agent_session" SET "status" = 'cancelled' WHERE "id" = 'del-running'`,
        );
      });
      try {
        await stopLiveWorkspaceRuns(["ws-1"]);
      } finally {
        runRegistry.unregister("del-running");
      }

      const row = (
        await pg.query<{ status: string }>(
          `SELECT "status" FROM "agent_session" WHERE "id" = 'del-running'`,
        )
      ).rows[0];
      expect(row.status).toBe("cancelled");
    });
  });

  describe("Artifacts by source Session", () => {
    const artifact = async (
      id: string,
      sourceAgentSessionId: string | null,
      updatedAt: string,
    ) => {
      await pg.query(
        `INSERT INTO "artifact"
           ("id", "workspace_id", "source_agent_session_id", "created_by_agent_id",
            "title", "type", "language", "created_at", "updated_at")
         VALUES ($1, 'ws-1', $2, 'child-agent', $1, 'markdown', NULL,
                 '2026-04-01T00:00:00Z', $3)`,
        [id, sourceAgentSessionId, updatedAt],
      );
      await pg.query(
        `INSERT INTO "artifact_version"
           ("id", "artifact_id", "version", "content", "author", "created_at")
         VALUES ($1 || '-v1', $1, 1, 'Body', 'agent', '2026-04-01T00:00:00Z')`,
        [id],
      );
    };

    it("lists a parent's Artifacts together with its delegated Sessions' Artifacts, counting them", async () => {
      await artifact("art-parent", "ui", "2026-04-01T00:00:00Z");
      await artifact(
        "art-del-interactive",
        "del-interactive",
        "2026-04-03T00:00:00Z",
      );
      await artifact("art-del-running", "del-running", "2026-04-02T00:00:00Z");
      await artifact("art-del-trigger", "del-trigger", "2026-04-06T00:00:00Z");
      await artifact("art-del-a2a", "del-a2a", "2026-04-04T00:00:00Z");
      await artifact("art-none", null, "2026-04-05T00:00:00Z");

      const parent = await app.request(`${ARTIFACTS}?sourceAgentSessionId=ui`);
      expect(parent.status).toBe(200);
      expect(await parent.json()).toMatchObject({
        results: [
          { id: "art-del-interactive" },
          { id: "art-del-running" },
          { id: "art-parent" },
        ],
        totalCount: 3,
      });

      const delegated = await app.request(
        `${ARTIFACTS}?sourceAgentSessionId=del-interactive`,
      );
      expect(delegated.status).toBe(200);
      expect(await delegated.json()).toMatchObject({
        results: [{ id: "art-del-interactive" }],
        totalCount: 1,
      });

      const triggerParent = await app.request(
        `${ARTIFACTS}?sourceAgentSessionId=run-1`,
      );
      expect(triggerParent.status).toBe(200);
      expect(await triggerParent.json()).toMatchObject({
        results: [{ id: "art-del-trigger" }],
        totalCount: 1,
      });

      const a2aParent = await app.request(
        `${ARTIFACTS}?sourceAgentSessionId=a2a`,
      );
      expect(a2aParent.status).toBe(200);
      expect(await a2aParent.json()).toMatchObject({
        results: [{ id: "art-del-a2a" }],
        totalCount: 1,
      });
    });
  });
});
