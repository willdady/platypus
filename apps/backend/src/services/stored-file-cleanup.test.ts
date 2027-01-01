import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import type { Executor } from "../index.ts";
import { DiskStorage } from "../storage/disk.ts";
import type { StorageBackend } from "../storage/types.ts";
import { drainStoredFileCleanup } from "./stored-file-cleanup.ts";

// why: the fake storage wraps DiskStorage so the files are real and only the failure is simulated
const failingStorage = (delegate: StorageBackend) => {
  let failingPrefix: string | null = null;
  return {
    failFor: (prefix: string | null) => {
      failingPrefix = prefix;
    },
    storage: {
      put: delegate.put.bind(delegate),
      get: delegate.get.bind(delegate),
      getStream: delegate.getStream.bind(delegate),
      delete: delegate.delete.bind(delegate),
      deletePrefix: async (prefix: string) => {
        if (prefix === failingPrefix) {
          throw new Error("storage unavailable");
        }
        await delegate.deletePrefix(prefix);
      },
    } satisfies StorageBackend,
  };
};

let pg: PGlite;
let dir: string;
let storage: StorageBackend;
let storageFailure: ReturnType<typeof failingStorage>;
let database: Executor;

const deletedPrefixes = [
  "org-1/ws-1/chat-none/",
  "org-1/ws-1/chat-gone/",
  "org-1/ws-1/chat-trigger/",
];
const untouched = [
  "org-1/ws-1/chat-kept/",
  "org-1/ws-1/chat-shared/",
  "org-1/ws-2/chat-none/",
  "org-2/ws-1/chat-none/",
];

beforeAll(async () => {
  pg = await migratedPglite();
  database = drizzle(pg) as unknown as Executor;
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`DELETE FROM "agent_session";
  DELETE FROM "stored_file_cleanup"`);
  for (const prefix of deletedPrefixes) {
    await pg.query(`INSERT INTO "stored_file_cleanup" ("prefix") VALUES ($1)`, [
      prefix,
    ]);
  }
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = await mkdtemp(path.join(tmpdir(), "stored-file-cleanup-"));
  const disk = new DiskStorage(dir);
  for (const prefix of [...deletedPrefixes, ...untouched]) {
    await disk.put(
      `${prefix}msg-1/0-file.png`,
      Buffer.from("file"),
      "image/png",
    );
  }
  storageFailure = failingStorage(disk);
  storage = storageFailure.storage;
});

const remainingRows = async () =>
  (
    await pg.query<{ prefix: string }>(
      `SELECT "prefix" FROM "stored_file_cleanup" ORDER BY "prefix"`,
    )
  ).rows.map(({ prefix }) => prefix);

const fileExists = async (prefix: string) =>
  (await storage.get(`${prefix}msg-1/0-file.png`)) !== null;

describe("stored file cleanup", () => {
  it("removes every deleted Session's files and rows without touching any other Session", async () => {
    await expect(drainStoredFileCleanup({ database, storage })).resolves.toBe(
      deletedPrefixes.length,
    );

    expect(await remainingRows()).toEqual([]);
    for (const prefix of deletedPrefixes)
      expect(await fileExists(prefix)).toBe(false);
    for (const prefix of untouched) expect(await fileExists(prefix)).toBe(true);
  });

  it("keeps a failed prefix to retry, including across a restart, then clears it", async () => {
    const failed = "org-1/ws-1/chat-gone/";
    storageFailure.failFor(failed);

    await expect(drainStoredFileCleanup({ database, storage })).resolves.toBe(
      deletedPrefixes.length - 1,
    );

    expect(await remainingRows()).toEqual([failed]);
    expect(await fileExists(failed)).toBe(true);

    // why: a fresh backend builds a new storage object over the same durable queue
    const restarted = new DiskStorage(dir);
    await expect(
      drainStoredFileCleanup({ database, storage: restarted }),
    ).resolves.toBe(1);

    expect(await remainingRows()).toEqual([]);
    expect(await fileExists(failed)).toBe(false);
  });

  it("drops a queued prefix without deleting files when that Session exists again", async () => {
    await pg.exec(
      `INSERT INTO "agent_session" ("id", "workspace_id", "agent_id") VALUES ('chat-gone', 'ws-1', 'agent-1')`,
    );

    await expect(drainStoredFileCleanup({ database, storage })).resolves.toBe(
      deletedPrefixes.length,
    );

    expect(await remainingRows()).toEqual([]);
    expect(await fileExists("org-1/ws-1/chat-gone/")).toBe(true);
    for (const prefix of deletedPrefixes.filter(
      (prefix) => prefix !== "org-1/ws-1/chat-gone/",
    )) {
      expect(await fileExists(prefix)).toBe(false);
    }
  });

  it("still deletes the prefix when a Session with the same id is in another Workspace", async () => {
    await pg.exec(
      `INSERT INTO "agent_session" ("id", "workspace_id", "agent_id") VALUES ('chat-gone', 'ws-2', 'agent-1')`,
    );

    await expect(drainStoredFileCleanup({ database, storage })).resolves.toBe(
      deletedPrefixes.length,
    );

    expect(await remainingRows()).toEqual([]);
    expect(await fileExists("org-1/ws-1/chat-gone/")).toBe(false);
  });

  it("is safe when several backend instances run cleanup at once", async () => {
    await expect(
      Promise.all([
        drainStoredFileCleanup({ database, storage }),
        drainStoredFileCleanup({ database, storage }),
      ]),
    ).resolves.toBeDefined();

    expect(await remainingRows()).toEqual([]);
    for (const prefix of deletedPrefixes)
      expect(await fileExists(prefix)).toBe(false);
    for (const prefix of untouched) expect(await fileExists(prefix)).toBe(true);
  });
});
