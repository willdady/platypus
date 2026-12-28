import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { nanoid } from "nanoid";
import {
  flushAsyncWork,
  resetMockDb,
  seedDb,
  type FakeDb,
  type Row,
} from "../test-utils.ts";
import { mockLogger } from "../test-setup.ts";

vi.mock("nanoid", { spy: true });

const { mockDeletePrefix } = vi.hoisted(() => ({
  mockDeletePrefix: vi.fn<(prefix: string) => Promise<void>>(),
}));

vi.mock("../storage/index.ts", () => ({
  getStorage: () => ({ deletePrefix: mockDeletePrefix }),
}));

vi.mock("./trigger-firing.ts", () => ({
  fireTrigger: vi.fn(() => Promise.resolve("ran")),
}));
vi.mock("./notification.ts", () => ({
  createNotification: vi.fn(() => Promise.resolve({ id: "notification-1" })),
}));
vi.mock("./trigger-run-announce.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./trigger-run-announce.ts")>()),
  announceTriggerRunsEnded: vi.fn(() => Promise.resolve()),
}));

import { fireTrigger } from "./trigger-firing.ts";
import { createNotification } from "./notification.ts";
import { announceTriggerRunsEnded } from "./trigger-run-announce.ts";
import {
  bearerToken,
  bearerTokenStatus,
  dueReminder,
  hashBearerToken,
} from "./bearer-token.ts";
import type { InboundTarget } from "./inbound-trigger.ts";
import type { InboundTriggerConfig } from "@platypus/schemas";

type InboundTriggerModule = typeof import("./inbound-trigger.ts");
type ErrorsModule = typeof import("../errors.ts");

let ConflictError: ErrorsModule["ConflictError"];
let NotFoundError: ErrorsModule["NotFoundError"];
let acceptInboundCall: InboundTriggerModule["acceptInboundCall"];
let authenticateInboundCall: InboundTriggerModule["authenticateInboundCall"];
let getInboundTriggerAccess: InboundTriggerModule["getInboundTriggerAccess"];
let inboundTriggerSettings: InboundTriggerModule["inboundTriggerSettings"];
let listOrgInboundTriggers: InboundTriggerModule["listOrgInboundTriggers"];
let logInboundCall: InboundTriggerModule["logInboundCall"];
let revokeInboundTriggerToken: InboundTriggerModule["revokeInboundTriggerToken"];
let sendInboundTokenReminders: InboundTriggerModule["sendInboundTokenReminders"];
let setInboundTriggerAccess: InboundTriggerModule["setInboundTriggerAccess"];
let touchInboundTrigger: InboundTriggerModule["touchInboundTrigger"];
let validateInboundBody: InboundTriggerModule["validateInboundBody"];

