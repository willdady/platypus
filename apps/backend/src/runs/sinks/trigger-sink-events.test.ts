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
import { migratedPglite } from "../../db/migrated-pglite.test-fixtures.ts";
import { TriggerSink } from "./trigger-sink.ts";
import { RunEventRecorder } from "../run-events.ts";
import type { FlushScheduler } from "../flush-scheduler.ts";

const { holder } = vi.hoisted(() => ({
  holder: {
    db: undefined as ReturnType<typeof drizzle> | undefined,
    queries: [] as { query: string; params: unknown[] }[],
  },
}));

vi.mock("../../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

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
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "next_run_at")
      VALUES ('t1', 'ws-1', 'agent-1', 'cron', 'Once', 'Do it',
        '{"cronExpression":"0 * * * *","timezone":"UTC","isOneOff":true}', now());
  `);
  holder.db = drizzle(pg, {
    logger: {
      logQuery(query, params) {
        holder.queries.push({ query, params });
      },
    },
  });
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  holder.queries = [];
  await pg.exec(`DELETE FROM "trigger_run_event"; DELETE FROM "trigger_run";`);
});

const flushNow = async (sink: TriggerSink) => {
  const flusher = (sink as unknown as { flusher?: FlushScheduler }).flusher;
  await flusher?.flush();
};

const eventUpdates = () =>
  holder.queries.filter(({ query }) =>
    /^\s*update\s+"?trigger_run_event"?/i.test(query),
  );

const startSink = async (
  events: RunEventRecorder,
  runId: string,
): Promise<TriggerSink> => {
  const sink = new TriggerSink({
    triggerId: "t1",
    workspaceId: "ws-1",
    ownerId: "u1",
  });
  await sink.onStart({ runId, messages: [], events });
  return sink;
};

describe("TriggerSink event batch writes", () => {
  it("writes several changed events in one UPDATE and writes nulls as null", async () => {
    const events = new RunEventRecorder({ runId: "run-batch", ceiling: 3 });
    const sink = await startSink(events, "run-batch");

    const parent = events.open(null, { type: "text" });
    const errored = events.open(parent, {
      type: "tool-call",
      toolName: "search",
    });
    const completed = events.open(parent, { type: "text" });
    await flushNow(sink);
    expect(eventUpdates()).toHaveLength(0);

    events.open(parent, { type: "text" });
    events.close(errored!, { status: "error", error: "boom" });
    events.close(completed!, { status: "completed" });
    holder.queries = [];

    await flushNow(sink);

    expect(eventUpdates()).toHaveLength(1);

    const { rows } = await pg.query<{
      id: string;
      status: string;
      duration_ms: number | null;
      error: { message: string } | null;
      children_truncated: boolean;
    }>(
      `SELECT "id", "status", "duration_ms", "error", "children_truncated"
         FROM "trigger_run_event"
         WHERE "run_id" = 'run-batch'
         ORDER BY "seq"`,
    );
    expect(
      rows.map(({ id, status, error, children_truncated }) => ({
        id,
        status,
        error,
        children_truncated,
      })),
    ).toEqual([
      {
        id: parent,
        status: "running",
        error: null,
        children_truncated: true,
      },
      {
        id: errored,
        status: "error",
        error: { message: "boom", truncated: false, originalBytes: 4 },
        children_truncated: false,
      },
      {
        id: completed,
        status: "completed",
        error: null,
        children_truncated: false,
      },
    ]);
    expect(rows[0]?.duration_ms).toBeNull();
    expect(typeof rows[1]?.duration_ms).toBe("number");
    expect(typeof rows[2]?.duration_ms).toBe("number");
  });

  it("issues no UPDATE for an empty batch", async () => {
    const events = new RunEventRecorder({ runId: "run-empty" });
    const sink = await startSink(events, "run-empty");
    events.open(null, { type: "text" });
    await flushNow(sink);
    holder.queries = [];

    await flushNow(sink);

    expect(eventUpdates()).toHaveLength(0);
  });
});
