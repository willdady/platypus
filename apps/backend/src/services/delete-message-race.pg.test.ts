import { afterAll, beforeAll, expect, it, vi } from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";
import { ConflictError } from "../errors.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");

let scratch: ScratchPostgres;
let pool: (typeof import("../index.ts"))["pool"];
let deleteMessage: (typeof import("./agent-session-messages.ts"))["deleteMessage"];
let holder: pg.Client;
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("delete_message_race");
  process.env.DATABASE_URL = scratch.url;
  ({ deleteMessage } = await import("./agent-session-messages.ts"));
  ({ pool } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await holder.end();
  await scratch.drop();
});

it("refuses to delete a message while a turn is part-way through taking the Session", async () => {
  await holder.query(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'OpenAI', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('a1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status")
      VALUES ('s1', 'ws-1', 'a1', 'succeeded');
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES ('s1', 'm1', NULL, 'user', '[]'::jsonb);
  `);
  await holder.query("BEGIN");
  await holder.query(`UPDATE "agent_session" SET "status" = 'running',
    "run_claim" = 'claim-1', "run_heartbeat_at" = now() WHERE "id" = 's1'`);

  const outcome = deleteMessage("s1", "m1").then(
    () => "deleted",
    (error: unknown) => error,
  );
  // why: long enough for an unguarded delete to finish before the claim commits
  await Promise.race([outcome, new Promise((r) => setTimeout(r, 500))]);
  await holder.query("COMMIT");

  expect(await outcome).toBeInstanceOf(ConflictError);
  const { rows } = await holder.query<{ deleted_at: Date | null }>(
    `SELECT "deleted_at" FROM "agent_session_message" WHERE "id" = 'm1'`,
  );
  expect(rows).toEqual([{ deleted_at: null }]);
});
