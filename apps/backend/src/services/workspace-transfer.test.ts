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
import { ValidationError } from "../errors.ts";

const {
  holder,
  cancelRun,
  stopRevokedA2aWork,
  deleteStoredPrefix,
  dispatchWebhookEvent,
} = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  cancelRun: vi.fn(async (_runId: string) => {}),
  stopRevokedA2aWork: vi.fn(async (_endpointIds: string[]) => {}),
  deleteStoredPrefix: vi.fn(async (_prefix: string) => {}),
  dispatchWebhookEvent: vi.fn(),
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));
vi.mock("../runs/run-cancel.ts", () => ({ cancelRun }));
vi.mock("./a2a-cancel.ts", () => ({ stopRevokedA2aWork }));
vi.mock("../storage/utils.ts", () => ({ deleteStoredPrefix }));
vi.mock("./event-dispatch.ts", () => ({ dispatchWebhookEvent }));

const { transferWorkspace } = await import("./workspace-transfer.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`
    TRUNCATE "user", "organization" CASCADE;
    INSERT INTO "user" ("id", "name", "email", "email_verified", "banned", "created_at", "updated_at") VALUES
      ('admin', 'Ada', 'ada@example.com', true, false, now(), now()),
      ('u-old', 'Olive', 'olive@example.com', true, false, now(), now()),
      ('u-new', 'Nina', 'nina@example.com', true, false, now(), now()),
      ('u-banned', 'Bea', 'bea@example.com', true, true, now(), now()),
      ('u-out', 'Otto', 'otto@example.com', true, false, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role") VALUES
      ('m-admin', 'org-1', 'admin', 'admin'),
      ('m-old', 'org-1', 'u-old', 'member'),
      ('m-new', 'org-1', 'u-new', 'member'),
      ('m-banned', 'org-1', 'u-banned', 'member'),
      ('m-out', 'org-2', 'u-out', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name", "mcp_self_management") VALUES
      ('ws-1', 'org-1', 'u-old', 'Support', true),
      ('ws-2', 'org-1', 'u-old', 'Other', true);
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p-1', 'org-1', 'P1', 'openai', 'k', 'm', '[]'),
             ('p-2', 'org-1', 'P2', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1'),
             ('att-' || 'p-2' || '-' || 'ws-2', 'ws-2', 'provider', 'p-2');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color") VALUES
      ('agent-1', 'ws-1', 'p-1', 'Helper', 'Helps', 'm', 0),
      ('agent-2', 'ws-2', 'p-2', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "memory_snapshot") VALUES
      ('chat-run', 'ws-1', 'agent-1', 'running', 'snapshot-run'),
      ('chat-done', 'ws-1', 'agent-1', 'succeeded', 'snapshot-done'),
      ('chat-2', 'ws-2', 'agent-2', 'running', 'snapshot-2');
    INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id") VALUES
      ('fact-1', 'ws-1', 'Talked about invoices', 'user', 'chat-done'),
      ('fact-2', 'ws-2', 'Elsewhere', 'agent', null);
    INSERT INTO "agent_session_recap" ("agent_session_id", "recap", "covered_messages") VALUES
      ('chat-done', 'Recap of the done Session', '[]'),
      ('chat-2', 'Recap of the other Workspace Session', '[]');
    INSERT INTO "notification" ("id", "workspace_id", "agent_id", "body") VALUES
      ('n-1', 'ws-1', 'agent-1', 'Done'),
      ('n-2', 'ws-2', 'agent-2', 'Done');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "enabled", "token_hash", "token_created_at", "token_expires_at") VALUES
      ('t-1', 'ws-1', 'agent-1', 'inbound', 'Inbound', 'Go', '{}', true, 'hash', now(), now() + interval '30 days'),
      ('t-cron', 'ws-1', 'agent-1', 'cron', 'Cron', 'Go', '{}', true, null, null, null),
      ('t-2', 'ws-2', 'agent-2', 'inbound', 'Inbound', 'Go', '{}', true, 'hash-2', now(), now() + interval '30 days');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES
      ('run-pending', 't-1', 'pending'),
      ('run-running', 't-cron', 'running'),
      ('run-done', 't-cron', 'success'),
      ('run-2', 't-2', 'running');
    INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description") VALUES
      ('ep-1', 'ws-1', 'agent-1', 'Helper', 'Helps'),
      ('ep-2', 'ws-2', 'agent-2', 'Helper', 'Helps');
    INSERT INTO "a2a_token" ("id", "endpoint_id", "name", "token_hash", "token_created_at", "token_expires_at") VALUES
      ('tok-1', 'ep-1', 'Client', 'h1', now(), now() + interval '30 days'),
      ('tok-2', 'ep-2', 'Client', 'h2', now(), now() + interval '30 days');
    INSERT INTO "mcp" ("id", "workspace_id", "name", "slug", "auth_type", "bearer_token", "oauth_access_token", "oauth_refresh_token", "oauth_token_expires_at", "oauth_scope", "oauth_client_id") VALUES
      ('mcp-1', 'ws-1', 'Bearer', 'bearer', 'bearer', 'secret', null, null, null, null, null),
      ('mcp-oauth', 'ws-1', 'OAuth', 'oauth', 'oauth', null, 'access', 'refresh', now(), 'read', 'client'),
      ('mcp-2', 'ws-2', 'Bearer', 'bearer', 'bearer', 'secret-2', null, null, null, null, null);
    INSERT INTO "mcp_oauth_state" ("id", "mcp_id", "code_verifier", "redirect_uri", "expires_at") VALUES
      ('state-1', 'mcp-oauth', 'v', 'https://example.com/cb', now() + interval '10 minutes');
    INSERT INTO "sandbox" ("id", "workspace_id", "name", "backend", "admin_env", "user_env") VALUES
      ('sb-1', 'ws-1', 'Box', 'docker', '{"ADMIN":"1"}', '{"MINE":"1"}'),
      ('sb-2', 'ws-2', 'Box', 'docker', '{}', '{"MINE":"2"}');
    INSERT INTO "context" ("id", "user_id", "content") VALUES
      ('ctx-1', 'u-old', 'I am Olive');
    INSERT INTO "kanban_board" ("id", "workspace_id", "name") VALUES ('board-1', 'ws-1', 'Work');
  `);
});

const rows = async (sql: string) => (await pg.query(sql)).rows;
const ids = async (table: string, where = "true") =>
  (await rows(`SELECT "id" FROM "${table}" WHERE ${where} ORDER BY "id"`)).map(
    (r) => (r as { id: string }).id,
  );

const transfer = (
  newOwnerId: string,
  keepHistory = true,
  workspaceId = "ws-1",
) =>
  transferWorkspace({
    orgId: "org-1",
    workspaceId,
    newOwnerId,
    keepHistory,
    transferredBy: "Ada",
  });

describe("transferWorkspace", () => {
  it("makes the recipient the Owner", async () => {
    await transfer("u-new");

    expect(
      await rows(`SELECT "id", "owner_id" FROM "workspace" ORDER BY "id"`),
    ).toEqual([
      { id: "ws-1", owner_id: "u-new" },
      { id: "ws-2", owner_id: "u-old" },
    ]);
  });

  it.each([
    ["a member of another Organization", "u-out"],
    ["a User who does not exist", "nobody"],
    ["a banned member", "u-banned"],
    ["the current Owner", "u-old"],
  ])("refuses %s and changes nothing", async (_, newOwnerId) => {
    const before = await rows(`SELECT * FROM "workspace" ORDER BY "id"`);

    await expect(transfer(newOwnerId)).rejects.toThrow(ValidationError);

    expect(await rows(`SELECT * FROM "workspace" ORDER BY "id"`)).toEqual(
      before,
    );
    expect(await ids("trigger", `"enabled"`)).toEqual(["t-1", "t-2", "t-cron"]);
  });

  it("clears a dismissed Memory note so the new Owner sees it", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_note_dismissed" = true WHERE "id" = 'ws-1'`,
    );

    await transfer("u-new");

    expect(
      await rows(
        `SELECT "memory_note_dismissed" FROM "workspace" WHERE "id" = 'ws-1'`,
      ),
    ).toEqual([{ memory_note_dismissed: false }]);
  });

  it("accepts a member whose ban has expired", async () => {
    await pg.exec(
      `UPDATE "user" SET "ban_expires" = now() - interval '1 day' WHERE "id" = 'u-banned'`,
    );

    await transfer("u-banned");

    expect(
      await rows(`SELECT "owner_id" FROM "workspace" WHERE "id" = 'ws-1'`),
    ).toEqual([{ owner_id: "u-banned" }]);
  });
});

