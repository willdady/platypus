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

const baseUrl = "/organizations/org-1/workspaces/ws-1/sessions";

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
      VALUES ('p-1', 'org-1', 'P1', 'OpenAI', 'k1', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-1', 'Agent 1', 'Helps', 'model-x', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`
    DELETE FROM "agent_session";
  `);
});

describe("GET Session recap", () => {
  it("returns the stored recap on one Session and leaves it out of the list", async () => {
    await pg.exec(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('with-recap', 'ws-1', 'agent-1'),
               ('without-recap', 'ws-1', 'agent-1');
      INSERT INTO "agent_session_recap"
        ("agent_session_id", "recap", "covered_messages", "updated_at")
        VALUES ('with-recap', E'First line\\nSecond line', '[]', '2026-03-01 12:00:00'::timestamp);
    `);

    const withRecap = await app.request(`${baseUrl}/with-recap`);
    expect(withRecap.status).toBe(200);
    const withRecapBody = (await withRecap.json()) as {
      recap: { text: string; updatedAt: string } | null;
    };
    expect(withRecapBody.recap).toMatchObject({
      text: "First line\nSecond line",
    });
    expect(Number.isNaN(Date.parse(withRecapBody.recap!.updatedAt))).toBe(
      false,
    );

    const withoutRecap = await app.request(`${baseUrl}/without-recap`);
    expect(withoutRecap.status).toBe(200);
    expect(await withoutRecap.json()).toMatchObject({ recap: null });

    const list = await app.request(baseUrl);
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      results: Record<string, unknown>[];
    };
    expect(listBody.results).toHaveLength(2);
    for (const item of listBody.results) {
      expect(item).not.toHaveProperty("recap");
    }
  });
});
