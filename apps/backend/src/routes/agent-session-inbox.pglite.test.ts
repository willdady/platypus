import {
  afterAll,
  afterEach,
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
import {
  mockNoSession,
  mockSession,
  useTempDiskStorage,
} from "../test-utils.ts";
import { getStorage } from "../storage/index.ts";
import { FileValidationError } from "../services/file-gate.ts";
import {
  A2A_AGENT_SESSION_READ_ONLY_MESSAGE,
  DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE,
} from "../services/agent-session-write-guard.ts";

const { holder, mockValidateTurnAttachments, mockCancelRun } = vi.hoisted(
  () => ({
    holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
    mockValidateTurnAttachments: vi.fn().mockResolvedValue(undefined),
    mockCancelRun: vi.fn(),
  }),
);

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../services/turn-execution.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/turn-execution.ts")>()),
  validateTurnAttachments: mockValidateTurnAttachments,
}));

vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: mockCancelRun }));

useTempDiskStorage();

const { default: app } = await import("../server.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const ADMIN = "admin-1";
const AGENT = "agent-1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;
const format = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now()),
             ('${ADMIN}', 'Ada', 'ada@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-owner', '${ORG}', '${OWNER}', 'member'),
             ('m-admin', '${ORG}', '${ADMIN}', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${AGENT}', '${WORKSPACE}', 'p1', 'Agent', 'Helps', 'm', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('tr-1', '${WORKSPACE}', '${AGENT}', 'cron', 'Digest', 'Go', '{}');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  mockValidateTurnAttachments.mockResolvedValue(undefined);
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "trigger_run";
  `);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete process.env.STORAGE_PUBLIC_URL;
});

type SessionOverrides = {
  workspaceId?: string;
  status?: string;
  triggerRunId?: string | null;
  a2aEndpointId?: string | null;
  parentAgentSessionId?: string | null;
  runClaim?: string | null;
  runHeartbeatAt?: Date;
};

const seedSession = async (id: string, over: SessionOverrides = {}) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "trigger_run_id",
        "a2a_endpoint_id", "parent_agent_session_id", "run_claim", "run_heartbeat_at")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      over.workspaceId ?? WORKSPACE,
      AGENT,
      over.status ?? "running",
      over.triggerRunId ?? null,
      over.a2aEndpointId ?? null,
      over.parentAgentSessionId ?? null,
      over.runClaim ?? null,
      over.runHeartbeatAt ?? new Date(),
    ],
  );
};

const seedEntry = async (
  sessionId: string,
  id: string,
  over: {
    position?: number;
    delivery?: "steer" | "queue";
    parts?: unknown[];
    state?: string;
    takenBy?: string | null;
    updatedAt?: Date;
  } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session_inbox"
       ("agent_session_id", "id", "position", "kind", "delivery", "parts",
        "state", "taken_by", "updated_at")
     VALUES ($1, $2, $3, 'user', $4, $5::jsonb, $6, $7, $8)`,
    [
      sessionId,
      id,
      over.position ?? 1,
      over.delivery ?? "queue",
      JSON.stringify(over.parts ?? [{ type: "text", text: id }]),
      over.state ?? "waiting",
      over.takenBy ?? null,
      over.updatedAt ?? new Date(),
    ],
  );
};

const asOwner = () =>
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });

const postEntry = (sessionId: string, body: unknown) =>
  app.request(`${BASE}/${sessionId}/inbox`, format(body));

const textEntry = (id: string, text = id) => ({
  id,
  parts: [{ type: "text", text }],
  delivery: "queue",
});