describe("transferWorkspace, whatever the history choice", () => {
  it.each([true, false])(
    "with keepHistory %s, cuts off everything that acts as the Owner",
    async (keepHistory) => {
      await transfer("u-new", keepHistory);

      expect(
        await rows(
          `SELECT "id", "enabled", "token_hash", "token_expires_at" IS NULL AS "no_expiry" FROM "trigger" ORDER BY "id"`,
        ),
      ).toEqual([
        { id: "t-1", enabled: false, token_hash: null, no_expiry: true },
        {
          id: "t-2",
          enabled: true,
          token_hash: "hash-2",
          no_expiry: false,
        },
        {
          id: "t-cron",
          enabled: false,
          token_hash: null,
          no_expiry: true,
        },
      ]);
      expect(await ids("a2a_token")).toEqual(["tok-2"]);
      expect(
        await rows(
          `SELECT "id", "bearer_token", "oauth_access_token", "oauth_refresh_token", "oauth_client_id" FROM "mcp" ORDER BY "id"`,
        ),
      ).toEqual([
        {
          id: "mcp-1",
          bearer_token: null,
          oauth_access_token: null,
          oauth_refresh_token: null,
          oauth_client_id: null,
        },
        {
          id: "mcp-2",
          bearer_token: "secret-2",
          oauth_access_token: null,
          oauth_refresh_token: null,
          oauth_client_id: null,
        },
        {
          id: "mcp-oauth",
          bearer_token: null,
          oauth_access_token: null,
          oauth_refresh_token: null,
          oauth_client_id: "client",
        },
      ]);
      expect(await ids("mcp_oauth_state")).toEqual([]);
      expect(
        await rows(
          `SELECT "id", "admin_env", "user_env" FROM "sandbox" ORDER BY "id"`,
        ),
      ).toEqual([
        { id: "sb-1", admin_env: { ADMIN: "1" }, user_env: {} },
        { id: "sb-2", admin_env: {}, user_env: { MINE: "2" } },
      ]);
      expect(
        await rows(
          `SELECT "id", "mcp_self_management" FROM "workspace" ORDER BY "id"`,
        ),
      ).toEqual([
        { id: "ws-1", mcp_self_management: false },
        { id: "ws-2", mcp_self_management: true },
      ]);
    },
  );

  it.each([true, false])(
    "with keepHistory %s, keeps the work products, the Providers and the old Owner's Context",
    async (keepHistory) => {
      await transfer("u-new", keepHistory);

      expect(await ids("kanban_board")).toEqual(["board-1"]);
      expect(await ids("sandbox")).toEqual(["sb-1", "sb-2"]);
      expect(await ids("provider")).toEqual(["p-1", "p-2"]);
      expect(
        await rows(
          `SELECT "workspace_id", "resource_id" FROM "attachment" WHERE "resource_type" = 'provider' ORDER BY "resource_id"`,
        ),
      ).toEqual([
        { workspace_id: "ws-1", resource_id: "p-1" },
        { workspace_id: "ws-2", resource_id: "p-2" },
      ]);
      expect(await rows(`SELECT "id", "user_id" FROM "context"`)).toEqual([
        { id: "ctx-1", user_id: "u-old" },
      ]);
    },
  );

  it("cancels the running Turns, Trigger runs and A2A Tasks after commit", async () => {
    await transfer("u-new");

    expect(cancelRun.mock.calls.map(([id]) => id).sort()).toEqual([
      "chat-run",
      "run-running",
    ]);
    expect(stopRevokedA2aWork).toHaveBeenCalledWith(["ep-1"]);
    expect(
      await rows(
        `SELECT "id", "status" FROM "trigger_run" WHERE "id" = 'run-pending'`,
      ),
    ).toEqual([{ id: "run-pending", status: "cancelled" }]);
  });

  it("announces the pending run it cancelled, once, after the transfer commits", async () => {
    await transfer("u-new");

    await vi.waitFor(() =>
      expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1),
    );
    expect(dispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "ws-1",
      expect.objectContaining({
        event: "trigger_run.cancelled",
        data: expect.objectContaining({
          runId: "run-pending",
          triggerId: "t-1",
          status: "cancelled",
        }) as unknown,
      }),
    );
  });

  it("prunes old ended runs after commit, before cancelling live runs", async () => {
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await pg.exec(`
      UPDATE "trigger" SET "max_runs_to_keep" = 1 WHERE "id" = 't-1';
      INSERT INTO "trigger_run" ("id", "trigger_id", "status", "started_at", "completed_at")
        VALUES ('run-old', 't-1', 'success', '${longAgo.toISOString()}', '${longAgo.toISOString()}');
    `);
    let runsWhenCancelling: string[] = [];
    cancelRun.mockImplementation(async () => {
      runsWhenCancelling = await ids("trigger_run");
    });
    try {
      await transfer("u-new");
    } finally {
      cancelRun.mockReset();
      cancelRun.mockResolvedValue(undefined);
    }

    expect(runsWhenCancelling).not.toContain("run-old");
    expect(runsWhenCancelling).toContain("run-pending");
    expect(runsWhenCancelling).toContain("run-running");
    expect(await ids("trigger_run")).not.toContain("run-old");
  });

  it("cancels nothing when the transfer is refused", async () => {
    await expect(transfer("u-out")).rejects.toThrow(ValidationError);

    expect(cancelRun).not.toHaveBeenCalled();
    expect(stopRevokedA2aWork).not.toHaveBeenCalled();
    expect(dispatchWebhookEvent).not.toHaveBeenCalled();
  });

  it("tells the new Owner, in the Workspace, without an Agent", async () => {
    await transfer("u-new");

    const [notice] = (await rows(
      `SELECT "agent_id", "body" FROM "notification" WHERE "workspace_id" = 'ws-1' AND "agent_id" IS NULL`,
    )) as { agent_id: null; body: string }[];
    expect(notice.body).toContain("Ada transferred this Workspace to you");
    expect(notice.body).toContain("Sessions and their recaps came with it");
    expect(notice.body).toContain("User facts were deleted");
    expect(notice.body).toContain("Trigger is switched off");
    expect(notice.body).toContain("token was revoked");
    expect(notice.body).toContain("authorizing again");
  });

  it.each([true, false])(
    "with keepHistory %s, deletes the Workspace's User facts",
    async (keepHistory) => {
      await transfer("u-new", keepHistory);

      expect(await ids("user_fact")).toEqual(["fact-2"]);
    },
  );

  it("ends a running background Task without saving a result for the new Owner", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status")
       VALUES ('task-parent', 'ws-1', 'agent-1', 'succeeded')`,
    );
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
          "run_claim", "run_heartbeat_at")
       VALUES ('task-child', 'ws-1', 'agent-1', 'running', 'task-parent',
               'old-claim', now() - interval '10 minutes')`,
    );

    await transfer("u-new", true);

    expect(
      await rows(
        `SELECT "status", "run_claim" FROM "agent_session" WHERE "id" = 'task-child'`,
      ),
    ).toEqual([{ status: "cancelled", run_claim: null }]);
    expect(
      await rows(
        `SELECT "id" FROM "agent_session_inbox" WHERE "task_agent_session_id" = 'task-child'`,
      ),
    ).toEqual([]);
  });

  it("marks the previous Owner's waiting Inbox entries removed, leaving the new Owner's own", async () => {
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ('chat-run', 'in-1', 1, 'user', 'steer', '[]', 'waiting'),
              ('chat-done', 'in-2', 2, 'user', 'queue', '[]', 'waiting'),
              ('chat-done', 'in-3', 3, 'user', 'queue', '[]', 'delivered'),
              ('chat-2', 'in-4', 1, 'user', 'steer', '[]', 'waiting')`,
    );

    await transfer("u-new", true);

    const inbox = await rows(
      `SELECT "id", "state" FROM "agent_session_inbox" ORDER BY "id"`,
    );
    expect(inbox).toEqual([
      { id: "in-1", state: "removed" },
      { id: "in-2", state: "removed" },
      { id: "in-3", state: "delivered" },
      { id: "in-4", state: "waiting" },
    ]);
  });

  it("marks every message in the Workspace's Sessions read when history is kept", async () => {
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "role", "parts")
       VALUES ('chat-done', 'msg-1', 'user', '[]'),
              ('chat-done', 'msg-2', 'assistant', '[]'),
              ('chat-run', 'run-msg', 'user', '[]'),
              ('chat-2', 'other-ws-msg', 'user', '[]')`,
    );

    await transfer("u-new", true);

    const { rows: readRows } = await pg.query<{
      id: string;
      memory_facts_read_at: Date | null;
    }>(
      `SELECT "id", "memory_facts_read_at" FROM "agent_session_message"
       ORDER BY "id"`,
    );
    expect(readRows).toEqual(
      expect.arrayContaining([
        { id: "msg-1", memory_facts_read_at: expect.any(Date) as unknown },
        { id: "msg-2", memory_facts_read_at: expect.any(Date) as unknown },
        { id: "run-msg", memory_facts_read_at: expect.any(Date) as unknown },
        { id: "other-ws-msg", memory_facts_read_at: null },
      ]),
    );
  });
});

