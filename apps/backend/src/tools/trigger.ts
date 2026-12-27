import { tool, type Tool } from "ai";
import { z } from "zod";
import {
  cronTriggerConfigSchema,
  eventTriggerFiltersSchema,
  eventTriggerEventSchema,
  timezoneSchema,
  triggerCreateSchema,
  TRIGGER_DESCRIPTION_MAX_LENGTH,
  TRIGGER_DESCRIPTION_MIN_LENGTH,
  TRIGGER_INSTRUCTION_MAX_LENGTH,
  TRIGGER_INSTRUCTION_MIN_LENGTH,
  TRIGGER_MAX_RUNS_TO_KEEP_MAX,
  TRIGGER_MAX_RUNS_TO_KEEP_MIN,
  TRIGGER_NAME_MAX_LENGTH,
  TRIGGER_NAME_MIN_LENGTH,
  type CronTriggerConfig,
  type EventTriggerConfig,
} from "@platypus/schemas";
import { db } from "../index.ts";
import { buildResourceUrl } from "../utils/resource-url.ts";
import { listScoped } from "../services/scoped-resource.ts";
import {
  createTrigger as createTriggerService,
  deleteTrigger as deleteTriggerService,
  FIRED_ONE_OFF_TTL_DAYS,
  getTrigger as getTriggerService,
  listTriggers as listTriggersService,
  narrowTriggerConfig,
  toPublicTrigger,
  updateTrigger as updateTriggerService,
  type TriggerRow,
} from "../services/trigger.ts";
import { formatIssues } from "../zod-issues.ts";
import { createGetCurrentTime } from "./time.ts";
import { toToolError } from "./tool-result.ts";
import { NotFoundError } from "../errors.ts";
import type { ScopeContext } from "../scope.ts";

