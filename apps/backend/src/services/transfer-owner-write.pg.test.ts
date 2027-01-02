import { afterAll, beforeAll, expect, it, vi } from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

let scratch: ScratchPostgres;
let pool: (typeof import("../index.ts"))["pool"];
let createA2aToken: (typeof import("./a2a-endpoint.ts"))["createA2aToken"];
let holder: pg.Client;
let watcher: pg.Client;
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("transfer_owner_write");
  process.env.DATABASE_URL = scratch.url;
  ({ createA2aToken } = await import("./a2a-endpoint.ts"));
  ({ pool } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  await holder.query(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at") VALUES
      ('u1', 'Jane', 'jane@example.com', true, now(), now()),
      ('u2', 'Nina', 'nina@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description")
      VALUES ('ep-1', 'ws-1', 'agent-1', 'Helper', 'Helps');
  `);
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await holder.end();
  await watcher.end();
  await scratch.drop();
});

it("makes an Owner's write wait for a transfer in progress, then refuses it", async () => {
  await holder.query("BEGIN");
  await holder.query(
    `UPDATE "workspace" SET "owner_id" = 'u2' WHERE "id" = 'ws-1'`,
  );
  const writing = createA2aToken(
    { orgId: "org-1", workspaceId: "ws-1", ownerId: "u1" },
    "ep-1",
    { name: "Late", expiryDays: 30 },
  );
  writing.catch(() => {});
  try {
    await vi.waitFor(async () => {
      const { rows } = await watcher.query(
        `SELECT 1 FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      expect(rows).toHaveLength(1);
    });
    await holder.query("COMMIT");
    await expect(writing).rejects.toThrow("Workspace not found");
  } finally {
    await holder.query("ROLLBACK");
  }

  const { rows } = await watcher.query(`SELECT "id" FROM "a2a_token"`);
  expect(rows).toEqual([]);
});