describe("transferWorkspace, keeping history", () => {
  it("clears every kept Session's memory snapshot so the previous Owner's facts are not reused", async () => {
    await transfer("u-new", true);

    expect(
      await rows(
        `SELECT "id", "memory_snapshot" FROM "agent_session" WHERE "workspace_id" = 'ws-1' ORDER BY "id"`,
      ),
    ).toEqual([
      { id: "chat-done", memory_snapshot: null },
      { id: "chat-run", memory_snapshot: null },
    ]);
    expect(
      await rows(
        `SELECT "memory_snapshot" FROM "agent_session" WHERE "id" = 'chat-2'`,
      ),
    ).toEqual([{ memory_snapshot: "snapshot-2" }]);
  });

  it("keeps the Sessions and Notifications, and their recaps follow their Sessions", async () => {
    await transfer("u-new", true);

    expect(await ids("agent_session")).toEqual([
      "chat-2",
      "chat-done",
      "chat-run",
    ]);
    expect(await ids("trigger_run")).toEqual([
      "run-2",
      "run-done",
      "run-pending",
      "run-running",
    ]);
    expect(
      await rows(
        `SELECT "agent_session_id" FROM "agent_session_recap" ORDER BY "agent_session_id"`,
      ),
    ).toEqual([
      { agent_session_id: "chat-2" },
      { agent_session_id: "chat-done" },
    ]);
    expect(await ids("notification", `"agent_id" IS NOT NULL`)).toEqual([
      "n-1",
      "n-2",
    ]);
  });
});