export function createTriggerTools(
  workspaceId: string,
  orgId: string,
  frontendUrl: string,
  timezone: string,
): Record<string, Tool> {
  const ctx: ScopeContext = { orgId, workspaceId };

  const describeNextRun = (record: {
    type: string;
    config: unknown;
    nextRunAt: Date | null;
  }) => {
    if (record.type !== "cron" || !record.nextRunAt) return {};
    const { timezone } = record.config as CronTriggerConfig;
    return {
      nextRunAt: record.nextRunAt.toISOString(),
      nextRunAtLocal: new Intl.DateTimeFormat("en-US", {
        dateStyle: "full",
        timeStyle: "long",
        timeZone: timezone,
      }).format(record.nextRunAt),
    };
  };

  const toTriggerToolError = (error: unknown) => {
    const result = toToolError(error);
    return result.error.startsWith("Agent not found")
      ? { error: `${result.error}. Use listAgents to find valid agent IDs.` }
      : result;
  };

  const listAgents = tool({
    description:
      "List all agents available in this workspace, including shared agents attached to it. Returns agent IDs, names, and descriptions. Use this to find agent IDs when creating or editing triggers.",
    inputSchema: z.object({}),
    execute: async () => {
      const scoped = await listScoped(db, "agent", ctx);
      const agents = scoped
        .map(({ row }) => row)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((row) => ({
          id: row.id,
          name: row.name,
          description: row.description,
        }));

      return { agents, count: agents.length };
    },
  });

  const listTriggers = tool({
    description:
      "List all triggers in the current workspace, including one-off triggers that have already fired. Returns summary information for each trigger, with the status of its last run (null before it has run). Use getTrigger to get full details including instruction and config.",
    inputSchema: z.object({
      enabledOnly: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, only return enabled triggers"),
    }),
    execute: async ({ enabledOnly }) => {
      const rows = await listTriggersService(ctx, {
        enabledOnly,
        includeFired: true,
      });
      const triggers = rows.map((row) => {
        const typed = narrowTriggerConfig(row);
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          agentId: row.agentId,
          type: row.type,
          enabled: row.enabled,
          ...(typed.type === "cron" && {
            isOneOff: typed.config.isOneOff === true,
          }),
          nextRunAt: row.nextRunAt,
          lastRunAt: row.lastRunAt,
          firedAt: row.firedAt,
          lastRunStatus: row.lastRunStatus,
          lastRunStartedAt: row.lastRunStartedAt,
          createdAt: row.createdAt,
        };
      });

      return { triggers, count: triggers.length };
    },
  });

  const getTrigger = tool({
    description: "Get the full details of a trigger by ID.",
    inputSchema: z.object({
      triggerId: z.string().describe("The ID of the trigger to retrieve"),
    }),
    execute: async ({ triggerId }) => {
      try {
        return {
          trigger: toPublicTrigger(await getTriggerService(ctx, triggerId)),
        };
      } catch (error) {
        if (error instanceof NotFoundError) {
          return {
            error:
              "Trigger not found in this workspace. Use listTriggers to find valid IDs.",
          };
        }
        throw error;
      }
    },
  });

  const configField = z
    .object({
      cronExpression: cronTriggerConfigSchema.shape.cronExpression
        .optional()
        .describe(
          "Cron expression for cron triggers (e.g., '0 9 * * *' for daily at 9 AM UTC)",
        ),
      timezone: timezoneSchema
        .optional()
        .describe(
          "IANA timezone for cron triggers (e.g., 'America/New_York'). Defaults to the Workspace Owner's timezone, or the deployment default if they have not set one.",
        ),
      isOneOff: z
        .boolean()
        .optional()
        .describe(
          `Cron triggers only: if true, the trigger fires once at the next time its cron expression matches, then is disabled for good and deleted ${FIRED_ONE_OFF_TTL_DAYS} days after its run ends. Defaults to false (recurring).`,
        ),
      events: z
        .array(eventTriggerEventSchema)
        .optional()
        .describe(
          `Array of event names for event triggers. Allowed values: ${eventTriggerEventSchema.options.join(", ")}`,
        ),
      filters: eventTriggerFiltersSchema
        .optional()
        .describe(
          "Optional filters to narrow which events trigger this agent: boardId, columnId, and/or changedFields (changedFields only applies to card.updated).",
        ),
    })
    .describe(
      "Trigger configuration. For cron type: requires cronExpression. For event type: requires events array.",
    );

  const triggerFields = {
    description: z
      .string()
      .min(TRIGGER_DESCRIPTION_MIN_LENGTH)
      .max(TRIGGER_DESCRIPTION_MAX_LENGTH)
      .optional()
      .describe("Description of what this trigger does"),
    enabled: z.boolean().optional().describe("Whether the trigger is enabled"),
    maxRunsToKeep: z
      .number()
      .int()
      .min(TRIGGER_MAX_RUNS_TO_KEEP_MIN)
      .max(TRIGGER_MAX_RUNS_TO_KEEP_MAX)
      .optional()
      .describe(
        "Minimum number of recent run records to keep; runs inside the run-rate breaker's window are retained beyond it",
      ),
    search: z
      .boolean()
      .optional()
      .describe("If true, enables web search for the LLM"),
    includeMemories: z
      .boolean()
      .optional()
      .describe(
        "Give this trigger's runs your User facts and the agent's recent session recaps, and let the agent search and open its past sessions.",
      ),
    extractMemories: z
      .boolean()
      .optional()
      .describe(
        "Write a recap of each run, which this agent can find later. Runs never create User facts.",
      ),
  };

  type TriggerConfigField = z.infer<typeof configField>;

  const withActingTimezone = (config: TriggerConfigField) =>
    config.cronExpression === undefined
      ? config
      : { ...config, timezone: config.timezone ?? timezone };

  const asTriggerConfig = (config: TriggerConfigField) =>
    withActingTimezone(config) as CronTriggerConfig | EventTriggerConfig;

  const withTriggerResult = (record: TriggerRow) => {
    const url = buildResourceUrl(
      frontendUrl,
      orgId,
      workspaceId,
      `triggers/${record.id}`,
    );
    return {
      success: true as const,
      trigger: toPublicTrigger(record),
      ...describeNextRun(record),
      ...(url && { url }),
    };
  };

  const createTriggerTool = tool({
    description:
      "Create a new trigger. Requires label, name, agentId, instruction, type and config. " +
      "For something the User wants done once (a reminder, a one-time task), create a cron trigger with config.isOneOff set to true: it fires at the first time its cron expression matches, then is spent and cannot be re-enabled. Use getCurrentTime to work out dates such as 'tomorrow'. " +
      "A cron trigger with no config.timezone is scheduled in the User's timezone when the system prompt names one; pass config.timezone only when the User means a different zone. If the system prompt names no timezone, ask the User rather than guessing, and pass their answer as config.timezone. " +
      "A cron trigger's result carries nextRunAt (UTC) and nextRunAtLocal (in its timezone): check it is the instant the User asked for. Cron has no year, so a date already past this year runs next year.",
    inputSchema: z.object({
      label: z.string().describe("The trigger name (for display purposes)"),
      name: z
        .string()
        .min(TRIGGER_NAME_MIN_LENGTH)
        .max(TRIGGER_NAME_MAX_LENGTH)
        .describe("A descriptive name for the trigger"),
      agentId: z
        .string()
        .describe(
          "The ID of the agent to run (use listAgents to find available IDs)",
        ),
      instruction: z
        .string()
        .min(TRIGGER_INSTRUCTION_MIN_LENGTH)
        .max(TRIGGER_INSTRUCTION_MAX_LENGTH)
        .describe(
          "The instruction/prompt to send to the agent when the trigger fires",
        ),
      type: z
        .enum(["cron", "event"])
        .describe(
          "The trigger type: 'cron' for scheduled triggers or 'event' for event-based triggers",
        ),
      config: configField,
      ...triggerFields,
    }),
    execute: async (params) => {
      const { label: _label, ...fields } = params;
      try {
        const parsed = triggerCreateSchema.safeParse({
          ...fields,
          workspaceId,
          config: asTriggerConfig(fields.config),
        });
        if (!parsed.success) {
          return { error: formatIssues(parsed.error.issues) };
        }
        const { workspaceId: _workspaceId, ...createFields } = parsed.data;
        return withTriggerResult(
          await createTriggerService(ctx, createFields, {
            allowInbound: false,
          }),
        );
      } catch (error) {
        return toTriggerToolError(error);
      }
    },
  });

  const updateTriggerTool = tool({
    description:
      "Update an existing trigger. Only the fields provided are changed; omitted fields are left as they are. Supplying config replaces it wholesale, so read the trigger first and pass the complete merged config. A cron config with no timezone runs in the User's timezone.",
    inputSchema: z.object({
      triggerId: z.string().describe("The trigger ID to update"),
      label: z.string().describe("The trigger name (for display purposes)"),
      name: z
        .string()
        .min(TRIGGER_NAME_MIN_LENGTH)
        .max(TRIGGER_NAME_MAX_LENGTH)
        .optional()
        .describe("A descriptive name for the trigger"),
      agentId: z
        .string()
        .optional()
        .describe(
          "The ID of the agent to run (use listAgents to find available IDs)",
        ),
      instruction: z
        .string()
        .min(TRIGGER_INSTRUCTION_MIN_LENGTH)
        .max(TRIGGER_INSTRUCTION_MAX_LENGTH)
        .optional()
        .describe(
          "The instruction/prompt to send to the agent when the trigger fires",
        ),
      type: z
        .enum(["cron", "event"])
        .optional()
        .describe(
          "The trigger type: 'cron' for scheduled triggers or 'event' for event-based triggers",
        ),
      config: configField.optional(),
      ...triggerFields,
    }),
    execute: async (params) => {
      const { triggerId, label: _label, ...fields } = params;
      try {
        return withTriggerResult(
          await updateTriggerService(
            ctx,
            triggerId,
            {
              ...fields,
              ...(fields.config !== undefined && {
                config: asTriggerConfig(fields.config),
              }),
            },
            { allowInbound: false },
          ),
        );
      } catch (error) {
        return toTriggerToolError(error);
      }
    },
  });

  const deleteTrigger = tool({
    description: "Delete a trigger.",
    inputSchema: z.object({
      triggerId: z
        .string()
        .describe(
          "The ID of the trigger to delete (use listTriggers to find IDs)",
        ),
      label: z.string().describe("The trigger name (for display purposes)"),
    }),
    execute: async ({ triggerId }) => {
      try {
        if (
          !(await deleteTriggerService(ctx, triggerId, { allowInbound: false }))
        ) {
          return { error: "Trigger not found" };
        }
      } catch (error) {
        return toTriggerToolError(error);
      }

      return { success: true };
    },
  });

  return {
    listAgents,
    listTriggers,
    getTrigger,
    createTrigger: createTriggerTool,
    updateTrigger: updateTriggerTool,
    deleteTrigger,
    getCurrentTime: createGetCurrentTime(timezone),
  };
}
