import type { PGlite } from "@electric-sql/pglite";

export const seedA2aWorkspace = (pg: PGlite) =>
  pg.exec(`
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
  `);