describe("transferWorkspace, clearing history", () => {
  it("deletes the Sessions, Trigger-run transcripts, their recaps and Notifications", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id")
       VALUES ('del-done', 'ws-1', 'agent-1', 'succeeded', 'chat-done')`,
    );

    await transfer("u-new", false);

    expect(await ids("agent_session")).toEqual(["chat-2"]);
    expect(await ids("trigger_run")).toEqual(["run-2"]);
    expect(
      await rows(
        `SELECT "agent_session_id" FROM "agent_session_recap" ORDER BY "agent_session_id"`,
      ),
    ).toEqual([{ agent_session_id: "chat-2" }]);
    expect(await ids("notification", `"agent_id" IS NOT NULL`)).toEqual([
      "n-2",
    ]);
    const [notice] = (await rows(
      `SELECT "body" FROM "notification" WHERE "workspace_id" = 'ws-1'`,
    )) as { body: string }[];
    expect(notice.body).toContain(
      "Its Sessions, their recaps and its Notifications were cleared",
    );
    expect(notice.body).toContain("User facts were deleted");
    expect(deleteStoredPrefix.mock.calls.map(([p]) => p).sort()).toEqual([
      "org-1/ws-1/chat-done/",
      "org-1/ws-1/chat-run/",
      "org-1/ws-1/del-done/",
    ]);
  });
});
