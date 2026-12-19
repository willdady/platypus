import { sql, type SQL } from "drizzle-orm";
import { timezoneSchema } from "@platypus/schemas";
type Executor = {
  execute: (query: SQL) => Promise<{ rows: unknown[] }>;
};

// why: croner read an empty timezone as the process's local zone, so that zone keeps each Trigger running at the same wall-clock time
export const hostTimezone = (): string => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return timezoneSchema.safeParse(zone).success ? zone : "UTC";
};

// why: TS, not SQL; only the backend process knows the zone an empty timezone meant
export const normalizeEmptyTriggerTimezones = async (
  database: Executor,
  zone: string = hostTimezone(),
): Promise<number> => {
  const result = await database.execute(sql`
    UPDATE "trigger"
    SET "config" = jsonb_set("config", '{timezone}', to_jsonb(${zone}::text), false)
    WHERE "type" = 'cron'
      AND jsonb_typeof("config") = 'object'
      AND "config" ->> 'timezone' = ''
    RETURNING "id"
  `);
  return result.rows.length;
};
