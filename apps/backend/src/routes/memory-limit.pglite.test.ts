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

const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'P1', 'OpenAI', 'k1', '[]', 'model-x'),
             ('p-2', 'org-1', 'P2', 'OpenAI', 'k2', '[]', 'model-x'),
             ('p-shared', 'org-1', 'Shared', 'OpenAI', 'k3', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1'),
             ('att-' || 'p-2' || '-' || 'ws-1', 'ws-1', 'provider', 'p-2');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-1', 'Agent 1', 'Helps', 'model-x', 0);
    INSERT INTO "blueprint" ("id", "organization_id", "name", "memory_extraction_provider_id")
      VALUES ('bp-1', 'org-1', 'Starter', 'p-shared');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = NULL, "context" = NULL
      WHERE "id" = 'ws-1';
    UPDATE "blueprint" SET "memory_extraction_provider_id" = 'p-shared';
  `);
});

const json = (method: string, body: unknown) => ({
  method,
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

const putWorkspace = (body: Record<string, unknown>) =>
  app.request(
    "/organizations/org-1/workspaces/ws-1",
    json("PUT", { name: "Support", ...body }),
  );

type SeedSession = {
  id: string;
  activeAt: number;
  createdAt?: number;
  lastMemoryProcessedAt?: number | null;
};

const seedSession = async (session: SeedSession) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "last_turn_at", "created_at", "last_memory_processed_at")
     VALUES ($1, 'ws-1', 'agent-1', $2, $3, $4)`,
    [
      session.id,
      ago(session.activeAt),
      ago(session.createdAt ?? 50),
      session.lastMemoryProcessedAt == null
        ? null
        : ago(session.lastMemoryProcessedAt),
    ],
  );
};

const seedMessage = async (
  agentSessionId: string,
  id: string,
  createdAt: Date,
) => {
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "role", "parts", "created_at", "memory_excluded")
     VALUES ($1, $2, 'user', '[]', $3, false)`,
    [agentSessionId, id, createdAt],
  );
};

const marks = async () =>
  Object.fromEntries(
    (
      await pg.query<{ id: string; memory_excluded: boolean }>(
        `SELECT "id", "memory_excluded" FROM "agent_session_message"`,
      )
    ).rows.map((row) => [row.id, row.memory_excluded]),
  );

const seedRecentAndOld = async () => {
  await seedSession({ id: "recent", activeAt: 1, createdAt: 10 });
  await seedSession({ id: "old", activeAt: 40, createdAt: 50 });
  await seedMessage("recent", "recent-message", ago(1));
  await seedMessage("old", "old-message", ago(40));
};

describe("Memory limit on routes", () => {
  it("applies the limit when a Workspace update turns Memory on", async () => {
    await seedRecentAndOld();

    const res = await putWorkspace({ memoryExtractionProviderId: "p-1" });

    expect(res.status).toBe(200);
    expect(await marks()).toEqual({
      "recent-message": false,
      "old-message": true,
    });
  });

  it("marks nothing when changing the memory Provider while Memory is on", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = 'p-1' WHERE "id" = 'ws-1'`,
    );
    await seedSession({ id: "old", activeAt: 40 });
    await seedMessage("old", "old-message", ago(40));

    const res = await putWorkspace({ memoryExtractionProviderId: "p-2" });

    expect(res.status).toBe(200);
    expect((await marks())["old-message"]).toBe(false);
  });

  it("leaves messages the job already read unmarked when turning Memory off and on again", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = 'p-1' WHERE "id" = 'ws-1'`,
    );
    await seedSession({
      id: "old",
      activeAt: 40,
      lastMemoryProcessedAt: 10,
    });
    await seedMessage("old", "read", ago(11));
    await seedMessage("old", "unread", ago(9));

    expect(
      (await putWorkspace({ memoryExtractionProviderId: null })).status,
    ).toBe(200);
    expect(
      (await putWorkspace({ memoryExtractionProviderId: "p-1" })).status,
    ).toBe(200);

    expect(await marks()).toEqual({ read: false, unread: true });
  });

  it("applies the limit when a Blueprint turns Memory on", async () => {
    await seedRecentAndOld();

    const res = await app.request(
      "/organizations/org-1/blueprints/bp-1/apply",
      json("POST", { workspaceId: "ws-1" }),
    );

    expect(res.status).toBe(200);
    const { rows } = await pg.query<{ memory_extraction_provider_id: string }>(
      `SELECT "memory_extraction_provider_id" FROM "workspace" WHERE "id" = 'ws-1'`,
    );
    expect(rows).toEqual([{ memory_extraction_provider_id: "p-shared" }]);
    expect(await marks()).toEqual({
      "recent-message": false,
      "old-message": true,
    });
  });
});
