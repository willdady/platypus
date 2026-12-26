import { describe, it, expect, vi, beforeEach } from "vitest";
import { nanoid } from "nanoid";
import { mockLogger } from "../test-setup.ts";
import { resetMockDb, seedDb, type Row, type Store } from "../test-utils.ts";

vi.mock("nanoid", { spy: true });

vi.mock("../utils/cron.ts", () => {
  const validateCronExpression = vi.fn((expr: string) => {
    if (expr === "invalid") return null;
    return new Date("2026-01-01T10:00:00Z");
  });
  return {
    validateCronExpression,
    nextCronRunAt: (config: { cronExpression: string }) =>
      validateCronExpression(config.cronExpression),
  };
});

vi.mocked(nanoid).mockReturnValue("trig-new");

import {
  createTrigger,
  deleteTrigger,
  getTrigger,
  listTriggers,
  regenerateTriggerToken,
  toPublicTrigger,
  updateTrigger,
  type TriggerCreateFields,
  type TriggerRow,
  type TriggerUpdateFields,
} from "./trigger.ts";
import { hashBearerToken } from "./bearer-token.ts";
import { getStorage } from "../storage/index.ts";
import { NotFoundError, ValidationError } from "../errors.ts";

const ctx = { orgId: "org-1", workspaceId: "ws-1" };
const NEXT_RUN = new Date("2026-01-01T10:00:00Z");

const asTool = { allowInbound: false } as const;
const everyTrigger = { enabledOnly: false, includeFired: false } as const;

const cronFields = (): TriggerCreateFields => ({
  agentId: "agent-1",
  type: "cron",
  name: "Daily",
  instruction: "Do something",
  enabled: true,
  maxRunsToKeep: 10,
  search: false,
  includeMemories: false,
  extractMemories: false,
  config: { cronExpression: "0 9 * * *", timezone: "UTC", isOneOff: false },
});

const eventFields = (): TriggerCreateFields => ({
  ...cronFields(),
  type: "event",
  name: "On Card",
  config: { events: ["card.created"] },
});

const inboundFields = (): TriggerCreateFields => ({
  ...cronFields(),
  type: "inbound",
  name: "Ready for AI",
  config: {
    inputs: [{ name: "issueKey", required: true, description: "Issue key" }],
    recordKey: "issueKey",
    tokenExpiryDays: 30,
  },
});

const triggerRow = (overrides: Row = {}): Row => ({
  id: "trig-1",
  workspaceId: "ws-1",
  agentId: "agent-1",
  type: "cron",
  name: "Daily",
  enabled: true,
  config: { cronExpression: "0 9 * * *", timezone: "UTC" },
  nextRunAt: null,
  createdAt: new Date("2026-01-01"),
  ...overrides,
});

const world = (rows: Store = {}) =>
  seedDb({
    agent: [
      { id: "agent-1", workspaceId: "ws-1", organizationId: null },
      { id: "agent-other", workspaceId: "ws-2", organizationId: null },
      { id: "shared-attached", workspaceId: null, organizationId: "org-1" },
      { id: "shared-unattached", workspaceId: null, organizationId: "org-1" },
    ],
    attachment: [
      {
        id: "att-1",
        workspaceId: "ws-1",
        resourceType: "agent",
        resourceId: "shared-attached",
      },
    ],
    kanban_board: [{ id: "board-1", workspaceId: "ws-1", name: "Board 1" }],
    kanban_column: [
      { id: "col-1", boardId: "board-1", name: "To Do" },
      { id: "col-2", boardId: "board-1", name: "In Progress" },
    ],
    ...rows,
  });