describe("Session Inbox routes", () => {
  it("needs authentication", async () => {
    await seedSession("own-1");
    mockNoSession();
    const res = await app.request(`${BASE}/own-1/inbox`);
    expect(res.status).toBe(401);
  });

  it("follows the Session read rule for GET and refuses writes to an Org Admin", async () => {
    await seedSession("own-1");
    await seedEntry("own-1", "entry-1");
    mockSession({
      id: ADMIN,
      name: "Ada",
      email: "ada@example.com",
      role: "user",
    });

    const list = await app.request(`${BASE}/own-1/inbox`);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      results: [{ id: "entry-1", state: "waiting" }],
    });

    const create = await postEntry("own-1", textEntry("new-1"));
    expect(create.status).toBe(403);
    expect(await create.json()).toEqual({
      error: "Only the workspace owner can perform this action",
    });

    const patch = await app.request(`${BASE}/own-1/inbox/entry-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivery: "steer" }),
    });
    expect(patch.status).toBe(403);

    const remove = await app.request(`${BASE}/own-1/inbox/entry-1`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(403);
  });

  it("returns not found for a Session that does not exist yet", async () => {
    asOwner();

    expect((await app.request(`${BASE}/missing/inbox`)).status).toBe(404);
    expect((await postEntry("missing", textEntry("entry-1"))).status).toBe(404);
    expect(
      (
        await app.request(`${BASE}/missing/inbox/entry-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ delivery: "steer" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`${BASE}/missing/inbox/entry-1`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);
  });

  describe("writes to Sessions whose Inbox is not the User's", () => {
    const cases = [
      ["delegated", DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE],
      ["a2a", A2A_AGENT_SESSION_READ_ONLY_MESSAGE],
      ["trigger", "A Trigger run's Session is read-only"],
    ] as const;

    it.each(cases)(
      "refuses every write to a %s Session",
      async (kind, message) => {
        asOwner();
        if (kind === "delegated") {
          await seedSession("own-parent", { status: "succeeded" });
          await seedSession("target", {
            status: "succeeded",
            parentAgentSessionId: "own-parent",
          });
        } else if (kind === "a2a") {
          await seedSession("target", {
            status: "succeeded",
            a2aEndpointId: "ep-1",
          });
        } else {
          await pg.query(
            `INSERT INTO "trigger_run" ("id", "trigger_id", "status")
           VALUES ('run-1', 'tr-1', 'running')`,
          );
          await seedSession("target", {
            status: "succeeded",
            triggerRunId: "run-1",
          });
        }
        await seedEntry("target", "entry-1");

        const list = await app.request(`${BASE}/target/inbox`);
        expect(list.status).toBe(200);
        // why: a delegated Session's own requests are shown, read-only
        expect(await list.json()).toEqual({
          results:
            kind === "delegated"
              ? [expect.objectContaining({ id: "entry-1" })]
              : [],
        });

        const create = await postEntry("target", textEntry("new-1"));
        expect(create.status).toBe(409);
        expect(await create.json()).toEqual({ error: message });

        const patch = await app.request(`${BASE}/target/inbox/entry-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ delivery: "steer" }),
        });
        expect(patch.status).toBe(409);
        expect(await patch.json()).toEqual({ error: message });

        const remove = await app.request(`${BASE}/target/inbox/entry-1`, {
          method: "DELETE",
        });
        expect(remove.status).toBe(409);
        expect(await remove.json()).toEqual({ error: message });
      },
    );

    it.each(cases)(
      "leaves the %s Session's cancel response without returned entries",
      async (kind) => {
        asOwner();
        if (kind === "delegated") {
          await seedSession("own-parent", { status: "succeeded" });
          await seedSession("target", {
            status: "running",
            parentAgentSessionId: "own-parent",
          });
        } else if (kind === "a2a") {
          await seedSession("target", {
            status: "running",
            a2aEndpointId: "ep-1",
          });
        } else {
          await pg.query(
            `INSERT INTO "trigger_run" ("id", "trigger_id", "status")
           VALUES ('run-1', 'tr-1', 'running')`,
          );
          await seedSession("target", {
            status: "running",
            triggerRunId: "run-1",
          });
        }
        await seedEntry("target", "entry-1");

        const res = await app.request(`${BASE}/target/cancel`, {
          method: "POST",
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Cancellation requested" });
        expect(mockCancelRun).toHaveBeenCalledWith("target", {
          workspaceId: WORKSPACE,
        });
        const row = await pg.query<{ state: string }>(
          `SELECT "state" FROM "agent_session_inbox"
         WHERE "agent_session_id" = 'target' AND "id" = 'entry-1'`,
        );
        expect(row.rows).toEqual([
          { state: kind === "delegated" ? "removed" : "waiting" },
        ]);
      },
    );
  });

  it("adds, lists in steer-then-position order, edits and removes waiting entries", async () => {
    asOwner();
    await seedSession("own-1");

    const first = await postEntry("own-1", textEntry("queue-1", "first"));
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      id: "queue-1",
      agentSessionId: "own-1",
      position: 1,
      kind: "user",
      delivery: "queue",
      state: "waiting",
      parts: [{ type: "text", text: "first" }],
    });

    const duplicate = await postEntry("own-1", {
      id: "queue-1",
      parts: [{ type: "text", text: "changed" }],
      delivery: "steer",
    });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({
      id: "queue-1",
      delivery: "queue",
      parts: [{ type: "text", text: "first" }],
    });

    const second = await postEntry("own-1", {
      ...textEntry("steer-1", "second"),
      delivery: "steer",
    });
    expect(second.status).toBe(201);

    const list = await app.request(`${BASE}/own-1/inbox`);
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      results: Array<{ id: string; parts: unknown[] }>;
    };
    expect(body.results.map(({ id }) => id)).toEqual(["steer-1", "queue-1"]);
    expect(body.results[0]?.parts).toEqual([{ type: "text", text: "second" }]);

    const patch = await app.request(`${BASE}/own-1/inbox/queue-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parts: [{ type: "text", text: "edited" }],
        delivery: "steer",
      }),
    });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toMatchObject({
      id: "queue-1",
      delivery: "steer",
      parts: [{ type: "text", text: "edited" }],
    });

    const remove = await app.request(`${BASE}/own-1/inbox/queue-1`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(200);
    expect(await remove.json()).toEqual({ message: "Inbox entry removed" });

    const after = await app.request(`${BASE}/own-1/inbox`);
    expect(
      ((await after.json()) as { results: unknown[] }).results,
    ).toHaveLength(1);

    const patchRemoved = await app.request(`${BASE}/own-1/inbox/queue-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivery: "queue" }),
    });
    expect(patchRemoved.status).toBe(409);
    expect(await patchRemoved.json()).toEqual({
      error: "This Inbox entry is no longer waiting",
    });
    const removeRemoved = await app.request(`${BASE}/own-1/inbox/queue-1`, {
      method: "DELETE",
    });
    expect(removeRemoved.status).toBe(409);
  });

  it("refuses an id already used by a message, but returns a saved entry with that id", async () => {
    asOwner();
    await seedSession("own-1");
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ('own-1', 'used-by-message', NULL, 'user', '[{"type":"text","text":"hi"}]'::jsonb)`,
    );

    const conflict = await postEntry("own-1", textEntry("used-by-message"));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: "A message with this id already exists in this Session",
    });
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session_inbox"
           WHERE "agent_session_id" = 'own-1' AND "id" = 'used-by-message'`,
        )
      ).rows,
    ).toEqual([]);

    await seedEntry("own-1", "delivered-1", { state: "delivered" });
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ('own-1', 'delivered-1', NULL, 'user', '[{"type":"text","text":"hi"}]'::jsonb)`,
    );
    const duplicate = await postEntry("own-1", {
      ...textEntry("delivered-1", "changed"),
      delivery: "steer",
    });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({
      id: "delivered-1",
      state: "delivered",
      delivery: "queue",
      parts: [{ type: "text", text: "delivered-1" }],
    });
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session_inbox" WHERE "agent_session_id" = 'own-1'`,
        )
      ).rows,
    ).toHaveLength(1);
  });

  it("refuses a removed entry's id with 409", async () => {
    asOwner();
    await seedSession("own-1");
    await seedEntry("own-1", "removed-1", {
      state: "removed",
      parts: [{ type: "text", text: "old" }],
    });

    const conflict = await postEntry("own-1", textEntry("removed-1", "new"));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: "This Inbox entry was removed",
    });
    const removedRow = await pg.query<{ state: string; parts: unknown }>(
      `SELECT "state", "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'removed-1'`,
    );
    expect(removedRow.rows).toEqual([
      { state: "removed", parts: [{ type: "text", text: "old" }] },
    ]);
  });

  it("returns a waiting entry with the same id unchanged", async () => {
    asOwner();
    await seedSession("own-1");
    await seedEntry("own-1", "waiting-1", {
      position: 2,
      parts: [{ type: "text", text: "saved" }],
    });

    const duplicate = await postEntry("own-1", {
      ...textEntry("waiting-1", "changed"),
      delivery: "steer",
    });

    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({
      id: "waiting-1",
      state: "waiting",
      delivery: "queue",
      parts: [{ type: "text", text: "saved" }],
    });
  });

  it("lists waiting task results beside waiting user entries", async () => {
    asOwner();
    await seedSession("own-1", { status: "succeeded" });
    await seedSession("child-1", {
      status: "succeeded",
      parentAgentSessionId: "own-1",
    });
    await seedEntry("own-1", "user-1", { position: 1 });
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts",
          "state", "task_agent_session_id", "task_outcome")
       VALUES ('own-1', 'task-1', 2, 'task_result', NULL,
               '[{"type":"text","text":"task result"}]'::jsonb,
               'waiting', 'child-1', 'succeeded')`,
    );

    const list = await app.request(`${BASE}/own-1/inbox`);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      results: [
        { id: "user-1", kind: "user", state: "waiting" },
        {
          id: "task-1",
          kind: "task_result",
          state: "waiting",
          taskAgentSessionId: "child-1",
          taskOutcome: "succeeded",
        },
      ],
    });
  });

  it("answers not found when editing or removing a task result", async () => {
    asOwner();
    await seedSession("own-1", { status: "succeeded" });
    await seedSession("child-1", {
      status: "succeeded",
      parentAgentSessionId: "own-1",
    });
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts",
          "state", "task_agent_session_id", "task_outcome")
       VALUES ('own-1', 'task-1', 1, 'task_result', NULL,
               '[{"type":"text","text":"task result"}]'::jsonb,
               'waiting', 'child-1', 'succeeded')`,
    );

    const patch = await app.request(`${BASE}/own-1/inbox/task-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parts: [{ type: "text", text: "edited" }],
      }),
    });
    expect(patch.status).toBe(404);
    expect(await patch.json()).toEqual({ error: "Inbox entry not found" });

    const remove = await app.request(`${BASE}/own-1/inbox/task-1`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(404);
    expect(await remove.json()).toEqual({ error: "Inbox entry not found" });

    const row = await pg.query<{ parts: unknown; state: string }>(
      `SELECT "parts", "state" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'task-1'`,
    );
    expect(row.rows).toEqual([
      {
        parts: [{ type: "text", text: "task result" }],
        state: "waiting",
      },
    ]);
  });

  it("refuses edits and removal of delivered and taken entries", async () => {
    asOwner();
    await seedSession("own-1", { runClaim: "claim-1" });
    await seedEntry("own-1", "delivered-1", { state: "delivered" });
    await seedEntry("own-1", "taken-1", {
      position: 2,
      takenBy: "claim-1",
    });
    await seedEntry("own-1", "stale-taken-1", {
      position: 3,
      takenBy: "old-claim",
    });

    for (const id of ["delivered-1", "taken-1"]) {
      const patch = await app.request(`${BASE}/own-1/inbox/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delivery: "steer" }),
      });
      expect(patch.status, id).toBe(409);
      const remove = await app.request(`${BASE}/own-1/inbox/${id}`, {
        method: "DELETE",
      });
      expect(remove.status, id).toBe(409);
    }

    const stale = await app.request(`${BASE}/own-1/inbox/stale-taken-1`, {
      method: "DELETE",
    });
    expect(stale.status).toBe(200);
  });

  it("validates parts before saving and refuses files the model cannot accept", async () => {
    asOwner();
    await seedSession("own-1");

    expect(
      (
        await postEntry("own-1", {
          id: "bad-1",
          parts: [{ type: "bogus" }],
          delivery: "queue",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postEntry("own-1", {
          id: "bad-2",
          parts: [{ type: "text", text: "x" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(`${BASE}/own-1/inbox/bad-2`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    mockValidateTurnAttachments.mockRejectedValue(
      new FileValidationError([{ file: "scan.pdf", reason: "unextractable" }]),
    );
    const refused = await postEntry("own-1", {
      id: "file-1",
      parts: [
        {
          type: "file",
          mediaType: "application/pdf",
          filename: "scan.pdf",
          url: "data:application/pdf;base64,AAAA",
        },
      ],
      delivery: "queue",
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ files: ["scan.pdf"] });
    expect(mockValidateTurnAttachments).toHaveBeenCalledWith(
      expect.objectContaining({
        request: { agentId: AGENT },
        orgId: ORG,
        workspaceId: WORKSPACE,
      }),
      expect.anything(),
    );
    const rows = await pg.query(`SELECT * FROM "agent_session_inbox"`);
    expect(rows.rows).toHaveLength(0);
  });

  it("stores files and keeps or deletes them as entries reference them", async () => {
    asOwner();
    await seedSession("own-1");
    const filePart = (content: string) => ({
      type: "file",
      mediaType: "text/plain",
      filename: "note.txt",
      url: `data:text/plain;base64,${Buffer.from(content).toString("base64")}`,
    });

    const created = await postEntry("own-1", {
      id: "with-file",
      parts: [{ type: "text", text: "see file" }, filePart("hello")],
      delivery: "queue",
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      parts: Array<{ type: string; url?: string }>;
    };
    const servedUrl = createdBody.parts[1]?.url ?? "";
    expect(servedUrl).toContain("/files/");
    expect(servedUrl).not.toContain("storage://");

    const storedRow = await pg.query<{ parts: Array<{ url?: string }> }>(
      `SELECT "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'with-file'`,
    );
    const storedUrl = storedRow.rows[0]?.parts[1]?.url ?? "";
    expect(storedUrl).toMatch(/^storage:\/\//);
    const key = storedUrl.slice("storage://".length);
    expect(await getStorage().get(key)).not.toBeNull();

    // why: resending the same data URL keeps the same stored file
    const retained = await app.request(`${BASE}/own-1/inbox/with-file`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parts: [{ type: "text", text: "updated" }, filePart("hello")],
      }),
    });
    expect(retained.status).toBe(200);
    expect(await getStorage().get(key)).not.toBeNull();

    // why: replacing the file deletes the old stored bytes
    const replaced = await app.request(`${BASE}/own-1/inbox/with-file`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parts: [{ type: "text", text: "replaced" }, filePart("other")],
      }),
    });
    expect(replaced.status).toBe(200);
    expect(await getStorage().get(key)).toBeNull();
    const replacedRow = await pg.query<{ parts: Array<{ url?: string }> }>(
      `SELECT "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'with-file'`,
    );
    const newKey = (replacedRow.rows[0]?.parts[1]?.url ?? "").slice(
      "storage://".length,
    );
    expect(await getStorage().get(newKey)).not.toBeNull();

    // why: removing the entry deletes its file
    const removed = await app.request(`${BASE}/own-1/inbox/with-file`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect(await getStorage().get(newKey)).toBeNull();
  });

  it.each([
    ["without STORAGE_PUBLIC_URL", undefined],
    ["with STORAGE_PUBLIC_URL", "https://cdn.example.com"],
  ])(
    "keeps the stored file reference after a text-only edit %s",
    async (_, publicUrl) => {
      if (publicUrl) vi.stubEnv("STORAGE_PUBLIC_URL", publicUrl);
      asOwner();
      await seedSession("own-1");
      const created = await postEntry("own-1", {
        id: "text-edit",
        parts: [
          { type: "text", text: "before" },
          {
            type: "file",
            mediaType: "text/plain",
            filename: "note.txt",
            url: `data:text/plain;base64,${Buffer.from("keep me").toString("base64")}`,
          },
        ],
        delivery: "queue",
      });
      expect(created.status).toBe(201);
      const served = (await created.json()) as {
        parts: Array<{ type: string; url?: string }>;
      };
      const servedUrl = served.parts[1]?.url ?? "";
      if (publicUrl) {
        expect(servedUrl).toContain(`${publicUrl}/`);
      } else {
        expect(servedUrl).toContain("/files/");
      }
      expect(servedUrl).not.toContain("storage://");

      const beforeRow = await pg.query<{ parts: Array<{ url?: string }> }>(
        `SELECT "parts" FROM "agent_session_inbox"
         WHERE "agent_session_id" = 'own-1' AND "id" = 'text-edit'`,
      );
      const storedUrl = beforeRow.rows[0]?.parts[1]?.url ?? "";
      expect(storedUrl).toMatch(/^storage:\/\//);
      const key = storedUrl.slice("storage://".length);
      expect(await getStorage().get(key)).not.toBeNull();

      const edited = await app.request(`${BASE}/own-1/inbox/text-edit`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parts: [
            { type: "text", text: "after" },
            {
              type: "file",
              mediaType: "text/plain",
              filename: "note.txt",
              url: servedUrl,
            },
          ],
        }),
      });
      expect(edited.status).toBe(200);
      const afterRow = await pg.query<{
        parts: Array<{ type: string; url?: string }>;
      }>(
        `SELECT "parts" FROM "agent_session_inbox"
         WHERE "agent_session_id" = 'own-1' AND "id" = 'text-edit'`,
      );
      expect(afterRow.rows[0]?.parts).toEqual([
        { type: "text", text: "after" },
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          url: storedUrl,
        },
      ]);
      expect(await getStorage().get(key)).not.toBeNull();
    },
  );

  it("leaves a file URL outside the Session's storage prefix as it is", async () => {
    asOwner();
    await seedSession("own-1");
    const externalUrl = "https://example.com/other.pdf";
    const created = await postEntry("own-1", {
      id: "external-file",
      parts: [
        {
          type: "file",
          mediaType: "application/pdf",
          filename: "other.pdf",
          url: externalUrl,
        },
      ],
      delivery: "queue",
    });
    expect(created.status).toBe(201);
    const row = await pg.query<{ parts: Array<{ url?: string }> }>(
      `SELECT "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'external-file'`,
    );
    expect(row.rows[0]?.parts[0]?.url).toBe(externalUrl);
  });

  it("keeps a removed entry's file when a message still uses it", async () => {
    asOwner();
    await seedSession("own-1");
    const created = await postEntry("own-1", {
      id: "with-file",
      parts: [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          url: `data:text/plain;base64,${Buffer.from("keep me").toString("base64")}`,
        },
      ],
      delivery: "queue",
    });
    expect(created.status).toBe(201);
    const row = await pg.query<{ parts: Array<{ url?: string }> }>(
      `SELECT "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'with-file'`,
    );
    const storedUrl = row.rows[0]?.parts[0]?.url ?? "";
    const key = storedUrl.slice("storage://".length);
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ('own-1', 'm1', NULL, 'user', $1::jsonb)`,
      [
        JSON.stringify([
          { type: "file", mediaType: "text/plain", url: storedUrl },
        ]),
      ],
    );

    const removed = await app.request(`${BASE}/own-1/inbox/with-file`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect(await getStorage().get(key)).not.toBeNull();
  });

  it("keeps a Stop-returned entry's file when another entry is later removed", async () => {
    asOwner();
    await seedSession("own-1");
    const created = await postEntry("own-1", {
      id: "stopped",
      parts: [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          url: `data:text/plain;base64,${Buffer.from("keep me").toString("base64")}`,
        },
      ],
      delivery: "queue",
    });
    expect(created.status).toBe(201);
    const row = await pg.query<{ parts: Array<{ url?: string }> }>(
      `SELECT "parts" FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'own-1' AND "id" = 'stopped'`,
    );
    const storedUrl = row.rows[0]?.parts[0]?.url ?? "";
    const key = storedUrl.slice("storage://".length);

    const stop = await app.request(`${BASE}/own-1/cancel`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect(await getStorage().get(key)).not.toBeNull();

    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ('own-1', 'other', 2, 'user', 'queue', $1::jsonb, 'waiting')`,
      [
        JSON.stringify([
          { type: "file", mediaType: "text/plain", url: storedUrl },
        ]),
      ],
    );
    const removed = await app.request(`${BASE}/own-1/inbox/other`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect(await getStorage().get(key)).not.toBeNull();
  });

  it("Stop returns waiting entries in order with parts and files, removes them, and keeps their files", async () => {
    asOwner();
    await seedSession("own-1", { runClaim: "claim-1" });
    await seedEntry("own-1", "queue-1", {
      position: 1,
      delivery: "queue",
      parts: [{ type: "text", text: "queued" }],
    });
    await seedEntry("own-1", "steer-1", {
      position: 2,
      delivery: "steer",
      parts: [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          url: "storage://org-1/ws-1/own-1/steer-1/0-aaaaaaaa.txt",
        },
      ],
    });
    await seedEntry("own-1", "taken-1", {
      position: 3,
      delivery: "steer",
      takenBy: "claim-1",
    });
    await seedEntry("own-1", "already-delivered", {
      position: 4,
      state: "delivered",
    });

    const res = await app.request(`${BASE}/own-1/cancel`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      message: string;
      returned: Array<{ id: string; parts: unknown[] }>;
    };
    expect(body.message).toBe("Cancellation requested");
    expect(body.returned.map(({ id }) => id)).toEqual([
      "steer-1",
      "taken-1",
      "queue-1",
    ]);
    expect(body.returned[2]?.parts).toEqual([{ type: "text", text: "queued" }]);
    expect(body.returned[0]?.parts[0]).toMatchObject({
      type: "file",
      url: expect.stringContaining("/files/") as unknown,
    });
    expect(mockCancelRun).toHaveBeenCalledWith("own-1", {
      workspaceId: WORKSPACE,
    });

    const states = await pg.query<{ id: string; state: string }>(
      `SELECT "id", "state" FROM "agent_session_inbox" ORDER BY "id"`,
    );
    expect(states.rows).toEqual([
      { id: "already-delivered", state: "delivered" },
      { id: "queue-1", state: "removed" },
      { id: "steer-1", state: "removed" },
      { id: "taken-1", state: "removed" },
    ]);
  });
});
