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
import { mockLogger } from "../test-setup.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

import type { Executor } from "../index.ts";
import {
  AGENTLESS_CHATS_UPGRADE_DOCS_URL,
  countAffectedChats,
  isAffectedChat,
  warnAboutAffectedChats,
} from "./agentless-chats.ts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`
    DELETE FROM "chat";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "banned", "created_at", "updated_at")
      VALUES ('u1', 'User', 'u1@example.com', true, false, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name", "provider_self_management", "mcp_self_management")
      VALUES ('ws-1', 'org-1', 'u1', 'Support', true, true);
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "task_model_id", "memory_extraction_model_id", "modelIds")
      VALUES ('p-1', 'ws-1', 'P', 'openai', 'k', 'm', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES
        ('agent-ws', 'ws-1', null, 'p-1', 'Workspace Agent', 'Helps', 'm'),
        ('agent-shared', null, 'org-1', 'p-1', 'Shared Agent', 'Helps', 'm');
    INSERT INTO "chat" ("id", "workspace_id", "title", "agent_id")
      VALUES
        ('chat-none', 'ws-1', 'No Agent', null),
        ('chat-deleted', 'ws-1', 'Deleted Agent', 'gone'),
        ('chat-ws', 'ws-1', 'Workspace Agent', 'agent-ws'),
        ('chat-shared-detached', 'ws-1', 'Detached Shared Agent', 'agent-shared');
  `);
});

describe("agentless Chats", () => {
  it("counts only Chats with no Agent or a deleted Agent on the migrated schema", async () => {
    await expect(countAffectedChats()).resolves.toBe(2);
  });

  it("keeps a Chat whose Shared Agent is only detached from the Workspace", async () => {
    await expect(
      isAffectedChat(holder.db! as unknown as Executor, {
        agentId: "agent-shared",
      }),
    ).resolves.toBe(false);
    await expect(
      isAffectedChat(holder.db! as unknown as Executor, {
        agentId: "agent-ws",
      }),
    ).resolves.toBe(false);
    await expect(
      isAffectedChat(holder.db! as unknown as Executor, { agentId: "gone" }),
    ).resolves.toBe(true);
    await expect(
      isAffectedChat(holder.db! as unknown as Executor, { agentId: null }),
    ).resolves.toBe(true);
  });

  it("logs one startup warning with the count and a docs pointer", async () => {
    await warnAboutAffectedChats();

    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      { affectedChats: 2 },
      expect.stringContaining(AGENTLESS_CHATS_UPGRADE_DOCS_URL),
    );
  });

  it("logs nothing when there are no affected Chats", async () => {
    await pg.exec(
      `DELETE FROM "chat" WHERE "id" IN ('chat-none', 'chat-deleted')`,
    );

    await warnAboutAffectedChats();

    expect(mockLogger.warn).not.toHaveBeenCalled();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it("logs a count failure and still resolves so startup continues", async () => {
    const failing = {
      select: () => {
        throw new Error("database unavailable");
      },
    } as unknown as NonNullable<typeof holder.db>;

    await expect(
      warnAboutAffectedChats(failing as unknown as Executor),
    ).resolves.toBeUndefined();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockLogger.error).toHaveBeenCalledWith(
      { error: expect.any(Error) as unknown },
      expect.stringContaining("Could not count"),
    );
  });
});
