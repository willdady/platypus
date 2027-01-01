import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const {
  hasLiveRecapClaim,
  waitForRecapClaimToEnd,
  MEMORY_RECAP_CLAIM_TTL_MS,
  MEMORY_RECAP_WAIT_TIMEOUT_MS,
} = await import("./memory-recap-claim.ts");

const T0 = new Date("2026-09-01T12:00:00.000Z");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', 'responses', 'native', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.useRealTimers();
  await pg.exec(`DELETE FROM "agent_session"`);
});

afterEach(() => {
  vi.useRealTimers();
});

const seedClaim = async ({
  status = "processing",
  claim = "claim-token",
  claimedAt = "2026-09-01T12:00:00.000Z",
}: {
  status?: string;
  claim?: string | null;
  claimedAt?: string | null;
} = {}) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status",
        "memory_extraction_status", "memory_claim", "memory_claimed_at")
     VALUES ('s1', 'ws-1', 'agent-1', 'succeeded', $1, $2, $3)`,
    [status, claim, claimedAt],
  );
};

const useFakeClock = async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(T0);
  await seedClaim();
};

const settle = () =>
  (async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  })();

describe("waitForRecapClaimToEnd", () => {
  it("does not wait when there is no live claim", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(T0);
    await seedClaim({ status: "completed", claim: null, claimedAt: null });

    let settled = false;
    const wait = waitForRecapClaimToEnd("s1").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    expect(settled).toBe(true);
    expect(Date.now()).toBe(T0.getTime());
    await wait;
  });

  it("treats a claim that disappeared while waiting as ended", async () => {
    await useFakeClock();
    let settled = false;
    const wait = waitForRecapClaimToEnd("s1").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(settled).toBe(false);

    await pg.query(
      `UPDATE "agent_session"
       SET "memory_extraction_status" = 'processing', "memory_claim" = NULL
       WHERE "id" = 's1'`,
    );
    await vi.advanceTimersByTimeAsync(250);
    await settle();

    expect(settled).toBe(true);
    expect(Date.now() - T0.getTime()).toBe(250);
    await wait;
  });

  it("stops polling as soon as the claim clears", async () => {
    await useFakeClock();
    let settled = false;
    const wait = waitForRecapClaimToEnd("s1").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    await vi.advanceTimersByTimeAsync(250);
    await settle();
    expect(settled).toBe(false);

    await pg.query(
      `UPDATE "agent_session"
       SET "memory_extraction_status" = 'completed', "memory_claim" = NULL
       WHERE "id" = 's1'`,
    );
    await vi.advanceTimersByTimeAsync(250);
    await settle();

    expect(settled).toBe(true);
    expect(Date.now() - T0.getTime()).toBe(500);
    await wait;
  });

  it("gives up after five seconds", async () => {
    await useFakeClock();
    let settled = false;
    const wait = waitForRecapClaimToEnd("s1").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    for (
      let elapsed = 250;
      elapsed < MEMORY_RECAP_WAIT_TIMEOUT_MS;
      elapsed += 250
    ) {
      await vi.advanceTimersByTimeAsync(250);
      await settle();
      expect(settled).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(250);
    await settle();

    expect(settled).toBe(true);
    expect(Date.now() - T0.getTime()).toBe(MEMORY_RECAP_WAIT_TIMEOUT_MS);
    await wait;
  });

  it("does not count a stale claim as live", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(T0);
    await seedClaim({
      claimedAt: new Date(
        T0.getTime() - MEMORY_RECAP_CLAIM_TTL_MS - 1,
      ).toISOString(),
    });

    expect(await hasLiveRecapClaim("s1")).toBe(false);
    let settled = false;
    const wait = waitForRecapClaimToEnd("s1").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(settled).toBe(true);
    await wait;
  });

  it("stops waiting when the turn is stopped", async () => {
    await useFakeClock();
    const controller = new AbortController();
    let settled = false;
    const wait = waitForRecapClaimToEnd("s1", {
      signal: controller.signal,
    }).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(settled).toBe(false);

    controller.abort();
    await settle();

    expect(settled).toBe(true);
    expect(Date.now()).toBe(T0.getTime());
    await wait;
  });
});