describe("trigger module", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  describe("createTrigger", () => {
    it("computes nextRunAt and inserts a cron trigger", async () => {
      const fake = world();

      const row = await createTrigger(ctx, cronFields(), asTool);

      expect(row).toMatchObject({ id: "trig-new", workspaceId: "ws-1" });
      expect(fake.tables.trigger).toEqual([
        expect.objectContaining({ id: "trig-new", nextRunAt: NEXT_RUN }),
      ]);
    });

    it("stores the normalized cron config, with its timezone filled in", async () => {
      const fake = world();

      await createTrigger(
        ctx,
        { ...cronFields(), config: { cronExpression: "0 9 * * *" } as never },
        asTool,
      );

      expect(fake.tables.trigger[0].config).toEqual({
        cronExpression: "0 9 * * *",
        timezone: "UTC",
        isOneOff: false,
      });
    });

    it("rejects an archived Agent and writes nothing", async () => {
      const fake = world({
        agent: [
          {
            id: "agent-archived",
            workspaceId: "ws-1",
            organizationId: null,
            archivedAt: "2026-01-01",
          },
        ],
      });

      await expect(
        createTrigger(
          ctx,
          { ...cronFields(), agentId: "agent-archived" },
          asTool,
        ),
      ).rejects.toThrow(
        new ValidationError("Agent not found in this workspace"),
      );
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.trigger ?? []).toHaveLength(0);
    });

    it("accepts a Shared agent attached to this workspace", async () => {
      const fake = world();

      await createTrigger(
        ctx,
        { ...cronFields(), agentId: "shared-attached" },
        asTool,
      );

      expect(fake.tables.trigger).toEqual([
        expect.objectContaining({ agentId: "shared-attached" }),
      ]);
    });

    it.each([
      ["a Shared agent not attached here", "shared-unattached"],
      ["another workspace's agent", "agent-other"],
      ["a missing agent", "agent-missing"],
    ])("rejects %s and writes nothing", async (_label, agentId) => {
      const fake = world();

      await expect(
        createTrigger(ctx, { ...cronFields(), agentId }, asTool),
      ).rejects.toThrow(
        new ValidationError("Agent not found in this workspace"),
      );
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.trigger ?? []).toHaveLength(0);
    });

    it("writes the scalar fields it is given, with no defaults of its own", async () => {
      const fake = world();

      await createTrigger(
        ctx,
        {
          ...cronFields(),
          enabled: false,
          maxRunsToKeep: 3,
          search: true,
          includeMemories: true,
        },
        asTool,
      );

      expect(fake.tables.trigger[0]).toMatchObject({
        enabled: false,
        maxRunsToKeep: 3,
        search: true,
        includeMemories: true,
      });
    });

    it("throws ValidationError for an invalid cron expression", async () => {
      world();
      await expect(
        createTrigger(
          ctx,
          {
            ...cronFields(),
            config: {
              cronExpression: "invalid",
              timezone: "UTC",
              isOneOff: false,
            },
          },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError when cronExpression is missing", async () => {
      world();
      await expect(
        createTrigger(ctx, { ...cronFields(), config: {} as never }, asTool),
      ).rejects.toThrow(ValidationError);
    });

    it("inserts an event trigger with a full filters shape (columnId, changedFields)", async () => {
      const fake = world();
      const config: TriggerCreateFields["config"] = {
        events: ["card.created", "card.updated"],
        filters: {
          boardId: "board-1",
          columnId: "col-1",
          changedFields: ["title", "body"],
        },
      };

      await createTrigger(ctx, { ...eventFields(), config }, asTool);

      expect(fake.tables.trigger[0]).toMatchObject({
        config,
        nextRunAt: null,
      });
    });

    it("rejects a filter board id that does not exist in this workspace", async () => {
      const fake = world({ trigger: [] });
      const config: TriggerCreateFields["config"] = {
        events: ["card.created"],
        filters: { boardId: "board-missing" },
      };

      await expect(
        createTrigger(ctx, { ...eventFields(), config }, asTool),
      ).rejects.toThrow(NotFoundError);
      expect(fake.tables.trigger).toHaveLength(0);
    });

    it("rejects a filter board that belongs to another workspace", async () => {
      world({
        kanban_board: [
          { id: "board-1", workspaceId: "ws-1", name: "Board 1" },
          { id: "board-foreign", workspaceId: "ws-2", name: "Foreign" },
        ],
      });
      const config: TriggerCreateFields["config"] = {
        events: ["card.created"],
        filters: { boardId: "board-foreign" },
      };

      const create = createTrigger(ctx, { ...eventFields(), config }, asTool);
      await expect(create).rejects.toThrow(NotFoundError);
      await expect(create).rejects.toThrow(/Board not found/);
    });

    it("rejects a column that does not belong to the selected board", async () => {
      world({
        kanban_board: [
          { id: "board-1", workspaceId: "ws-1", name: "Board 1" },
          { id: "board-2", workspaceId: "ws-1", name: "Board 2" },
        ],
        kanban_column: [
          { id: "col-1", boardId: "board-1", name: "To Do" },
          { id: "col-9", boardId: "board-2", name: "Other" },
        ],
      });
      const config: TriggerCreateFields["config"] = {
        events: ["card.created"],
        filters: { boardId: "board-1", columnId: "col-9" },
      };

      const create = createTrigger(ctx, { ...eventFields(), config }, asTool);
      await expect(create).rejects.toThrow(ValidationError);
      await expect(create).rejects.toThrow(
        /does not belong to the selected board/,
      );
    });

    it("throws ValidationError for an empty events array", async () => {
      world();
      await expect(
        createTrigger(
          ctx,
          { ...eventFields(), config: { events: [] } },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for an event name outside the real enum", async () => {
      world();
      await expect(
        createTrigger(
          ctx,
          {
            ...eventFields(),
            config: { events: ["card.commented"] as never },
          },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for a filters object with an unknown-shaped field", async () => {
      world();
      await expect(
        createTrigger(
          ctx,
          {
            ...eventFields(),
            config: {
              events: ["card.created"],
              filters: { changedFields: "not-an-array" as never },
            },
          },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for an unrecognized trigger type", async () => {
      world();
      await expect(
        createTrigger(
          ctx,
          { ...cronFields(), type: "invalid" as never },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe("updateTrigger", () => {
    it("throws NotFoundError when the trigger doesn't exist in this workspace", async () => {
      const fake = world({
        trigger: [triggerRow({ workspaceId: "ws-2", name: "Theirs" })],
      });

      await expect(
        updateTrigger(ctx, "trig-1", { name: "x" }, asTool),
      ).rejects.toThrow(NotFoundError);
      expect(fake.tables.trigger[0].name).toBe("Theirs");
    });

    it("checks the trigger exists before the agent", async () => {
      world();

      await expect(
        updateTrigger(
          ctx,
          "trig-missing",
          { agentId: "agent-missing" },
          asTool,
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it.each(["shared-unattached", "agent-other"])(
      "rejects an agent change to %s and leaves the row unchanged",
      async (agentId) => {
        const fake = world({ trigger: [triggerRow()] });

        await expect(
          updateTrigger(ctx, "trig-1", { agentId, name: "Renamed" }, asTool),
        ).rejects.toThrow(
          new ValidationError("Agent not found in this workspace"),
        );
        expect(fake.tables.trigger[0]).toMatchObject({
          agentId: "agent-1",
          name: "Daily",
        });
      },
    );

    it("accepts an agent change to a Shared agent attached here", async () => {
      const fake = world({ trigger: [triggerRow()] });

      await updateTrigger(
        ctx,
        "trig-1",
        { agentId: "shared-attached" },
        asTool,
      );

      expect(fake.tables.trigger[0].agentId).toBe("shared-attached");
    });

    it("does not check the agent when agentId is omitted", async () => {
      const fake = world({
        trigger: [triggerRow({ agentId: "agent-deleted" })],
      });

      await updateTrigger(ctx, "trig-1", { name: "Renamed" }, asTool);

      expect(fake.tables.trigger[0].name).toBe("Renamed");
    });

    it("writes every scalar field the update carries", async () => {
      const fake = world({ trigger: [triggerRow()] });

      await updateTrigger(
        ctx,
        "trig-1",
        {
          description: "About it",
          instruction: "Do the other thing",
          enabled: false,
          maxRunsToKeep: 3,
          search: true,
          includeMemories: true,
        },
        asTool,
      );

      expect(fake.tables.trigger[0]).toMatchObject({
        description: "About it",
        instruction: "Do the other thing",
        enabled: false,
        maxRunsToKeep: 3,
        search: true,
        includeMemories: true,
        updatedAt: expect.any(Date) as unknown,
      });
    });

    it("recomputes nextRunAt when a cron trigger's config changes", async () => {
      const fake = world({ trigger: [triggerRow()] });

      const row = await updateTrigger(
        ctx,
        "trig-1",
        {
          name: "Updated",
          config: {
            cronExpression: "0 10 * * *",
            timezone: "UTC",
            isOneOff: false,
          },
        },
        asTool,
      );

      expect(row).toMatchObject({ name: "Updated", nextRunAt: NEXT_RUN });
      expect(fake.tables.trigger[0].nextRunAt).toEqual(NEXT_RUN);
    });

    it("leaves nextRunAt untouched when a cron trigger is disabled", async () => {
      const stale = new Date("2020-01-01T00:00:00Z");
      const fake = world({ trigger: [triggerRow({ nextRunAt: stale })] });

      await updateTrigger(ctx, "trig-1", { enabled: false }, asTool);

      expect(fake.tables.trigger[0].nextRunAt).toEqual(stale);
    });

    it("recomputes nextRunAt when a disabled cron trigger is enabled", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            enabled: false,
            nextRunAt: new Date("2020-01-01T00:00:00Z"),
          }),
        ],
      });

      await updateTrigger(ctx, "trig-1", { enabled: true }, asTool);

      expect(fake.tables.trigger[0].nextRunAt).toEqual(NEXT_RUN);
    });

    it("leaves nextRunAt untouched when an already-enabled cron trigger is updated", async () => {
      const current = new Date("2026-06-01T09:00:00Z");
      const fake = world({ trigger: [triggerRow({ nextRunAt: current })] });

      await updateTrigger(
        ctx,
        "trig-1",
        { enabled: true, name: "Renamed" },
        asTool,
      );

      expect(fake.tables.trigger[0].nextRunAt).toEqual(current);
    });

    it("does not recompute nextRunAt when an event trigger is enabled", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            type: "event",
            enabled: false,
            config: { events: ["card.created"] },
          }),
        ],
      });

      await updateTrigger(ctx, "trig-1", { enabled: true }, asTool);

      expect(fake.tables.trigger[0].nextRunAt).toBeNull();
    });

    it("throws ValidationError for an invalid cron expression on update", async () => {
      world({ trigger: [triggerRow()] });

      await expect(
        updateTrigger(
          ctx,
          "trig-1",
          {
            config: {
              cronExpression: "invalid",
              timezone: "UTC",
              isOneOff: false,
            },
          },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("repairs a malformed stored config with a supplied one", async () => {
      const fake = world({ trigger: [triggerRow({ config: { bogus: 1 } })] });
      const config = { cronExpression: "0 9 * * *", timezone: "UTC" };

      await updateTrigger(ctx, "trig-1", { config }, asTool);

      expect(fake.tables.trigger[0]).toMatchObject({
        config: { ...config, isOneOff: false },
        nextRunAt: NEXT_RUN,
      });
    });

    it("clears nextRunAt when switching to event type", async () => {
      const fake = world({ trigger: [triggerRow({ nextRunAt: NEXT_RUN })] });

      await updateTrigger(
        ctx,
        "trig-1",
        {
          type: "event",
          config: { events: ["card.created"] },
        },
        asTool,
      );

      expect(fake.tables.trigger[0]).toMatchObject({
        type: "event",
        nextRunAt: null,
      });
    });

    it("throws ValidationError when flipping to event type without a config", async () => {
      world({ trigger: [triggerRow()] });

      await expect(
        updateTrigger(ctx, "trig-1", { type: "event" }, asTool),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError when flipping to cron type without a config", async () => {
      world({
        trigger: [
          triggerRow({ type: "event", config: { events: ["card.created"] } }),
        ],
      });

      await expect(
        updateTrigger(ctx, "trig-1", { type: "cron" }, asTool),
      ).rejects.toThrow(ValidationError);
    });

    it("accepts a no-op event type on update, leaving the stored config alone", async () => {
      const config = { events: ["card.created"], filters: { boardId: "b-1" } };
      const fake = world({ trigger: [triggerRow({ type: "event", config })] });

      await updateTrigger(
        ctx,
        "trig-1",
        { type: "event", name: "renamed" },
        asTool,
      );

      expect(fake.tables.trigger[0]).toMatchObject({ name: "renamed", config });
    });

    it("throws ValidationError for an empty events array on update", async () => {
      world({
        trigger: [
          triggerRow({ type: "event", config: { events: ["card.created"] } }),
        ],
      });

      await expect(
        updateTrigger(ctx, "trig-1", { config: { events: [] } }, asTool),
      ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for an event name outside the real enum on update", async () => {
      world({
        trigger: [
          triggerRow({ type: "event", config: { events: ["card.created"] } }),
        ],
      });

      await expect(
        updateTrigger(
          ctx,
          "trig-1",
          {
            config: { events: ["card.commented"] as never },
          },
          asTool,
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("round-trips a columnId/changedFields filter through a full-replace config update", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            type: "event",
            config: {
              events: ["card.created"],
              filters: { boardId: "board-1" },
            },
          }),
        ],
      });
      const newConfig: TriggerUpdateFields["config"] = {
        events: ["card.updated"],
        filters: {
          boardId: "board-1",
          columnId: "col-2",
          changedFields: ["priority"],
        },
      };

      await updateTrigger(ctx, "trig-1", { config: newConfig }, asTool);

      expect(fake.tables.trigger[0].config).toEqual(newConfig);
    });

    it("replaces config wholesale rather than merging — omitting filters on update drops the old ones", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            type: "event",
            config: {
              events: ["card.created"],
              filters: { boardId: "board-1", columnId: "col-1" },
            },
          }),
        ],
      });

      await updateTrigger(
        ctx,
        "trig-1",
        {
          config: { events: ["card.created", "card.updated"] },
        },
        asTool,
      );

      expect(fake.tables.trigger[0].config).toEqual({
        events: ["card.created", "card.updated"],
      });
    });

    it("does not re-validate unchanged legacy filter refs on an unrelated config edit", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            type: "event",
            config: {
              events: ["card.created"],
              filters: { boardId: "board-legacy" },
            },
          }),
        ],
      });

      await expect(
        updateTrigger(
          ctx,
          "trig-1",
          {
            config: {
              events: ["card.updated"],
              filters: { boardId: "board-legacy" },
            },
          },
          asTool,
        ),
      ).resolves.toBeDefined();
      expect(fake.tables.trigger[0].config).toMatchObject({
        events: ["card.updated"],
      });
    });

    it("rejects a changed filter ref that no longer resolves", async () => {
      world({
        trigger: [
          triggerRow({
            type: "event",
            config: {
              events: ["card.created"],
              filters: { boardId: "board-1" },
            },
          }),
        ],
      });

      await expect(
        updateTrigger(
          ctx,
          "trig-1",
          {
            config: {
              events: ["card.created"],
              filters: { boardId: "board-missing" },
            },
          },
          asTool,
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("listTriggers", () => {
    const rows = () => ({
      trigger: [
        triggerRow({ id: "old", createdAt: new Date("2026-01-01") }),
        triggerRow({
          id: "new-off",
          enabled: false,
          createdAt: new Date("2026-03-01"),
        }),
        triggerRow({ id: "mid", createdAt: new Date("2026-02-01") }),
        triggerRow({
          id: "theirs",
          workspaceId: "ws-2",
          createdAt: new Date("2026-04-01"),
        }),
      ],
    });

    it("returns only this workspace's triggers, newest first", async () => {
      world(rows());

      const result = await listTriggers(ctx, everyTrigger);

      expect(result.map((t) => t.id)).toEqual(["new-off", "mid", "old"]);
    });

    it("filters to enabled triggers with enabledOnly", async () => {
      world(rows());

      const result = await listTriggers(ctx, {
        enabledOnly: true,
        includeFired: false,
      });

      expect(result.map((t) => t.id)).toEqual(["mid", "old"]);
    });
  });

  describe("one-off triggers", () => {
    const oneOffConfig = {
      cronExpression: "0 9 1 1 *",
      timezone: "UTC",
      isOneOff: true,
    };
    const oneOffFields = (): TriggerCreateFields => ({
      ...cronFields(),
      config: oneOffConfig,
    });
    const pending = (n: number, over: Row = {}) =>
      Array.from({ length: n }, (_, i) =>
        triggerRow({ id: `once-${i}`, config: oneOffConfig, ...over }),
      );
    const fired = (over: Row = {}) =>
      triggerRow({
        id: "fired",
        config: oneOffConfig,
        enabled: false,
        firedAt: new Date("2026-01-01T09:00:00Z"),
        ...over,
      });

    it("refuses the 51st pending One-off in a workspace, naming the limit", async () => {
      world({ trigger: pending(50) });

      await expect(createTrigger(ctx, oneOffFields(), asTool)).rejects.toThrow(
        ValidationError,
      );
      await expect(createTrigger(ctx, oneOffFields(), asTool)).rejects.toThrow(
        /50/,
      );
    });

    it("counts a One-off disabled before it fired, but not a fired one or another workspace's", async () => {
      const fake = world({
        trigger: [
          ...pending(48),
          triggerRow({ id: "off", config: oneOffConfig, enabled: false }),
          fired(),
          triggerRow({
            id: "theirs",
            workspaceId: "ws-2",
            config: oneOffConfig,
          }),
        ],
      });

      await createTrigger(ctx, oneOffFields(), asTool);

      await expect(createTrigger(ctx, oneOffFields(), asTool)).rejects.toThrow(
        /50/,
      );
      expect(fake.tables.trigger).toHaveLength(52);
    });

    it("refuses converting a recurring Trigger into a One-off past the limit", async () => {
      world({ trigger: [...pending(50), triggerRow()] });

      await expect(
        updateTrigger(ctx, "trig-1", { config: oneOffConfig }, asTool),
      ).rejects.toThrow(/50/);
    });

    it("lets a pending One-off at the limit be edited", async () => {
      world({ trigger: pending(50) });

      await expect(
        updateTrigger(
          ctx,
          "once-0",
          { config: oneOffConfig, name: "Renamed" },
          asTool,
        ),
      ).resolves.toMatchObject({ name: "Renamed" });
    });

    it.each([
      ["re-enabling", { enabled: true }],
      [
        "rescheduling",
        { config: { ...oneOffConfig, cronExpression: "0 10 1 1 *" } },
      ],
      ["making it recurring", { config: { ...oneOffConfig, isOneOff: false } }],
      [
        "changing its type",
        { type: "event", config: { events: ["card.created"] } },
      ],
    ] as [string, TriggerUpdateFields][])(
      "refuses %s a fired One-off",
      async (_label, fields) => {
        world({ trigger: [fired()] });

        await expect(
          updateTrigger(ctx, "fired", fields, asTool),
        ).rejects.toThrow(ValidationError);
      },
    );

    it("allows renaming a fired One-off with its config unchanged, and deleting it", async () => {
      world({ trigger: [fired()] });

      await expect(
        updateTrigger(
          ctx,
          "fired",
          {
            name: "Renamed",
            enabled: false,
            config: oneOffConfig,
          },
          asTool,
        ),
      ).resolves.toMatchObject({ name: "Renamed", enabled: false });
      await expect(deleteTrigger(ctx, "fired", asTool)).resolves.toBe(true);
    });

    it("hides fired One-offs from the list unless includeFired is set", async () => {
      world({ trigger: [fired(), triggerRow()] });

      expect((await listTriggers(ctx, everyTrigger)).map((t) => t.id)).toEqual([
        "trig-1",
      ]);
      expect(
        (
          await listTriggers(ctx, { enabledOnly: false, includeFired: true })
        ).map((t) => t.id),
      ).toEqual(["fired", "trig-1"]);
    });

    it("lists each Trigger with its newest run's status and start time", async () => {
      world({
        trigger: [fired(), triggerRow()],
        trigger_run: [
          {
            id: "r-old",
            triggerId: "fired",
            status: "running",
            startedAt: new Date("2026-01-01T09:00:00Z"),
          },
          {
            id: "r-new",
            triggerId: "fired",
            status: "failed",
            startedAt: new Date("2026-01-02T09:00:00Z"),
          },
        ],
      });

      const result = await listTriggers(ctx, {
        enabledOnly: false,
        includeFired: true,
      });

      expect(
        result.map(({ id, lastRunStatus, lastRunStartedAt }) => ({
          id,
          lastRunStatus,
          lastRunStartedAt,
        })),
      ).toEqual([
        {
          id: "fired",
          lastRunStatus: "failed",
          lastRunStartedAt: new Date("2026-01-02T09:00:00Z"),
        },
        { id: "trig-1", lastRunStatus: null, lastRunStartedAt: null },
      ]);
    });
  });

  describe("getTrigger", () => {
    it("returns this workspace's trigger", async () => {
      world({ trigger: [triggerRow()] });

      expect(await getTrigger(ctx, "trig-1")).toMatchObject({ id: "trig-1" });
    });

    it("throws NotFoundError for another workspace's trigger", async () => {
      world({ trigger: [triggerRow({ workspaceId: "ws-2" })] });

      await expect(getTrigger(ctx, "trig-1")).rejects.toThrow(NotFoundError);
    });
  });

  describe("deleteTrigger", () => {
    it("deletes this workspace's trigger", async () => {
      const fake = world({ trigger: [triggerRow()] });

      expect(await deleteTrigger(ctx, "trig-1", asTool)).toBe(true);
      expect(fake.tables.trigger).toHaveLength(0);
    });

    it("returns false and leaves another workspace's trigger intact", async () => {
      const fake = world({ trigger: [triggerRow({ workspaceId: "ws-2" })] });

      expect(await deleteTrigger(ctx, "trig-1", asTool)).toBe(false);
      expect(fake.tables.trigger).toHaveLength(1);
    });

    it("deletes the stored files under each run Session's prefix", async () => {
      world({
        trigger: [triggerRow()],
        trigger_run: [
          { id: "run-1", triggerId: "trig-1" },
          { id: "run-2", triggerId: "trig-1" },
        ],
      });
      const deletePrefix = vi
        .spyOn(getStorage(), "deletePrefix")
        .mockResolvedValue(undefined);

      expect(await deleteTrigger(ctx, "trig-1", asTool)).toBe(true);

      expect(deletePrefix.mock.calls.map(([prefix]) => prefix).sort()).toEqual([
        "org-1/ws-1/run-1/",
        "org-1/ws-1/run-2/",
      ]);
      deletePrefix.mockRestore();
    });

    it("deletes the stored files of the Trigger's delegated Sessions, and nothing else", async () => {
      world({
        trigger: [triggerRow()],
        trigger_run: [{ id: "run-1", triggerId: "trig-1" }],
        agent_session: [
          {
            id: "run-1",
            workspaceId: "ws-1",
            agentId: "agent-1",
            parentAgentSessionId: null,
          },
          {
            id: "del-1",
            workspaceId: "ws-1",
            agentId: "agent-1",
            parentAgentSessionId: "run-1",
          },
          {
            id: "other",
            workspaceId: "ws-1",
            agentId: "agent-1",
            parentAgentSessionId: null,
          },
        ],
      });
      const deletePrefix = vi
        .spyOn(getStorage(), "deletePrefix")
        .mockResolvedValue(undefined);

      expect(await deleteTrigger(ctx, "trig-1", asTool)).toBe(true);

      expect(deletePrefix.mock.calls.map(([prefix]) => prefix).sort()).toEqual([
        "org-1/ws-1/del-1/",
        "org-1/ws-1/run-1/",
      ]);
      deletePrefix.mockRestore();
    });

    it("leaves another workspace's run files alone", async () => {
      world({
        trigger: [triggerRow({ workspaceId: "ws-2" })],
        trigger_run: [{ id: "run-1", triggerId: "trig-1" }],
      });
      const deletePrefix = vi
        .spyOn(getStorage(), "deletePrefix")
        .mockResolvedValue(undefined);

      expect(await deleteTrigger(ctx, "trig-1", asTool)).toBe(false);

      expect(deletePrefix).not.toHaveBeenCalled();
      deletePrefix.mockRestore();
    });

    it("logs a storage failure without failing the delete", async () => {
      world({
        trigger: [triggerRow()],
        trigger_run: [{ id: "run-1", triggerId: "trig-1" }],
      });
      const deletePrefix = vi
        .spyOn(getStorage(), "deletePrefix")
        .mockRejectedValue(new Error("storage down"));

      await expect(deleteTrigger(ctx, "trig-1", asTool)).resolves.toBe(true);

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ prefix: "org-1/ws-1/run-1/" }),
        "Failed to delete files from storage",
      );
      deletePrefix.mockRestore();
    });

    it("refuses an Inbound Trigger unless the caller is the Owner's surface", async () => {
      const fake = world({ trigger: [triggerRow({ type: "inbound" })] });

      await expect(deleteTrigger(ctx, "trig-1", asTool)).rejects.toThrow(
        ValidationError,
      );
      expect(fake.tables.trigger).toHaveLength(1);

      expect(await deleteTrigger(ctx, "trig-1", { allowInbound: true })).toBe(
        true,
      );
      expect(fake.tables.trigger).toHaveLength(0);
    });
  });

  describe("inbound triggers", () => {
    const DAY = 24 * 60 * 60 * 1000;

    it("is refused unless the caller is the Owner's surface", async () => {
      const fake = world();

      await expect(createTrigger(ctx, inboundFields(), asTool)).rejects.toThrow(
        ValidationError,
      );
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.trigger ?? []).toEqual([]);
    });

    it("issues a token once and stores only its hash, with the chosen lifetime", async () => {
      const fake = world();

      const row = await createTrigger(ctx, inboundFields(), {
        allowInbound: true,
      });

      expect(row.issuedToken).toMatch(/^pit_[A-Za-z0-9_-]{43}$/);
      const [stored] = fake.tables.trigger;
      expect(stored.tokenHash).toBe(hashBearerToken(row.issuedToken!));
      expect(JSON.stringify(stored)).not.toContain(row.issuedToken!);
      const lifetime =
        (stored.tokenExpiresAt as Date).getTime() -
        (stored.tokenCreatedAt as Date).getTime();
      expect(lifetime).toBe(30 * DAY);
      expect(stored.nextRunAt).toBeNull();
    });

    it("issues no token when the create opts out, as a Clone does", async () => {
      const fake = world();

      const row = await createTrigger(
        ctx,
        { ...inboundFields(), issueToken: false },
        { allowInbound: true },
      );

      expect(row.issuedToken).toBeUndefined();
      const [stored] = fake.tables.trigger;
      expect(stored.tokenHash ?? null).toBeNull();
      expect(stored.tokenCreatedAt ?? null).toBeNull();
      expect(stored.tokenExpiresAt ?? null).toBeNull();
      expect(toPublicTrigger(stored as TriggerRow).tokenStatus).toBe("none");
    });

    it.each([
      [
        "a record key naming an optional input",
        {
          inputs: [{ name: "issueKey", required: false }],
          recordKey: "issueKey",
        },
      ],
      ["a record key naming no input", { inputs: [], recordKey: "issueKey" }],
      ["a duplicated input name", { inputs: [{ name: "a" }, { name: "a" }] }],
      [
        "an input name that is not an identifier",
        { inputs: [{ name: "issue-key" }] },
      ],
      ["a lifetime that is not a preset", { tokenExpiryDays: 45 }],
    ])("refuses %s", async (_label, config) => {
      const fake = world();

      await expect(
        createTrigger(
          ctx,
          { ...inboundFields(), config: config as never },
          { allowInbound: true },
        ),
      ).rejects.toThrow(ValidationError);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.trigger ?? []).toEqual([]);
    });

    it("refuses an Agent-surface edit of an Inbound Trigger", async () => {
      world({ trigger: [triggerRow({ type: "inbound", config: {} })] });

      await expect(
        updateTrigger(ctx, "trig-1", { name: "Renamed" }, asTool),
      ).rejects.toThrow(ValidationError);
    });

    it.each([
      ["into inbound", "cron", "inbound"],
      ["out of inbound", "inbound", "cron"],
    ] as const)(
      "refuses a type change %s on any surface",
      async (_l, from, to) => {
        world({ trigger: [triggerRow({ type: from, config: {} })] });

        await expect(
          updateTrigger(ctx, "trig-1", { type: to }, { allowInbound: true }),
        ).rejects.toThrow(/cannot be changed to or from 'inbound'/);
      },
    );

    it("keeps the live token's expiry when the Owner changes the lifetime", async () => {
      const expires = new Date("2026-12-01T00:00:00Z");
      const fake = world({
        trigger: [
          triggerRow({
            type: "inbound",
            config: { inputs: [], tokenExpiryDays: 90 },
            tokenHash: "h",
            tokenExpiresAt: expires,
          }),
        ],
      });

      await updateTrigger(
        ctx,
        "trig-1",
        { config: { inputs: [], tokenExpiryDays: 365 } },
        { allowInbound: true },
      );

      expect(fake.tables.trigger[0]).toMatchObject({
        tokenHash: "h",
        tokenExpiresAt: expires,
        config: { inputs: [], tokenExpiryDays: 365 },
      });
    });

    it("regenerates: a new token, the old hash gone, the notice record cleared", async () => {
      const fake = world({
        trigger: [
          triggerRow({
            type: "inbound",
            config: { inputs: [], tokenExpiryDays: 180 },
            tokenHash: "old-hash",
            tokenNotice: "expiring_7",
          }),
        ],
      });

      const { token, tokenExpiresAt } = await regenerateTriggerToken(
        ctx,
        "trig-1",
      );

      const [stored] = fake.tables.trigger;
      expect(stored.tokenHash).toBe(hashBearerToken(token));
      expect(stored.tokenNotice).toBeNull();
      expect(stored.tokenExpiresAt).toEqual(tokenExpiresAt);
      expect(
        tokenExpiresAt.getTime() - (stored.tokenCreatedAt as Date).getTime(),
      ).toBe(180 * DAY);
    });

    it("regenerates only an inbound trigger in this workspace", async () => {
      world({
        trigger: [
          triggerRow(),
          triggerRow({
            id: "trig-2",
            workspaceId: "ws-2",
            type: "inbound",
            config: {},
          }),
        ],
      });

      await expect(regenerateTriggerToken(ctx, "trig-1")).rejects.toThrow(
        ValidationError,
      );
      await expect(regenerateTriggerToken(ctx, "trig-2")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("reports a malformed stored config by naming the pair, not reading it as no inputs", async () => {
      world({
        trigger: [
          triggerRow({
            type: "inbound",
            config: { inputs: "not a list" },
            tokenHash: "old-hash",
          }),
        ],
      });

      await expect(regenerateTriggerToken(ctx, "trig-1")).rejects.toThrow(
        /Trigger 'trig-1' has a malformed 'inbound' type\/config pair/,
      );
    });

    it("refuses another type's config for an Inbound Trigger rather than reading it as no inputs", async () => {
      world({
        trigger: [
          triggerRow({
            type: "inbound",
            config: { inputs: [], tokenExpiryDays: 90 },
            tokenHash: "h",
          }),
        ],
      });

      await expect(
        updateTrigger(
          ctx,
          "trig-1",
          { config: { cronExpression: "* * * * *" } },
          { allowInbound: true },
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("never exposes the hash through the public projection", () => {
      const row = {
        ...triggerRow(),
        tokenHash: "secret",
        tokenNotice: "expired",
      } as unknown as TriggerRow;

      const exposed = toPublicTrigger(row);

      expect(exposed).not.toHaveProperty("tokenHash");
      expect(exposed).not.toHaveProperty("tokenNotice");
    });
  });
});