const NOW = new Date("2026-09-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const TOKEN = "pit_the-right-token";

const config: InboundTriggerConfig = {
  inputs: [
    { name: "issueKey", required: true, description: "The issue key" },
    { name: "note", required: false },
  ],
  recordKey: "issueKey",
  tokenExpiryDays: 90,
};

const inboundTrigger = (over: Row = {}): Row => ({
  id: "trig-1",
  workspaceId: "ws-1",
  agentId: "agent-1",
  type: "inbound",
  name: "Ready for AI",
  instruction: "Work the issue",
  enabled: true,
  maxRunsToKeep: 10,
  config,
  tokenHash: hashBearerToken(TOKEN),
  tokenCreatedAt: new Date(NOW.getTime() - 10 * DAY),
  tokenExpiresAt: new Date(NOW.getTime() + 80 * DAY),
  tokenNotice: null,
  lastUsedAt: null,
  lastRejectedAt: null,
  createdAt: new Date(NOW.getTime() - 10 * DAY),
  ...over,
});

const writes = (fake: FakeDb) =>
  fake.queries.filter(
    ({ kind, table }) => kind === "update" && table === "trigger",
  ).length;

const seed = ({
  trigger = [inboundTrigger()],
  gate = "all",
  allowed = false,
  runs = [],
  owner = {},
  ownerIsMember = true,
}: {
  trigger?: Row[];
  gate?: string;
  allowed?: boolean;
  runs?: Row[];
  owner?: Row;
  ownerIsMember?: boolean;
} = {}) =>
  seedDb({
    trigger,
    workspace: [
      {
        id: "ws-1",
        organizationId: "org-1",
        ownerId: "user-1",
        name: "Support",
        inboundTriggersAllowed: allowed,
      },
    ],
    organization: [{ id: "org-1", name: "Acme", inboundTriggerGate: gate }],
    user: [{ id: "user-1", name: "Owner", role: "user", ...owner }],
    organization_member: ownerIsMember
      ? [{ id: "member-1", organizationId: "org-1", userId: "user-1" }]
      : [],
    trigger_run: runs,
  });

const target = (over: Row = {}): InboundTarget => ({
  trigger: inboundTrigger(over) as InboundTarget["trigger"],
  organizationId: "org-1",
  workspaceId: "ws-1",
  gate: "all",
  workspaceAllowed: false,
  ownerMayAct: true,
});

const settings = { maxConcurrentRuns: 5, maxBodyBytes: 65536 };

describe("inbound triggers", () => {
  beforeEach(async () => {
    resetMockDb();
    vi.clearAllMocks();
    vi.resetModules();
    ({
      acceptInboundCall,
      authenticateInboundCall,
      getInboundTriggerAccess,
      inboundTriggerSettings,
      listOrgInboundTriggers,
      logInboundCall,
      revokeInboundTriggerToken,
      sendInboundTokenReminders,
      setInboundTriggerAccess,
      touchInboundTrigger,
      validateInboundBody,
    } = await import("./inbound-trigger.ts"));
    ({ ConflictError, NotFoundError } = await import("../errors.ts"));
    mockDeletePrefix.mockResolvedValue(undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("inbound settings", () => {
    it("reads the concurrency cap and fixes the body cap", () => {
      expect(
        inboundTriggerSettings({
          INBOUND_TRIGGER_MAX_CONCURRENT_RUNS: "3",
          INBOUND_TRIGGER_MAX_BODY_BYTES: "64",
        }),
      ).toEqual({ maxConcurrentRuns: 3, maxBodyBytes: 65536 });
    });
  });

  describe("bearerToken", () => {
    it("reads only an Authorization: Bearer header", () => {
      expect(bearerToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
      expect(bearerToken(`bearer ${TOKEN}`)).toBe(TOKEN);
      expect(bearerToken(TOKEN)).toBeNull();
      expect(bearerToken(`Basic ${TOKEN}`)).toBeNull();
      expect(bearerToken(undefined)).toBeNull();
    });
  });

  describe("authenticateInboundCall", () => {
    const reasonFor = async (header: string | undefined, id = "trig-1") => {
      const result = await authenticateInboundCall(id, header);
      return result.ok ? "ok" : result.reason;
    };

    it("admits the right token on an enabled Trigger behind an open gate", async () => {
      seed();
      const result = await authenticateInboundCall("trig-1", `Bearer ${TOKEN}`);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.config.recordKey).toBe("issueKey");
        expect(result.target.organizationId).toBe("org-1");
      }
    });

    it("names why each refused call was refused", async () => {
      seed();
      expect(await reasonFor(`Bearer ${TOKEN}`, "nope")).toBe(
        "unknown_trigger",
      );
      expect(await reasonFor(undefined)).toBe("missing_token");
      expect(await reasonFor("Bearer pit_wrong")).toBe("bad_token");
    });

    it("refuses a Trigger of another type before looking at the token", async () => {
      seed({ trigger: [inboundTrigger({ type: "cron", tokenHash: null })] });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("not_inbound");
    });

    it("refuses a revoked token as a bad one", async () => {
      seed({ trigger: [inboundTrigger({ tokenHash: null })] });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("bad_token");
    });

    it("checks the token before `enabled`, so only its holder learns the Trigger is off", async () => {
      seed({ trigger: [inboundTrigger({ enabled: false })] });
      expect(await reasonFor("Bearer pit_wrong")).toBe("bad_token");
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("disabled");
    });

    it("applies the Organization gate on every call", async () => {
      seed({ gate: "off" });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("gate");

      seed({ gate: "selected", allowed: false });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("gate");

      seed({ gate: "selected", allowed: true });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("ok");
    });

    it("refuses every call once the Owner leaves the Organization", async () => {
      seed({ ownerIsMember: false });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("owner_left");
    });

    it("admits a super admin Owner who holds no membership", async () => {
      seed({ ownerIsMember: false, owner: { role: "admin" } });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("ok");
    });

    it.each([
      ["a member", { role: "user" }, true],
      ["a super admin", { role: "admin" }, false],
    ])(
      "refuses every call while %s Owner is banned",
      async (_case, owner, ownerIsMember) => {
        seed({ owner: { ...owner, banned: true }, ownerIsMember });
        expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("owner_left");

        seed({
          owner: {
            ...owner,
            banned: true,
            banExpires: new Date(NOW.getTime() + DAY),
          },
          ownerIsMember,
        });
        expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("owner_left");
      },
    );

    it("admits calls again once the Owner's ban has run out", async () => {
      seed({
        owner: { banned: true, banExpires: new Date(NOW.getTime() - 1) },
      });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("ok");
    });

    it("checks the token before the Owner, so only its holder learns of the ban", async () => {
      seed({ owner: { banned: true } });
      expect(await reasonFor("Bearer pit_wrong")).toBe("bad_token");
    });

    it("tells the Owner the first time an expired token is used, and only then", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({ tokenExpiresAt: new Date(NOW.getTime() - 1) }),
        ],
      });

      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("expired_token");
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("expired_token");

      expect(createNotification).toHaveBeenCalledTimes(1);
      expect(createNotification).toHaveBeenCalledWith(
        expect.anything(),
        { orgId: "org-1", workspaceId: "ws-1", agentId: "agent-1" },
        expect.objectContaining({ title: "Inbound trigger token has expired" }),
      );
      expect(fake.tables.trigger[0].tokenNotice).toBe("expired");
    });

    it("does not re-send the expired notice after its Notification is deleted", async () => {
      seed({
        trigger: [
          inboundTrigger({
            tokenExpiresAt: new Date(NOW.getTime() - 1),
            tokenNotice: "expired",
          }),
        ],
      });
      expect(await reasonFor(`Bearer ${TOKEN}`)).toBe("expired_token");
      expect(createNotification).not.toHaveBeenCalled();
    });
  });

  describe("validateInboundBody", () => {
    const declared = config.inputs;

    it("accepts declared string inputs, and an empty body when nothing is required", () => {
      expect(
        validateInboundBody({ inputs: { issueKey: "PLAT-42" } }, declared),
      ).toEqual({ ok: true, inputs: { issueKey: "PLAT-42" } });
      expect(validateInboundBody(undefined, [])).toEqual({
        ok: true,
        inputs: {},
      });
      expect(validateInboundBody({}, [])).toEqual({ ok: true, inputs: {} });
    });

    it.each([
      [{ inputs: {} }, "Required input 'issueKey' is missing."],
      [
        { inputs: { issueKey: "A", extra: "x" } },
        "Input 'extra' is not declared.",
      ],
      [{ inputs: { issueKey: 42 } }, "Input 'issueKey' must be a string."],
      [{ inputs: { issueKey: null } }, "Input 'issueKey' must be a string."],
      [{ inputs: ["PLAT-42"] }, "'inputs' must be a JSON object."],
      [{ inputs: null }, "'inputs' must be a JSON object."],
      [["PLAT-42"], "The request body must be a JSON object."],
      [
        { issueKey: "PLAT-42" },
        `Unexpected field 'issueKey'. The body is { "inputs": { ... } }.`,
      ],
    ])("refuses %j without coercing it", (body, message) => {
      expect(validateInboundBody(body, declared)).toEqual({
        ok: false,
        message,
      });
    });

    it.each(["constructor", "toString", "valueOf"])(
      "does not find a required input named %s on Object.prototype",
      (name) => {
        expect(
          validateInboundBody({ inputs: {} }, [{ name, required: true }]),
        ).toEqual({
          ok: false,
          message: `Required input '${name}' is missing.`,
        });
      },
    );
  });

  describe("acceptInboundCall", () => {
    it("writes the run row as pending before firing it, under the record key's value", async () => {
      vi.mocked(nanoid).mockReturnValueOnce("run-1");
      const fake = seed();

      const result = await acceptInboundCall(
        target(),
        config,
        { issueKey: "PLAT-42" },
        settings,
      );

      expect(result).toEqual({ outcome: "accepted", runId: "run-1" });
      expect(fake.tables.trigger_run).toEqual([
        expect.objectContaining({
          id: "run-1",
          triggerId: "trig-1",
          status: "pending",
          entityId: "PLAT-42",
          eventType: null,
          eventData: { inputs: { issueKey: "PLAT-42" } },
        }),
      ]);
      expect(fireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trig-1" }),
        {
          kind: "inbound",
          runId: "run-1",
          inputs: { issueKey: "PLAT-42" },
          declared: config.inputs,
          entityId: "PLAT-42",
        },
      );
    });

    it("serialises calls for one record under an advisory lock", async () => {
      const fake = seed();
      await acceptInboundCall(target(), config, { issueKey: "A" }, settings);
      expect(fake.execute).toHaveBeenCalledTimes(1);
    });

    it("queues a record's concurrent calls in memory, so only one holds a connection waiting on the lock", async () => {
      const fake = seed();
      let release: () => void = () => {};
      fake.execute.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ rowCount: 0, rows: [] });
          }),
      );

      const first = acceptInboundCall(
        target(),
        config,
        { issueKey: "A" },
        settings,
      );
      const second = acceptInboundCall(
        target(),
        config,
        { issueKey: "A" },
        settings,
      );
      await flushAsyncWork();

      expect(fake.execute).toHaveBeenCalledTimes(1);

      release();
      expect((await first).outcome).toBe("accepted");
      expect((await second).outcome).toBe("deduplicated");
      expect(fake.execute).toHaveBeenCalledTimes(2);
    });

    it("returns the active run for a record that has one, and starts nothing", async () => {
      const fake = seed({
        runs: [
          {
            id: "run-active",
            triggerId: "trig-1",
            entityId: "PLAT-42",
            status: "running",
            startedAt: NOW,
          },
        ],
      });

      const result = await acceptInboundCall(
        target(),
        config,
        { issueKey: "PLAT-42", note: "dropped" },
        settings,
      );

      expect(result).toEqual({ outcome: "deduplicated", runId: "run-active" });
      expect(fake.tables.trigger_run).toHaveLength(1);
      expect(fireTrigger).not.toHaveBeenCalled();
    });

    it("does not deduplicate against a finished run, or another record's", async () => {
      seed({
        runs: [
          {
            id: "run-done",
            triggerId: "trig-1",
            entityId: "PLAT-42",
            status: "success",
            startedAt: NOW,
          },
          {
            id: "run-other",
            triggerId: "trig-1",
            entityId: "PLAT-7",
            status: "pending",
            startedAt: NOW,
          },
        ],
      });
      vi.mocked(nanoid).mockReturnValueOnce("run-new");

      const result = await acceptInboundCall(
        target(),
        config,
        { issueKey: "PLAT-42" },
        settings,
      );
      expect(result).toEqual({ outcome: "accepted", runId: "run-new" });
    });

    it("writes a suppressed row once the breaker's limit for that record is reached, leaving others alone", async () => {
      process.env.TRIGGER_BREAKER_MAX_RUNS = "2";
      try {
        const done = (id: string) => ({
          id,
          triggerId: "trig-1",
          entityId: "PLAT-42",
          status: "success",
          startedAt: new Date(NOW.getTime() - 60_000),
        });
        const fake = seed({ runs: [done("r1"), done("r2")] });
        vi.mocked(nanoid).mockReturnValueOnce("run-suppressed");

        const tripped = await acceptInboundCall(
          target(),
          config,
          { issueKey: "PLAT-42" },
          settings,
        );
        expect(tripped).toEqual({
          outcome: "suppressed",
          runId: "run-suppressed",
        });
        expect(fake.tables.trigger_run.at(-1)).toMatchObject({
          id: "run-suppressed",
          status: "suppressed",
        });
        expect(announceTriggerRunsEnded).toHaveBeenCalledTimes(1);
        expect(announceTriggerRunsEnded).toHaveBeenCalledWith(
          expect.anything(),
          [
            expect.objectContaining({
              runId: "run-suppressed",
              triggerId: "trig-1",
              status: "suppressed",
              entityId: "PLAT-42",
            }),
          ],
        );

        vi.mocked(nanoid).mockReturnValueOnce("run-other-record");
        const other = await acceptInboundCall(
          target(),
          config,
          { issueKey: "PLAT-7" },
          settings,
        );
        expect(other.outcome).toBe("accepted");
        expect(fireTrigger).toHaveBeenCalledTimes(1);
        expect(announceTriggerRunsEnded).toHaveBeenCalledTimes(1);
      } finally {
        delete process.env.TRIGGER_BREAKER_MAX_RUNS;
      }
    });

    it("prunes the Trigger's history when it records a suppression, as an Event Trigger does", async () => {
      process.env.TRIGGER_BREAKER_MAX_RUNS = "1";
      try {
        const longAgo = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
        const fake = seed({
          trigger: [inboundTrigger({ maxRunsToKeep: 1 })],
          runs: [
            {
              id: "run-old",
              triggerId: "trig-1",
              entityId: "PLAT-42",
              status: "success",
              startedAt: longAgo,
              completedAt: longAgo,
            },
            {
              id: "run-recent",
              triggerId: "trig-1",
              entityId: "PLAT-42",
              status: "success",
              startedAt: new Date(NOW.getTime() - 60_000),
            },
          ],
        });
        vi.mocked(nanoid).mockReturnValueOnce("run-suppressed");

        await acceptInboundCall(
          target(),
          config,
          { issueKey: "PLAT-42" },
          settings,
        );

        expect(fake.tables.trigger_run.map((run) => run.id).sort()).toEqual([
          "run-recent",
          "run-suppressed",
        ]);
        expect(mockDeletePrefix.mock.calls.map(([prefix]) => prefix)).toEqual([
          "org-1/ws-1/run-old/",
        ]);
      } finally {
        delete process.env.TRIGGER_BREAKER_MAX_RUNS;
      }
    });

    it("deletes no Trigger run history when a suppressed call rolls back", async () => {
      process.env.TRIGGER_BREAKER_MAX_RUNS = "1";
      try {
        const longAgo = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
        const fake = seed({
          trigger: [inboundTrigger({ maxRunsToKeep: 1 })],
          runs: [
            {
              id: "run-old",
              triggerId: "trig-1",
              entityId: "PLAT-42",
              status: "success",
              startedAt: longAgo,
              completedAt: longAgo,
            },
            {
              id: "run-recent",
              triggerId: "trig-1",
              entityId: "PLAT-42",
              status: "success",
              startedAt: new Date(NOW.getTime() - 60_000),
            },
          ],
        });
        vi.mocked(nanoid).mockReturnValueOnce("run-suppressed");
        const handle = fake.handle as {
          transaction: (
            callback: (tx: unknown) => Promise<unknown>,
          ) => Promise<unknown>;
        };
        const transaction = handle.transaction;
        handle.transaction = (callback) =>
          transaction(async (tx) => {
            await callback(tx);
            throw new Error("commit failed");
          });

        await expect(
          acceptInboundCall(
            target(),
            config,
            { issueKey: "PLAT-42" },
            settings,
          ),
        ).rejects.toThrow("commit failed");

        expect(fake.tables.trigger_run.map((run) => run.id).sort()).toEqual([
          "run-old",
          "run-recent",
        ]);
        expect(mockDeletePrefix).not.toHaveBeenCalled();
      } finally {
        delete process.env.TRIGGER_BREAKER_MAX_RUNS;
      }
    });

    it("counts the whole Trigger when no record key is marked", async () => {
      const unkeyed = { ...config, recordKey: undefined };
      const fake = seed();
      await acceptInboundCall(target(), unkeyed, { issueKey: "A" }, settings);
      await acceptInboundCall(target(), unkeyed, { issueKey: "A" }, settings);

      expect(fireTrigger).toHaveBeenCalledTimes(2);
      expect(fake.tables.trigger_run.map((run) => run.entityId)).toEqual([
        "trig-1",
        "trig-1",
      ]);
    });

    it("refuses past the concurrency cap without writing a row, and frees the slot when a run ends", async () => {
      let finish: () => void = () => {};
      vi.mocked(fireTrigger).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve("ran");
          }),
      );
      const fake = seed();
      const one = { ...settings, maxConcurrentRuns: 1 };

      await acceptInboundCall(target(), config, { issueKey: "A" }, one);
      expect(
        await acceptInboundCall(target(), config, { issueKey: "B" }, one),
      ).toEqual({ outcome: "rate_limited" });
      expect(fake.tables.trigger_run).toHaveLength(1);

      finish();
      await flushAsyncWork();
      expect(
        (await acceptInboundCall(target(), config, { issueKey: "B" }, one))
          .outcome,
      ).toBe("accepted");
    });

    it("frees the slot when a run fails", async () => {
      let finish: () => void = () => {};
      vi.mocked(fireTrigger).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve("failed");
          }),
      );
      const fake = seed();
      const one = { ...settings, maxConcurrentRuns: 1 };

      await acceptInboundCall(target(), config, { issueKey: "A" }, one);
      expect(
        await acceptInboundCall(target(), config, { issueKey: "B" }, one),
      ).toEqual({ outcome: "rate_limited" });

      finish();
      await flushAsyncWork();
      expect(
        (await acceptInboundCall(target(), config, { issueKey: "B" }, one))
          .outcome,
      ).toBe("accepted");
      expect(fake.tables.trigger_run).toHaveLength(2);
    });
  });

  describe("acceptInboundCall at the concurrency cap", () => {
    const one = { ...settings, maxConcurrentRuns: 1 };
    const holdTheOnlySlot = async () => {
      vi.mocked(fireTrigger).mockImplementationOnce(
        () => new Promise(() => {}),
      );
      vi.mocked(nanoid).mockReturnValueOnce("run-holding");
      await acceptInboundCall(target(), config, { issueKey: "HOLD" }, one);
    };

    it("still returns a record's active run, since a deduplicated call starts none", async () => {
      seed({
        runs: [
          {
            id: "run-active",
            triggerId: "trig-1",
            entityId: "PLAT-42",
            status: "running",
            startedAt: NOW,
          },
        ],
      });
      await holdTheOnlySlot();

      expect(
        await acceptInboundCall(target(), config, { issueKey: "PLAT-42" }, one),
      ).toEqual({ outcome: "deduplicated", runId: "run-active" });
      expect(
        (await acceptInboundCall(target(), config, { issueKey: "PLAT-7" }, one))
          .outcome,
      ).toBe("rate_limited");
    });

    it("still records a breaker trip, since a suppressed call starts no run", async () => {
      process.env.TRIGGER_BREAKER_MAX_RUNS = "1";
      try {
        seed({
          runs: [
            {
              id: "r1",
              triggerId: "trig-1",
              entityId: "PLAT-42",
              status: "success",
              startedAt: new Date(NOW.getTime() - 60_000),
            },
          ],
        });
        await holdTheOnlySlot();
        vi.mocked(nanoid).mockReturnValueOnce("run-suppressed");

        expect(
          await acceptInboundCall(
            target(),
            config,
            { issueKey: "PLAT-42" },
            one,
          ),
        ).toEqual({ outcome: "suppressed", runId: "run-suppressed" });
        expect(
          (
            await acceptInboundCall(
              target(),
              config,
              { issueKey: "PLAT-7" },
              one,
            )
          ).outcome,
        ).toBe("rate_limited");
      } finally {
        delete process.env.TRIGGER_BREAKER_MAX_RUNS;
      }
    });

    it("gives the slot back when writing the pending row fails", async () => {
      let failedOnce = false;
      seedDb(
        {
          trigger: [inboundTrigger()],
          workspace: [{ id: "ws-1", organizationId: "org-1" }],
          organization: [{ id: "org-1", inboundTriggerGate: "all" }],
          trigger_run: [],
        },
        {
          onInsert: (table) => {
            if (table === "trigger_run" && !failedOnce) {
              failedOnce = true;
              throw new Error("insert failed");
            }
          },
        },
      );

      await expect(
        acceptInboundCall(target(), config, { issueKey: "A" }, one),
      ).rejects.toThrow("insert failed");
      expect(
        (await acceptInboundCall(target(), config, { issueKey: "A" }, one))
          .outcome,
      ).toBe("accepted");
    });
  });

  describe("touchInboundTrigger", () => {
    it("writes at most once a minute per Trigger and column", async () => {
      const fake = seed();

      await touchInboundTrigger("trig-1", "lastUsedAt", NOW);
      expect(fake.tables.trigger[0].lastUsedAt).toEqual(NOW);
      expect(writes(fake)).toBe(1);

      const soon = new Date(NOW.getTime() + 30_000);
      await touchInboundTrigger("trig-1", "lastUsedAt", soon);
      expect(fake.tables.trigger[0].lastUsedAt).toEqual(NOW);

      await touchInboundTrigger("trig-1", "lastRejectedAt", soon);
      expect(fake.tables.trigger[0].lastRejectedAt).toEqual(soon);
      expect(writes(fake)).toBe(2);

      const later = new Date(NOW.getTime() + 61_000);
      await touchInboundTrigger("trig-1", "lastUsedAt", later);
      expect(fake.tables.trigger[0].lastUsedAt).toEqual(later);
      expect(writes(fake)).toBe(3);
    });

    it("forgets touches older than a minute, so a Trigger is written again", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({ id: "trig-a" }),
          inboundTrigger({ id: "trig-b" }),
          inboundTrigger({ id: "trig-c" }),
        ],
      });
      const ids = ["trig-a", "trig-b", "trig-c"];
      const half = new Date(NOW.getTime() + 30_000);
      const after = new Date(NOW.getTime() + 61_000);

      for (const id of ids) await touchInboundTrigger(id, "lastUsedAt", NOW);
      expect(fake.tables.trigger.map((row) => row.lastUsedAt)).toEqual([
        NOW,
        NOW,
        NOW,
      ]);
      expect(writes(fake)).toBe(3);

      for (const id of ids) await touchInboundTrigger(id, "lastUsedAt", half);
      expect(fake.tables.trigger.map((row) => row.lastUsedAt)).toEqual([
        NOW,
        NOW,
        NOW,
      ]);
      expect(writes(fake)).toBe(3);

      for (const id of ids) await touchInboundTrigger(id, "lastUsedAt", after);
      expect(fake.tables.trigger.map((row) => row.lastUsedAt)).toEqual([
        after,
        after,
        after,
      ]);
      expect(writes(fake)).toBe(6);
    });
  });

  describe("logInboundCall", () => {
    it("writes every documented field on every line, null where it does not apply", () => {
      logInboundCall({
        triggerId: "nope",
        outcome: "rejected",
        reason: "unknown_trigger",
      });
      expect(mockLogger.info).toHaveBeenCalledWith(
        {
          organizationId: null,
          workspaceId: null,
          triggerId: "nope",
          outcome: "rejected",
          reason: "unknown_trigger",
          runId: null,
          deduplicated: null,
          recordKey: null,
        },
        "Inbound trigger call",
      );
    });
  });

  describe("expiry reminders", () => {
    const token = (createdDaysAgo: number, expiresInDays: number) => ({
      tokenCreatedAt: new Date(NOW.getTime() - createdDaysAgo * DAY),
      tokenExpiresAt: new Date(NOW.getTime() + expiresInDays * DAY),
    });

    it("is owed 30 days out, then 7 days out", () => {
      expect(dueReminder(token(60, 31), NOW)).toBeNull();
      expect(dueReminder(token(60, 30), NOW)).toBe("expiring_30");
      expect(dueReminder(token(60, 8), NOW)).toBe("expiring_30");
      expect(dueReminder(token(83, 7), NOW)).toBe("expiring_7");
      expect(dueReminder(token(90, 0), NOW)).toBeNull();
    });

    it("skips a reminder that would fall before the token was created", () => {
      expect(dueReminder(token(0, 30), NOW)).toBeNull();
      expect(dueReminder(token(1, 29), NOW)).toBeNull();
      expect(dueReminder(token(23, 7), NOW)).toBe("expiring_7");
    });

    it("sends each reminder once, recorded on the Trigger", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({
            tokenCreatedAt: new Date(NOW.getTime() - 70 * DAY),
            tokenExpiresAt: new Date(NOW.getTime() + 20 * DAY),
          }),
        ],
      });

      await sendInboundTokenReminders(NOW);
      await sendInboundTokenReminders(NOW);
      expect(createNotification).toHaveBeenCalledTimes(1);
      expect(fake.tables.trigger[0].tokenNotice).toBe("expiring_30");

      const weekOut = new Date(NOW.getTime() + 14 * DAY);
      await sendInboundTokenReminders(weekOut);
      expect(createNotification).toHaveBeenCalledTimes(2);
      expect(fake.tables.trigger[0].tokenNotice).toBe("expiring_7");
    });

    it("sends a reminder again on the next sweep when its Notification could not be posted", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({
            tokenCreatedAt: new Date(NOW.getTime() - 70 * DAY),
            tokenExpiresAt: new Date(NOW.getTime() + 20 * DAY),
          }),
        ],
      });
      vi.mocked(createNotification).mockRejectedValueOnce(new Error("db down"));

      await sendInboundTokenReminders(NOW);
      expect(fake.tables.trigger[0].tokenNotice).toBeNull();

      await sendInboundTokenReminders(NOW);
      expect(createNotification).toHaveBeenCalledTimes(2);
      expect(fake.tables.trigger[0].tokenNotice).toBe("expiring_30");
    });

    it("keeps sending the other Triggers' reminders when one fails", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({
            id: "trig-1",
            tokenCreatedAt: new Date(NOW.getTime() - 70 * DAY),
            tokenExpiresAt: new Date(NOW.getTime() + 20 * DAY),
          }),
          inboundTrigger({
            id: "trig-2",
            tokenCreatedAt: new Date(NOW.getTime() - 70 * DAY),
            tokenExpiresAt: new Date(NOW.getTime() + 20 * DAY),
          }),
        ],
      });
      vi.mocked(createNotification).mockRejectedValueOnce(new Error("db down"));

      await sendInboundTokenReminders(NOW);

      expect(createNotification).toHaveBeenCalledTimes(2);
      expect(fake.tables.trigger.map((t) => t.tokenNotice)).toEqual([
        null,
        "expiring_30",
      ]);
    });

    it("tells the Owner about an expired token on a later call when the first notice could not be posted", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({ tokenExpiresAt: new Date(NOW.getTime() - 1) }),
        ],
      });
      vi.mocked(createNotification).mockRejectedValueOnce(new Error("db down"));

      await authenticateInboundCall("trig-1", `Bearer ${TOKEN}`);
      expect(fake.tables.trigger[0].tokenNotice).toBeNull();

      await authenticateInboundCall("trig-1", `Bearer ${TOKEN}`);
      expect(createNotification).toHaveBeenCalledTimes(2);
      expect(fake.tables.trigger[0].tokenNotice).toBe("expired");
    });

    it("skips revoked tokens and Triggers of other types", async () => {
      seed({
        trigger: [
          inboundTrigger({ id: "revoked", tokenHash: null }),
          inboundTrigger({ id: "cron", type: "cron" }),
        ],
      });
      await sendInboundTokenReminders(new Date(NOW.getTime() + 60 * DAY));
      expect(createNotification).not.toHaveBeenCalled();
    });
  });

  describe("Org Admin oversight", () => {
    it("lists the Organization's Inbound Triggers with their token status, never the token", async () => {
      seed({
        trigger: [
          inboundTrigger(),
          inboundTrigger({
            id: "trig-2",
            tokenExpiresAt: new Date(NOW.getTime() + 5 * DAY),
          }),
          inboundTrigger({ id: "trig-cron", type: "cron" }),
        ],
      });

      const rows = await listOrgInboundTriggers("org-1", NOW);
      expect(rows.map((row) => [row.id, row.tokenStatus])).toEqual([
        ["trig-1", "active"],
        ["trig-2", "expiring"],
      ]);
      expect(rows[0]).toMatchObject({
        workspaceName: "Support",
        ownerName: "Owner",
      });
      expect(JSON.stringify(rows)).not.toContain(hashBearerToken(TOKEN));
      expect(await listOrgInboundTriggers("org-2", NOW)).toEqual([]);
    });

    it("classifies a token's standing", () => {
      const at = (days: number) => new Date(NOW.getTime() + days * DAY);
      expect(
        bearerTokenStatus({ tokenHash: null, tokenExpiresAt: null }, NOW),
      ).toBe("none");
      expect(
        bearerTokenStatus({ tokenHash: "h", tokenExpiresAt: at(-1) }, NOW),
      ).toBe("expired");
      expect(
        bearerTokenStatus({ tokenHash: "h", tokenExpiresAt: at(7) }, NOW),
      ).toBe("expiring");
      expect(
        bearerTokenStatus({ tokenHash: "h", tokenExpiresAt: at(8) }, NOW),
      ).toBe("active");
    });

    const SEEN = new Date(NOW.getTime() - 10 * DAY);

    it("revokes a token and tells the Owner", async () => {
      const fake = seed();

      expect(await revokeInboundTriggerToken("org-1", "trig-1", SEEN)).toBe(
        true,
      );
      expect(fake.tables.trigger[0]).toMatchObject({
        tokenHash: null,
        tokenExpiresAt: null,
        tokenNotice: null,
      });
      expect(createNotification).toHaveBeenCalledWith(
        expect.anything(),
        { orgId: "org-1", workspaceId: "ws-1", agentId: "agent-1" },
        expect.objectContaining({ title: "Inbound trigger token revoked" }),
      );

      const result = await authenticateInboundCall("trig-1", `Bearer ${TOKEN}`);
      expect(result.ok ? "ok" : result.reason).toBe("bad_token");
    });

    it("refuses, and keeps the new token, when the Owner regenerated mid-revoke", async () => {
      const fake = seed();
      const handle = fake.handle as { update: (...args: unknown[]) => unknown };
      const update = handle.update;
      handle.update = (...args: unknown[]) => {
        fake.tables.trigger[0].tokenHash = "regenerated-hash";
        handle.update = update;
        return update(...args);
      };

      await expect(
        revokeInboundTriggerToken("org-1", "trig-1", SEEN),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(fake.tables.trigger[0].tokenHash).toBe("regenerated-hash");
      expect(createNotification).not.toHaveBeenCalled();
    });

    it("refuses, and keeps the new token, when the Owner regenerated after the list loaded", async () => {
      const fake = seed({
        trigger: [
          inboundTrigger({
            tokenHash: "regenerated-hash",
            tokenCreatedAt: new Date(NOW.getTime() - DAY),
          }),
        ],
      });

      await expect(
        revokeInboundTriggerToken("org-1", "trig-1", SEEN),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(fake.tables.trigger[0].tokenHash).toBe("regenerated-hash");
      expect(createNotification).not.toHaveBeenCalled();
    });

    it("cannot reach another Organization's Trigger", async () => {
      const fake = seed();
      expect(await revokeInboundTriggerToken("org-2", "trig-1", SEEN)).toBe(
        false,
      );
      expect(fake.tables.trigger[0].tokenHash).not.toBeNull();
      expect(createNotification).not.toHaveBeenCalled();
    });
  });
  describe("Org Admin access settings", () => {
    const seedAccess = () =>
      seedDb({
        trigger: [
          inboundTrigger(),
          inboundTrigger({ id: "trig-2" }),
          inboundTrigger({ id: "trig-cron", type: "cron" }),
        ],
        workspace: [
          {
            id: "ws-1",
            organizationId: "org-1",
            ownerId: "user-1",
            name: "Support",
            inboundTriggersAllowed: true,
            updatedAt: new Date(0),
          },
          {
            id: "ws-2",
            organizationId: "org-1",
            ownerId: "user-1",
            name: "Billing",
            inboundTriggersAllowed: false,
            updatedAt: new Date(0),
          },
          {
            id: "ws-other",
            organizationId: "org-2",
            ownerId: "user-1",
            name: "Elsewhere",
            inboundTriggersAllowed: true,
            updatedAt: new Date(0),
          },
        ],
        organization: [
          { id: "org-1", name: "Acme", inboundTriggerGate: "all" },
          { id: "org-2", name: "Other", inboundTriggerGate: "all" },
        ],
        user: [{ id: "user-1", name: "Owner" }],
      });

    const allowedOf = (fake: ReturnType<typeof seedAccess>) =>
      Object.fromEntries(
        fake.tables.workspace.map((ws): [string, unknown] => [
          String(ws.id),
          ws.inboundTriggersAllowed,
        ]),
      );

    it("lists the gate and each of the Organization's Workspaces with its switch and Inbound Trigger count", async () => {
      seedAccess();

      expect(await getInboundTriggerAccess("org-1")).toEqual({
        gate: "all",
        workspaces: [
          {
            id: "ws-2",
            name: "Billing",
            ownerName: "Owner",
            allowed: false,
            count: 0,
          },
          {
            id: "ws-1",
            name: "Support",
            ownerName: "Owner",
            allowed: true,
            count: 2,
          },
        ],
      });
    });

    it("saves the gate and the switches together, leaving other Organizations alone", async () => {
      const fake = seedAccess();

      const access = await setInboundTriggerAccess(
        "org-1",
        { gate: "selected", allowedWorkspaceIds: ["ws-2"] },
        "admin-1",
      );

      expect(access.gate).toBe("selected");
      expect(fake.tables.organization[0].inboundTriggerGate).toBe("selected");
      expect(fake.tables.organization[1].inboundTriggerGate).toBe("all");
      expect(allowedOf(fake)).toEqual({
        "ws-1": false,
        "ws-2": true,
        "ws-other": true,
      });
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: "org-1",
          userId: "admin-1",
          gate: "selected",
        }),
        "Inbound trigger access changed by an Org Admin",
      );
    });

    it("turns every switch off for an empty list", async () => {
      const fake = seedAccess();

      await setInboundTriggerAccess(
        "org-1",
        { gate: "selected", allowedWorkspaceIds: [] },
        "admin-1",
      );

      expect(allowedOf(fake)).toEqual({
        "ws-1": false,
        "ws-2": false,
        "ws-other": true,
      });
    });

    it("keeps the switches when the list is null", async () => {
      const fake = seedAccess();

      await setInboundTriggerAccess(
        "org-1",
        { gate: "off", allowedWorkspaceIds: null },
        "admin-1",
      );

      expect(fake.tables.organization[0].inboundTriggerGate).toBe("off");
      expect(allowedOf(fake)).toEqual({
        "ws-1": true,
        "ws-2": false,
        "ws-other": true,
      });
    });

    it("touches only the Workspaces whose switch changed", async () => {
      const fake = seedAccess();

      await setInboundTriggerAccess(
        "org-1",
        { gate: "selected", allowedWorkspaceIds: ["ws-1", "ws-2"] },
        "admin-1",
      );

      const updatedAt = Object.fromEntries(
        fake.tables.workspace.map((ws): [string, unknown] => [
          String(ws.id),
          ws.updatedAt,
        ]),
      );
      expect(updatedAt["ws-1"]).toEqual(new Date(0));
      expect(updatedAt["ws-2"]).toEqual(NOW);
    });

    it("refuses the whole save when a listed Workspace is in another Organization", async () => {
      const fake = seedAccess();

      await expect(
        setInboundTriggerAccess(
          "org-1",
          { gate: "selected", allowedWorkspaceIds: ["ws-2", "ws-other"] },
          "admin-1",
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(fake.tables.organization[0].inboundTriggerGate).toBe("all");
      expect(allowedOf(fake)).toEqual({
        "ws-1": true,
        "ws-2": false,
        "ws-other": true,
      });
    });
  });
});
