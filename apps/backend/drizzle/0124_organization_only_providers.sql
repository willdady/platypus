-- Organization-only Providers (#2701). Every Workspace Provider keeps its id
-- and all its settings, moves to its Workspace's Organization and gets one
-- Attachment back to that Workspace. A name already used by another Provider in
-- the Organization is renamed to "<name> (<Workspace name>)", with " 2", " 3",
-- ... appended if needed. The data step stops the upgrade rather than guessing
-- when it meets a row it does not expect.

DO $$
DECLARE
  bad_id text;
  bad_other text;
  provider_id text;
  provider_name text;
  workspace_name text;
  org_id text;
  base_name text;
  candidate text;
  suffix integer;
BEGIN
  -- Every Provider must be on exactly one scope before conversion. The check
  -- constraint holds this on a healthy database; stop loudly if it does not.
  SELECT "id" INTO bad_id
  FROM "provider"
  WHERE ("organization_id" IS NULL) = ("workspace_id" IS NULL)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % has an unexpected scope', bad_id;
  END IF;

  SELECT p."id" INTO bad_id
  FROM "provider" p
  LEFT JOIN "workspace" w ON w."id" = p."workspace_id"
  WHERE p."workspace_id" IS NOT NULL AND w."id" IS NULL
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % belongs to a missing Workspace', bad_id;
  END IF;

  -- A Workspace Provider was never attachable, so an existing Attachment for
  -- one is unexpected data rather than something to paper over.
  SELECT a."resource_id", a."id" INTO bad_id, bad_other
  FROM "attachment" a
  JOIN "provider" p ON p."id" = a."resource_id"
  WHERE a."resource_type" = 'provider' AND p."workspace_id" IS NOT NULL
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % already has attachment %', bad_id, bad_other;
  END IF;

  INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id", "created_at")
  SELECT gen_random_uuid()::text, p."workspace_id", 'provider', p."id", now()
  FROM "provider" p
  WHERE p."workspace_id" IS NOT NULL;

  -- A Workspace Provider whose name is unique in its Organization keeps it.
  WITH scoped AS (
    SELECT p."id", p."name", w."organization_id"
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
  ),
  all_in_org AS (
    SELECT p."id", p."name", p."organization_id"
    FROM "provider" p
    WHERE p."organization_id" IS NOT NULL
    UNION ALL
    SELECT p."id", p."name", w."organization_id"
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
  )
  UPDATE "provider" p
  SET "organization_id" = s."organization_id",
      "workspace_id" = NULL
  FROM scoped s
  WHERE p."id" = s."id"
    AND NOT EXISTS (
      SELECT 1
      FROM all_in_org o
      WHERE o."organization_id" = s."organization_id"
        AND o."name" = s."name"
        AND o."id" <> s."id"
    );

  -- Rename the rest one at a time in a stable order. Each updated row lands in
  -- the Organization with its final name, so the next lookup sees the names
  -- already taken. Longest possible base is 65 characters and " 2" makes it 67,
  -- well inside the 80-character limit.
  LOOP
    SELECT p."id", p."name", w."name", w."organization_id"
    INTO provider_id, provider_name, workspace_name, org_id
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
    ORDER BY w."organization_id", w."name", w."id", p."id"
    LIMIT 1;
    EXIT WHEN NOT FOUND;

    base_name := provider_name || ' (' || workspace_name || ')';
    candidate := base_name;
    suffix := 2;
    WHILE EXISTS (
      SELECT 1
      FROM "provider"
      WHERE "organization_id" = org_id AND "name" = candidate
    ) LOOP
      candidate := base_name || ' ' || suffix::text;
      suffix := suffix + 1;
    END LOOP;

    IF char_length(candidate) > 80 THEN
      RAISE EXCEPTION 'organization-only providers: provider % would need a name longer than 80 characters', provider_id;
    END IF;

    UPDATE "provider"
    SET "name" = candidate,
        "organization_id" = org_id,
        "workspace_id" = NULL
    WHERE "id" = provider_id;
  END LOOP;

  SELECT "id" INTO bad_id
  FROM "provider"
  WHERE "organization_id" IS NULL OR char_length("name") > 80
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % has no Organization or a name longer than 80 characters', bad_id;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "unique_provider_name_workspace";--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "provider_scope_exclusive";--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "provider_workspace_id_workspace_id_fk";--> statement-breakpoint
DROP INDEX "idx_provider_workspace_id";--> statement-breakpoint
ALTER TABLE "provider" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "provider_self_management";
