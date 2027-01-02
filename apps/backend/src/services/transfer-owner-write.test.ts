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
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import { NotFoundError } from "../errors.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { transferWorkspace } = await import("./workspace-transfer.ts");
const { createTrigger, regenerateTriggerToken, updateTrigger } =
  await import("./trigger.ts");
const { createA2aEndpoint, createA2aToken, updateA2aEndpoint } =
  await import("./a2a-endpoint.ts");
const { regenerateA2aToken } = await import("./a2a-token.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`TRUNCATE "user", "organization" CASCADE;`);
  await seedA2aWorkspace(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u2', 'Nina', 'nina@example.com', true, now(), now());
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role") VALUES
      ('m1', 'org-1', 'u1', 'member'), ('m2', 'org-1', 'u2', 'member');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "enabled") VALUES
      ('t-event', 'ws-1', 'agent-1', 'event', 'E', 'Go', '{"events":["card.created"]}', true),
      ('t-inbound', 'ws-1', 'agent-1', 'inbound', 'I', 'Go', '{"inputs":[],"tokenExpiryDays":30}', true);
    INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description", "enabled")
      VALUES ('ep-1', 'ws-1', 'agent-1', 'Helper', 'Helps', false);
  `);
});

// why: the scope a route built before the request's body arrived
const ctx = { orgId: "org-1", workspaceId: "ws-1", ownerId: "u1" };
const inUi = { allowInbound: true };
const newTrigger = {
  agentId: "agent-1",
  type: "event" as const,
  name: "Late",
  instruction: "Go",
  enabled: true,
  maxRunsToKeep: 5,
  includeMemories: false,
  extractMemories: false,
  config: { events: ["card.created" as const] },
};

const writes: [string, () => Promise<unknown>][] = [
  ["creates a Trigger", () => createTrigger(ctx, newTrigger, inUi)],
  [
    "turns a Trigger on",
    () => updateTrigger(ctx, "t-event", { enabled: true }, inUi),
  ],
  [
    "issues an Inbound Trigger token",
    () => regenerateTriggerToken(ctx, "t-inbound"),
  ],
  [
    "creates an A2A endpoint",
    () =>
      createA2aEndpoint(ctx, {
        agentId: "agent-1",
        enabled: true,
        search: false,
        includeMemories: false,
        extractMemories: false,
      }),
  ],
  [
    "turns an A2A endpoint on",
    () => updateA2aEndpoint(ctx, "ep-1", { enabled: true }),
  ],
  [
    "issues an A2A token",
    () => createA2aToken(ctx, "ep-1", { name: "Late", expiryDays: 30 }),
  ],
];

const live = async () =>
  (
    await pg.query(`
      SELECT "id" FROM "trigger" WHERE "enabled" OR "token_hash" IS NOT NULL
      UNION ALL SELECT "id" FROM "a2a_endpoint" WHERE "enabled"
      UNION ALL SELECT "id" FROM "a2a_token"`)
  ).rows;

describe("an Owner's write that lands after their Workspace was transferred", () => {
  it.each(writes)("is refused when it %s", async (_name, write) => {
    await transferWorkspace({
      orgId: "org-1",
      workspaceId: "ws-1",
      newOwnerId: "u2",
      keepHistory: true,
      transferredBy: "Ada",
    });

    await expect(write()).rejects.toThrow(NotFoundError);
    expect(await live()).toEqual([]);
  });

  it("is refused when it regenerates an A2A token", async () => {
    await pg.exec(`
      UPDATE "workspace" SET "owner_id" = 'u2';
      INSERT INTO "a2a_token" ("id", "endpoint_id", "name", "token_hash", "token_created_at", "token_expires_at")
        VALUES ('tok-1', 'ep-1', 'New', 'h', now(), now() + interval '30 days');
    `);

    await expect(regenerateA2aToken(ctx, "ep-1", "tok-1")).rejects.toThrow(
      NotFoundError,
    );
    expect(
      (await pg.query(`SELECT "token_hash" FROM "a2a_token"`)).rows,
    ).toEqual([{ token_hash: "h" }]);
  });

  it.each(writes)("lands while they still own it: %s", async (_name, write) => {
    await expect(write()).resolves.toBeDefined();
  });
});
