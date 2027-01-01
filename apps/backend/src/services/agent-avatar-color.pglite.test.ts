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

const { archiveAgent, clearAgentAvatar, createAgent, leastUsedAvatarColor } =
  await import("./agent.ts");
const { promoteScoped } = await import("./promote.ts");

let pg: PGlite;
let database: ReturnType<typeof drizzle>;

const orgId = "org-1";
const workspaceId = "ws-1";
const ctx = { orgId, workspaceId };

const createFields = (name: string) => ({
  name,
  description: "Helps",
  providerId: "p1",
  modelId: "m",
  search: false,
});

const create = async (name: string) => {
  const result = await createAgent(ctx, createFields(name));
  if ("error" in result) throw new Error(result.error);
  return result.row;
};

beforeAll(async () => {
  pg = await migratedPglite();
  database = drizzle(pg);
  holder.db = database;
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[{"id":"m","passthroughFileTypes":[]}]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-p1', 'ws-1', 'provider', 'p1');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent";
    DELETE FROM "attachment" WHERE "resource_type" = 'agent';
  `);
});

describe("Agent avatar colours on PostgreSQL", () => {
  it("gives the first twelve Agents twelve different colours, and the thirteenth the lowest repeated", async () => {
    const colors: number[] = [];
    for (let i = 0; i < 13; i++) {
      colors.push((await create(`Agent ${i}`)).avatarColor);
    }

    expect(colors).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0]);
  });

  it("avoids the colour of a Shared Agent attached to the Workspace", async () => {
    await pg.exec(`
      INSERT INTO "agent" ("id", "organization_id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
        VALUES ('shared-attached', 'org-1', NULL, 'p1', 'Attached', 'Helps', 'm', 0),
               ('shared-unattached', 'org-1', NULL, 'p1', 'Unattached', 'Helps', 'm', 1);
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att-shared', 'ws-1', 'agent', 'shared-attached');
    `);

    expect((await create("Local")).avatarColor).toBe(1);
  });

  it("frees an archived Agent's colour again", async () => {
    const first = await create("First");
    const second = await create("Second");
    expect([first.avatarColor, second.avatarColor]).toEqual([0, 1]);

    await archiveAgent({ kind: "workspace", ctx }, first.id);

    expect((await create("Third")).avatarColor).toBe(0);
  });

  it("keeps its colour when its picture is removed", async () => {
    const agent = await create("Pictured");
    await pg.query(
      `UPDATE "agent" SET "avatar_key" = 'agents/pictured/avatar.webp' WHERE "id" = $1`,
      [agent.id],
    );

    const cleared = await clearAgentAvatar(
      { kind: "workspace", ctx },
      agent.id,
    );

    expect(cleared.avatarKey).toBeNull();
    expect(cleared.avatarColor).toBe(agent.avatarColor);
  });

  it("keeps its colour when promoted to a Shared Agent", async () => {
    const agent = await create("Promoted");
    expect(agent.avatarColor).toBe(0);

    const outcome = await promoteScoped(database as never, {
      type: "agent",
      id: agent.id,
      orgId,
      workspaceId,
    });

    expect(outcome).toMatchObject({ ok: true, row: { avatarColor: 0 } });
  });

  it("counts only Shared Agents when choosing for a Shared Agent", async () => {
    await pg.exec(`
      INSERT INTO "agent" ("id", "organization_id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
        VALUES ('shared-0', 'org-1', NULL, 'p1', 'Shared 0', 'Helps', 'm', 0),
               ('shared-1', 'org-1', NULL, 'p1', 'Shared 1', 'Helps', 'm', 1),
               ('local-2', NULL, 'ws-1', 'p1', 'Local 2', 'Helps', 'm', 2);
    `);

    expect(
      await leastUsedAvatarColor(database as never, {
        kind: "organization",
        orgId,
      }),
    ).toBe(2);
  });
});
