ALTER TABLE "agent" ADD COLUMN "avatar_color" integer;--> statement-breakpoint
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT "id", "workspace_id", "organization_id" FROM "agent"
    ORDER BY ("archived_at" IS NOT NULL), ("workspace_id" IS NOT NULL), "created_at", "id"
  LOOP
    UPDATE "agent" SET "avatar_color" = (
      SELECT palette.color
      FROM generate_series(0, 11) AS palette(color)
      LEFT JOIN "agent" AS peer
        ON peer."avatar_color" = palette.color
        AND peer."archived_at" IS NULL
        AND (
          peer."organization_id" = target."organization_id"
          OR peer."workspace_id" = target."workspace_id"
          OR peer."id" IN (
            SELECT "resource_id" FROM "attachment"
            WHERE "resource_type" = 'agent' AND "workspace_id" = target."workspace_id"
          )
        )
      GROUP BY palette.color
      ORDER BY count(peer."id"), palette.color
      LIMIT 1
    ) WHERE "id" = target."id";
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "avatar_color" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_avatar_color_allowed" CHECK ("agent"."avatar_color" >= 0 and "agent"."avatar_color" <= 11);--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "title" text;