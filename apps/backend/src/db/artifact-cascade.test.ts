import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('chat-1', 'ws-1', 'agent-1'), ('chat-2', 'ws-1', 'agent-1');
  `);
}, 60_000);
afterAll(() => pg.close());

const count = async (table: string) =>
  (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`))
    .rows[0].n;

const artifactWithVersion = (id: string, agentSessionId = "chat-1") =>
  pg.exec(`
    INSERT INTO "artifact" ("id", "workspace_id", "source_agent_session_id", "title", "type")
      VALUES ('${id}', 'ws-1', '${agentSessionId}', 'Plan', 'markdown');
    INSERT INTO "artifact_version" ("id", "artifact_id", "version", "content", "author")
      VALUES ('${id}-v1', '${id}', 1, 'Body', 'agent');
  `);

describe("Artifact foreign keys", () => {
  it("keeps the Artifact and clears its source when the Session is deleted", async () => {
    await artifactWithVersion("a1");
    await pg.exec(`DELETE FROM "agent_session" WHERE "id" = 'chat-1'`);

    const { rows } = await pg.query<{ source_agent_session_id: string | null }>(
      `SELECT "source_agent_session_id" FROM "artifact" WHERE "id" = 'a1'`,
    );
    expect(rows).toEqual([{ source_agent_session_id: null }]);
    expect(await count("artifact_version")).toBe(1);
  });

  it("refuses two rows for one version number", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "artifact_version" ("id", "artifact_id", "version", "content", "author")
          VALUES ('a1-again', 'a1', 1, 'Other', 'user');
      `),
    ).rejects.toThrow(/unique_artifact_version/);
  });

  it("deletes the Artifact and its versions with the Workspace", async () => {
    await artifactWithVersion("a2", "chat-2");
    await pg.exec(`DELETE FROM "workspace" WHERE "id" = 'ws-1'`);

    expect(await count("artifact")).toBe(0);
    expect(await count("artifact_version")).toBe(0);
  });
});
