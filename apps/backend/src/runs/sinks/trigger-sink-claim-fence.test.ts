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
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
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
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`DELETE FROM "trigger_run_event"; DELETE FROM "trigger_run";`);
});

const flushNow = async (sink: TriggerSink) => {
  const flusher = (sink as unknown as { flusher?: FlushScheduler }).flusher;
  await flusher?.flush();
};

const statsOf = async (runId: string) => {
  const { rows } = await pg.query<{ stats: { steps?: number } | null }>(
    `SELECT "stats" FROM "trigger_run" WHERE "id" = $1`,
    [runId],
  );
  return rows[0]?.stats;
};

const eventStatus = async (eventId: string) => {
  const { rows } = await pg.query<{ status: string }>(
    `SELECT "status" FROM "trigger_run_event" WHERE "id" = $1`,
    [eventId],
  );
  return rows[0]?.status;
};

const stealClaim = async (runId: string) => {
  // why: recovery fails the run and invalidates its claim, and marks open events errored
  await pg.query(
    `UPDATE "trigger_run" SET "status" = 'failed', "run_claim" = NULL, "completed_at" = now() WHERE "id" = $1`,
    [runId],
  );
  await pg.query(
    `UPDATE "trigger_run_event" SET "status" = 'error' WHERE "run_id" = $1 AND "status" = 'running'`,
    [runId],
  );
};

describe("TriggerSink claim fence against recovery (#2347 AC3)", () => {
  it("lets a held worker write stats and events", async () => {
    const sink = new TriggerSink({
      triggerId: "t1",
      workspaceId: "ws-1",
      ownerId: "u1",
    });
    const events = new RunEventRecorder({ runId: "run-held" });
    await sink.onStart({ runId: "run-held", messages: [], events });
    await sink.onProgress({
      runId: "run-held",
      messages: [],
      stats: { steps: 3, toolCalls: [], inputTokens: 1, outputTokens: 2 },
    });
    const eventId = events.open(null, { type: "text" });
    events.close(eventId!, { status: "completed" });

    await flushNow(sink);

    expect((await statsOf("run-held"))?.steps).toBe(3);
    expect(await eventStatus(eventId!)).toBe("completed");
    await sink.onFinish({
      runId: "run-held",
      status: "succeeded",
      messages: [],
      stats: { steps: 3, toolCalls: [], inputTokens: 1, outputTokens: 2 },
    });
  });

  it("cannot overwrite recovered stats or flip errored events back", async () => {
    const sink = new TriggerSink({
      triggerId: "t1",
      workspaceId: "ws-1",
      ownerId: "u1",
    });
    const events = new RunEventRecorder({ runId: "run-stale" });
    await sink.onStart({ runId: "run-stale", messages: [], events });

    await sink.onProgress({
      runId: "run-stale",
      messages: [],
      stats: { steps: 1, toolCalls: [], inputTokens: 10, outputTokens: 5 },
    });
    const eventId = events.open(null, {
      type: "tool-call",
      toolName: "search",
    });
    await flushNow(sink);
    expect((await statsOf("run-stale"))?.steps).toBe(1);
    expect(await eventStatus(eventId!)).toBe("running");

    await stealClaim("run-stale");

    // why: the outliving worker keeps writing after recovery
    await sink.onProgress({
      runId: "run-stale",
      messages: [],
      stats: { steps: 99, toolCalls: [], inputTokens: 999, outputTokens: 999 },
    });
    events.close(eventId!, { status: "completed" });
    await flushNow(sink);

    expect((await statsOf("run-stale"))?.steps).toBe(1);
    expect(await eventStatus(eventId!)).toBe("error");
    const { rows } = await pg.query<{
      status: string;
      run_claim: string | null;
    }>(
      `SELECT "status", "run_claim" FROM "trigger_run" WHERE "id" = 'run-stale'`,
    );
    expect(rows[0]).toMatchObject({ status: "failed", run_claim: null });

    // why: the terminal write is fenced too, so it cannot announce success over the recovery failure
    await sink.onFinish({
      runId: "run-stale",
      status: "succeeded",
      messages: [],
      stats: { steps: 99, toolCalls: [], inputTokens: 999, outputTokens: 999 },
    });
    expect((await statsOf("run-stale"))?.steps).toBe(1);
    const after = await pg.query<{ status: string }>(
      `SELECT "status" FROM "trigger_run" WHERE "id" = 'run-stale'`,
    );
    expect(after.rows[0]?.status).toBe("failed");
  });
});
