import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { mockLogger } from "../test-setup.ts";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";
import {
  logProviderConversions,
  providersToConvert,
} from "./provider-conversion-warning.ts";

const MIGRATION = "0116_v5_upgrade";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "headers", "base_url", "extraBody", "modelIds", "task_model_id", "memory_extraction_model_id")
      VALUES
        ('p-org', NULL, 'org-1', 'OpenAI', 'OpenAI', 'k-org',
         NULL, NULL, NULL, '[]', 'm', 'm'),
        ('p-clash', 'ws-1', NULL, 'OpenAI', 'OpenAI', 'sk-clash-secret',
         '{"Authorization":"Bearer clash-header-secret"}', 'https://secret.example',
         '{"secret":true}', '[]', 'm', 'm'),
        ('p-solo', 'ws-1', NULL, 'Solo', 'Anthropic', 'sk-solo-secret',
         NULL, NULL, NULL, '[]', 'm', 'm');
  `);
}, 120_000);

afterAll(() => pg.close());

beforeEach(() => {
  mockLogger.warn.mockClear();
});

describe("converted Provider warnings", () => {
  it("logs one warning per converted Provider after migration, with old and new names and Workspace, but no secrets", async () => {
    const db = drizzle(pg);
    const converted = await providersToConvert(db);
    expect(converted).toEqual([
      { id: "p-clash", oldName: "OpenAI", workspaceName: "Support" },
      { id: "p-solo", oldName: "Solo", workspaceName: "Support" },
    ]);

    await applyMigration(pg, MIGRATION);
    await logProviderConversions(db, converted);

    expect(mockLogger.warn).toHaveBeenCalledTimes(2);
    expect(mockLogger.warn).toHaveBeenNthCalledWith(
      1,
      {
        providerId: "p-clash",
        oldName: "OpenAI",
        newName: "OpenAI (Support)",
        workspace: "Support",
      },
      expect.stringContaining("OpenAI (Support)"),
    );
    expect(mockLogger.warn).toHaveBeenNthCalledWith(
      2,
      {
        providerId: "p-solo",
        oldName: "Solo",
        newName: "Solo",
        workspace: "Support",
      },
      expect.stringContaining("Solo"),
    );

    const serialized = JSON.stringify(mockLogger.warn.mock.calls);
    expect(serialized).not.toContain("sk-clash-secret");
    expect(serialized).not.toContain("sk-solo-secret");
    expect(serialized).not.toContain("Bearer");
    expect(serialized).not.toContain("secret.example");
    expect(serialized).not.toContain('"secret":true');
  });

  it("logs nothing on a later start", async () => {
    const db = drizzle(pg);
    const converted = await providersToConvert(db);
    expect(converted).toEqual([]);
    await logProviderConversions(db, converted);
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("logs nothing on a fresh install", async () => {
    const fresh = await migratedPglite();
    try {
      const db = drizzle(fresh);
      const converted = await providersToConvert(db);
      expect(converted).toEqual([]);
      await logProviderConversions(db, converted);
      expect(mockLogger.warn).not.toHaveBeenCalled();
    } finally {
      await fresh.close();
    }
  });
});
