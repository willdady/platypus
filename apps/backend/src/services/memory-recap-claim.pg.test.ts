import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";

vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type BackendModule = typeof import("../index.ts");
type ClaimService = typeof import("./memory-recap-claim.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let client: pg.Client;
let waitForRecapClaimToEnd: ClaimService["waitForRecapClaimToEnd"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("recap_claim");
  process.env.DATABASE_URL = scratch.url;
  ({ waitForRecapClaimToEnd } = await import("./memory-recap-claim.ts"));
  ({ pool } = await import("../index.ts"));
  client = new pg.Client({ connectionString: scratch.url });
  await client.connect();
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await client.end();
  await scratch.drop();
});

describe("waitForRecapClaimToEnd on real Postgres", () => {
  it("ends as soon as another connection ends the claim", async () => {
    await client.query(`
      DELETE FROM "agent_session";
      DELETE FROM "agent";
      DELETE FROM "provider";
      DELETE FROM "workspace";
      DELETE FROM "organization";
      DELETE FROM "user";
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
        VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
      INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
      INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
        VALUES ('ws-1', 'org-1', 'u1', 'Support');
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', 'responses', 'native', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
      INSERT INTO "agent"
        ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
        VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status",
         "memory_extraction_status", "memory_claim", "memory_claimed_at")
        VALUES ('s1', 'ws-1', 'agent-1', 'succeeded',
                'processing', 'live-claim', now());
    `);

    const startedAt = Date.now();
    const waiting = waitForRecapClaimToEnd("s1");
    setTimeout(() => {
      void client.query(
        `UPDATE "agent_session"
         SET "memory_extraction_status" = 'completed', "memory_claim" = NULL
         WHERE "id" = 's1'`,
      );
    }, 300);

    await waiting;

    expect(Date.now() - startedAt).toBeLessThan(4_000);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
  });
});
