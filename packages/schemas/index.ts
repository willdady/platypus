import { z } from "zod";
import type { PlatypusUIMessage } from "./agent-session-ui-message.ts";
import { transcriptSummarySchema } from "./agent-session-summary.ts";

// Every partial update schema is built with this rather than `.partial()`: in
// Zod 4 a `.default()` still fills an absent key after `.partial()`, so an
// update touching one field would write every other defaulted field back to its
// default. This drops each field's top-level `.default()`, so a parsed update
// holds exactly the keys the caller sent.
export const partialWithoutDefaults = <Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
) =>
  schema.extend(
    Object.fromEntries(
      Object.entries(schema.shape).map(([key, field]) => [
        key,
        z.optional(field instanceof z.ZodDefault ? field.unwrap() : field),
      ]),
    ),
  ) as unknown as z.ZodObject<{
    [K in keyof Shape]: z.ZodOptional<
      Shape[K] extends z.ZodDefault<infer Inner> ? Inner : Shape[K]
    >;
  }>;

/**
 * Marks a schema that validates a REQUEST as strict: an unknown key is a 400
 * rather than silently dropped. Applied only to the derived `*Create`,
 * `*Update` and query schemas a route validates with — never to the base or
 * record schemas they are `.pick()`ed from, which describe stored rows.
 */
export const strictRequest = <Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
): z.ZodObject<Shape> => schema.strict();

// Zod's own wording ("expected string to have >=3 characters") reaches the form.
const tooShort = (label: string) => ({
  error: ({ minimum }: { minimum?: number | bigint }) =>
    minimum === 1
      ? `${label} cannot be empty`
      : `${label} must be at least ${minimum} characters`,
});

// Scoped-resource responses (ADR-0007). A Provider, MCP, Agent or Skill lives at
// exactly one scope; every response that returns one says which, so a caller
// never has to infer it from the endpoint it called.
export const resourceScopeSchema = z.enum(["workspace", "organization"]);
export type ResourceScope = z.infer<typeof resourceScopeSchema>;

// A secret the caller may not read: whether one is stored, never the value.
export const secretPresenceSchema = z.object({ configured: z.boolean() });
export type SecretPresence = z.infer<typeof secretPresenceSchema>;

// Shared free-text bounds, exported so the forms' `maxLength` attributes read
// the same source as the server rule.
//
// The Organization's identity / context.
export const ORGANIZATION_IDENTITY_CONTEXT_MAX_LENGTH = 4000;
// Every free-text Workspace context field (Workspace, Blueprint, Workspace
// context).
export const CONTEXT_MAX_LENGTH = 1000;
// User facts: one short statement, and how many a Workspace may hold.
export const USER_FACT_TEXT_MAX_LENGTH = 500;
export const USER_FACT_MAX_PER_WORKSPACE = 100;

// Organization

/**
 * An Organization gate on a way in from outside — Inbound Triggers (ADR-0030)
 * or A2A endpoints (ADR-0032): no Workspace, every one, or those whose own
 * switch is on.
 */
export const orgGateSchema = z.enum(["off", "all", "selected"]);

export type OrgGate = z.infer<typeof orgGateSchema>;

/** Whether a gate lets a Workspace in, given that Workspace's own switch. */
export const gateAdmits = (
  gate: OrgGate | undefined,
  workspaceAllowed: boolean | undefined,
): boolean => gate === "all" || (gate === "selected" && !!workspaceAllowed);

/**
 * How a bearer token stands — an Inbound Trigger's or an A2A token's: no token
 * (never issued, or revoked), active, expiring within 7 days, or expired.
 * Worked out by the backend.
 */
export const bearerTokenStatusSchema = z.enum([
  "none",
  "active",
  "expiring",
  "expired",
]);

export type BearerTokenStatus = z.infer<typeof bearerTokenStatusSchema>;

// Free-text organization identity / context, rendered EARLY in the system
// prompt beside the workspace context as framing — NOT a security control
// (see the provider `securityGuardrails` field for that). Length-bounded
// against abuse; nullable so existing orgs are unchanged.
const organizationIdentityContextSchema = z
  .string()
  .max(ORGANIZATION_IDENTITY_CONTEXT_MAX_LENGTH)
  .nullable();

export const organizationSchema = z.object({
  id: z.string(),
  name: z.string().min(3, tooShort("Name")).max(30),
  identityContext: organizationIdentityContextSchema.optional(),
  // Which Workspaces may take calls on an Inbound Trigger (ADR-0030). `off`
  // by default; `selected` defers to each Workspace's
  // `inboundTriggersAllowed`. Settable only by an Org Admin.
  inboundTriggerGate: orgGateSchema.optional(),
  // Which Workspaces may have A2A endpoints (ADR-0032). Same shape as the
  // Inbound Trigger gate and separate from it; `selected` defers to each
  // Workspace's `a2aAllowed`. Settable only by an Org Admin.
  a2aGate: orgGateSchema.optional(),
  // Which Workspaces may import Skill bundles — zip import, Replace bundle and
  // GitHub install (ADR-0037). `all` by default; `selected` defers to each
  // Workspace's `skillImportAllowed`. Settable only by an Org Admin.
  skillImportGate: orgGateSchema.optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Organization = z.infer<typeof organizationSchema>;

export const organizationCreateSchema = strictRequest(
  organizationSchema.pick({ name: true }),
);

// The Inbound Trigger gate is not here: it is saved with the per-Workspace
// switches on the Organization's Inbound Triggers screen
// (`orgGateAccessUpdateSchema`), so one place owns it.
// PUT replaces the whole Organization: `identityContext` is required (and
// nullable), so omitting it is a 400 rather than leaving the stored value.
export const organizationUpdateSchema = strictRequest(
  organizationSchema.pick({ name: true }).extend({
    identityContext: organizationIdentityContextSchema,
  }),
);

/**
 * An Organization gate as an Org Admin saves it, for Inbound Triggers
 * (ADR-0030) or A2A endpoints (ADR-0032). `allowedWorkspaceIds` sets every
 * Workspace's own switch in the same write — on for those listed, off for the
 * rest — so switching to `selected` never refuses calls between two saves.
 * `null` leaves the switches as they are; `[]` turns them all off.
 */
export const orgGateAccessUpdateSchema = z.strictObject({
  gate: orgGateSchema,
  allowedWorkspaceIds: z.array(z.string()).max(10_000).nullable(),
});

export type OrgGateAccessUpdate = z.infer<typeof orgGateAccessUpdateSchema>;

/**
 * An Organization gate as the Org Admin's screen shows it: the gate, and every
 * Workspace with its own switch and how many of the gated resources (Inbound
 * Triggers or A2A endpoints) it holds.
 */
export const orgGateAccessSchema = z.object({
  gate: orgGateSchema,
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      ownerName: z.string(),
      allowed: z.boolean(),
      count: z.number().int(),
    }),
  ),
});

export type OrgGateAccess = z.infer<typeof orgGateAccessSchema>;

// Workspace

// Workspace name length bounds, shared so the invite-time default-name
// generator (ADR-0008) can guarantee a provisioned name stays editable.
export const WORKSPACE_NAME_MIN_LENGTH = 3;
export const WORKSPACE_NAME_MAX_LENGTH = 30;

export const workspaceSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  ownerId: z.string(),
  name: z
    .string()
    .min(WORKSPACE_NAME_MIN_LENGTH, tooShort("Name"))
    .max(WORKSPACE_NAME_MAX_LENGTH),
  context: z.string().max(CONTEXT_MAX_LENGTH).nullable().optional(),
  memoryExtractionProviderId: z.string().nullable().optional(),
  memoryEmbeddingProviderId: z.string().nullable().optional(),
  // Whether the shortcut note shown to the Owner and Org Admins in new
  // Sessions with Memory off has been dismissed for this Workspace. A transfer
  // clears it so the new Owner sees it again.
  memoryNoteDismissed: z.boolean().optional(),
  // Per-workspace delegation flag (ADR-0006). Settable only by an org admin
  // (enforced in the workspace route); when true the owner may self-manage MCP
  // servers.
  mcpSelfManagement: z.boolean().optional(),
  // Whether this Workspace's Inbound Triggers are reachable while the
  // Organization gate is `selected` (ADR-0030). Settable only by an org admin;
  // ignored under `off` and `all`.
  inboundTriggersAllowed: z.boolean().optional(),
  // Whether this Workspace's A2A endpoints are reachable while the
  // Organization's A2A gate is `selected` (ADR-0032). Set only on the
  // Organization's A2A endpoints screen.
  a2aAllowed: z.boolean().optional(),
  // Whether this Workspace may import Skill bundles while the Organization's
  // Skill import gate is `selected` (ADR-0037). Set only on the Organization's
  // Skills screen.
  skillImportAllowed: z.boolean().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Workspace = z.infer<typeof workspaceSchema>;

/**
 * A Workspace the caller owns, with the Organization it belongs to, as the
 * Workspace switcher and the app root read it.
 */
export const ownWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  organizationId: z.string(),
  organizationName: z.string(),
});

export type OwnWorkspace = z.infer<typeof ownWorkspaceSchema>;

export const ownWorkspaceListSchema = z.object({
  results: z.array(ownWorkspaceSchema),
});

export type OwnWorkspaceList = z.infer<typeof ownWorkspaceListSchema>;

export const workspaceUpdateSchema = strictRequest(
  workspaceSchema.pick({
    name: true,
    context: true,
    memoryExtractionProviderId: true,
    memoryEmbeddingProviderId: true,
    memoryNoteDismissed: true,
    mcpSelfManagement: true,
    inboundTriggersAllowed: true,
  }),
);

/**
 * A Workspace transfer (ADR-0035): the member who becomes its Owner, and
 * whether its Sessions and Memories go with it.
 */
export const workspaceTransferSchema = z.strictObject({
  newOwnerId: z.string().min(1),
  keepHistory: z.boolean(),
});

// Session

export const agentSessionStatusSchema = z.enum([
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/**
 * Bounds on the sampling parameters an Agent can set. Temperature has no
 * ceiling because it varies by Provider. Exported so the Agent form enforces
 * the same numbers the API does.
 */
export const TEMPERATURE_MIN = 0;
export const TOP_P_MIN = 0;
export const TOP_P_MAX = 1;
export const TOP_K_MIN = 1;
export const PENALTY_MIN = -2;
export const PENALTY_MAX = 2;

const samplingFields = {
  temperature: z.number().min(TEMPERATURE_MIN),
  topP: z.number().min(TOP_P_MIN).max(TOP_P_MAX),
  topK: z.number().int().min(TOP_K_MIN),
  seed: z.number().int(),
  presencePenalty: z.number().min(PENALTY_MIN).max(PENALTY_MAX),
  frequencyPenalty: z.number().min(PENALTY_MIN).max(PENALTY_MAX),
};

/**
 * The Effort scale a Reasoning control chooses from: the AI SDK's own
 * `reasoning` steps (minus `none` and `provider-default`, which the Thinking
 * switch and "unset" already say), so a step means the same thing on every
 * model and the native Providers can take it unchanged (ADR-0040). One tuple
 * for the schema, the run-time resolver and the forms.
 */
export const REASONING_EFFORT_STEPS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORT_STEPS)[number];

export const reasoningEffortSchema = z.enum(REASONING_EFFORT_STEPS);

/**
 * The Reasoning controls an Agent carries (ADR-0040). Nullable like the
 * sampling fields, so a form clears one by writing `null` (#263); null means
 * "the model's default".
 */
const reasoningFields = {
  reasoningThinking: z.boolean().nullable().optional(),
  reasoningEffort: reasoningEffortSchema.nullable().optional(),
  thinkingBudget: z.number().int().positive().nullable().optional(),
};

export type ReasoningChoice = {
  reasoningThinking?: boolean | null;
  reasoningEffort?: ReasoningEffort | null;
  thinkingBudget?: number | null;
};

/**
 * The Job settings a Provider applies to its memory extraction job
 * (ADR-0045): an Agent's sampling parameters and Reasoning controls, without
 * Max steps. Nullable for the same reason as those (#263); an empty block
 * sends nothing.
 */
export const jobSettingsSchema = z.object({
  temperature: samplingFields.temperature.nullable().optional(),
  topP: samplingFields.topP.nullable().optional(),
  topK: samplingFields.topK.nullable().optional(),
  seed: samplingFields.seed.nullable().optional(),
  presencePenalty: samplingFields.presencePenalty.nullable().optional(),
  frequencyPenalty: samplingFields.frequencyPenalty.nullable().optional(),
  ...reasoningFields,
});

export type JobSettings = z.infer<typeof jobSettingsSchema>;

export type SamplingField = keyof typeof samplingFields;

/**
 * Wide enough for a Trigger-run Session's derived label: the longest Trigger name
 * plus ` · YYYY-MM-DD HH:MM UTC` (ADR-0044).
 */
export const AGENT_SESSION_LABEL_MAX_LENGTH = 128;

/** The most characters of a normal Session's first-line preview: longer than any list row, which cuts it to fit. */
export const AGENT_SESSION_LABEL_TEXT_MAX_LENGTH = 120;

const agentSessionLabelTextSchema = z
  .string()
  .min(1)
  .max(AGENT_SESSION_LABEL_TEXT_MAX_LENGTH);

// The Session's recap (ADR-0060), returned only on `GET /:agentSessionId`.
export const agentSessionRecapSchema = z.object({
  text: z.string(),
  updatedAt: z.date(),
});

export type AgentSessionRecap = z.infer<typeof agentSessionRecapSchema>;

/**
 * The parent Session and its Agent that delegated a delegated Session, with
 * the parent's Trigger run when the parent is a Trigger run's Session.
 */
export const agentSessionDelegatedBySchema = z.object({
  agentSessionId: z.string(),
  agentId: z.string(),
  agentName: z.string(),
  triggerRunId: z.string().nullable(),
});

export type AgentSessionDelegatedBy = z.infer<
  typeof agentSessionDelegatedBySchema
>;

// One request a parent made to a delegated Session, by the Turn that answers it.
export const delegatedRequestSchema = z.object({
  // The message that asked.
  messageId: z.string().nullable(),
  // Null while it waits, and when it was stopped before a Turn could take it.
  turnId: z.string().nullable(),
  toolCallId: z.string().nullable(),
  // Its Turn's, until or unless no Turn reads it.
  status: z.enum([...agentSessionStatusSchema.options, "waiting", "not_done"]),
  // Set when it was added to a Turn another request opened.
  joined: z.literal(true).optional(),
  // The start of what was asked; set only while it waits or runs.
  task: z.string().optional(),
});
export type DelegatedRequest = z.infer<typeof delegatedRequestSchema>;

export const agentSessionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  // Normal Sessions: the text the browser shows after formatting the date locally.
  labelText: agentSessionLabelTextSchema.optional(),
  // Trigger-run Sessions: the Trigger's name and the run's UTC start time, complete.
  label: z.string().min(1).max(AGENT_SESSION_LABEL_MAX_LENGTH).optional(),
  // The Active path, as `GET /:agentSessionId` returns it (ADR-0026). Typed, not
  // checked: the server writes every stored message, and the AI SDK's
  // `validateUIMessages` owns their part shapes, so a Zod restatement would
  // only drift from it.
  messages: z.custom<PlatypusUIMessage[]>().optional(),
  // Every live message's place in the Session's tree, oldest first. Returned
  // beside `messages` so a client can tell which messages have Alternatives.
  tree: z
    .array(z.object({ id: z.string(), parentId: z.string().nullable() }))
    .optional(),
  // The Session's Transcript summaries (ADR-0041), newest first, beside `messages`
  // so the Session can render a divider at each summary's anchor and read whether
  // the composer meter's last reading predates a summary. Read-only in the
  // product: nothing here is ever edited or deleted except with the Session.
  summaries: z.array(transcriptSummarySchema).optional(),
  // The Session's recap, or null when it has none. Left out of the Sessions
  // list.
  recap: agentSessionRecapSchema.nullable().optional(),
  // Why an automatic reply is paused while a Task result waits, or null. Left
  // out of the Sessions list.
  automaticRepliesPaused: z.enum(["limit", "stopped"]).nullable().optional(),
  status: agentSessionStatusSchema,
  agentId: z.string().optional(),
  // The name of the A2A token whose client started this Session (ADR-0032),
  // kept after the token is deleted. Absent for a Session started in the UI,
  // null for an A2A Session whose client name was never recorded.
  a2aClientName: z.string().nullable().optional(),
  // The Session that delegated this delegated task, with its Agent and Trigger
  // run. Present only on a delegated Session.
  delegatedBy: agentSessionDelegatedBySchema.optional(),
  // Why the Session cannot be changed from the app (ADR-0059), left out when
  // it can. `a2a_client` means it belongs to the A2A client that started it;
  // `trigger_run` means it belongs to a Trigger run; `delegated_task` means it
  // belongs to a delegated task; `agent_detached` means its Agent is no longer
  // attached to the Workspace; `agent_archived` means its Agent is archived.
  readOnlyReason: z
    .enum([
      "a2a_client",
      "trigger_run",
      "delegated_task",
      "agent_detached",
      "agent_archived",
    ])
    .optional(),
  lastActiveAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type AgentSession = z.infer<typeof agentSessionSchema>;

// The Session is addressed in the path (`POST …/sessions/:agentSessionId/turns`), so the body
// carries only the Agent the turn runs against and what it is doing.
export const AGENT_REQUIRED_MESSAGE = "An Agent is required to send a turn.";
const turnInputSchema = z.object({
  agentId: z.string().min(1, AGENT_REQUIRED_MESSAGE).optional(),
});

/**
 * The most bytes a Sandbox file transfer moves, either way. Mirrors the plugin
 * SDK's `SANDBOX_TRANSFER_MAX_BYTES`, which the frontend cannot import; a
 * backend test pins the two together.
 */
export const SANDBOX_TRANSFER_MAX_BYTES = 25 * 1024 * 1024;

/**
 * The text that stands in for an attachment-only message when it is sent to
 * the model. Stored messages from before it was hidden on read still carry it
 * as a text part, so readers filter it out whenever attachments are present.
 */
export const ATTACHMENTS_ONLY_TEXT = "Sent with attachments";

/**
 * A Sandbox upload: a file a User placed in the Workspace's Sandbox from the
 * composer, recorded on the message as a `data-sandbox-upload` part. The
 * model is told its path and size, never its bytes.
 */
export const sandboxUploadSchema = z.object({
  path: z.string().min(1),
  size: z.number().int().nonnegative(),
});

export type SandboxUpload = z.infer<typeof sandboxUploadSchema>;

/** A byte count for a person to read: `1.2 MB`, `340 KB`, `12 B`. */
export const formatFileSize = (bytes: number): string => {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit]}`;
};

const turnMessagePartsSchema = z.array(
  z.looseObject({
    type: z.enum(["text", "file", "data-sandbox-upload"]),
  }),
);

/**
 * A Turn: a new user message and the id it follows, the id of a reply
 * to regenerate, or the answers to a reply's tool approvals. An answer is only
 * whether the call may run: the server writes it onto its own stored part.
 *
 * The message is a trust boundary — a user message of text and files, with no
 * metadata, which only the server writes. The backend also runs it through the
 * AI SDK's `validateUIMessages`, which knows each part's shape.
 */
export const turnSubmitSchema = z.discriminatedUnion("trigger", [
  turnInputSchema
    .extend({
      trigger: z.literal("submit"),
      message: z.strictObject({
        id: z.string().min(1),
        role: z.literal("user"),
        parts: turnMessagePartsSchema,
      }),
      // Always stated, null for a Session's first message: the server never
      // guesses what a message follows.
      parentId: z.string().nullable(),
    })
    .strict(),
  turnInputSchema
    .extend({
      trigger: z.literal("regenerate-message"),
      messageId: z.string().min(1),
    })
    .strict(),
  turnInputSchema
    .extend({
      trigger: z.literal("respond-to-approvals"),
      messageId: z.string().min(1),
      responses: z
        .array(
          z.strictObject({
            approvalId: z.string().min(1),
            approved: z.boolean(),
          }),
        )
        .min(1),
    })
    .strict(),
]);

/**
 * A switch between Alternatives: the message to show, which the Active path
 * then follows down to the newest message under it (ADR-0026).
 */
export const agentSessionActiveLeafSchema = z.strictObject({
  messageId: z.string().min(1),
});

export const AGENT_SESSION_COMPACT_INSTRUCTION_MAX_LENGTH = 2000;

/**
 * A `/compact` request (issue #1111): the User's optional instruction steering
 * what the Transcript summary keeps.
 */
export const agentSessionCompactSchema = z.strictObject({
  instruction: z
    .string()
    .trim()
    .min(1)
    .max(AGENT_SESSION_COMPACT_INSTRUCTION_MAX_LENGTH)
    .optional(),
});

export type TurnSubmitData = z.infer<typeof turnSubmitSchema>;

/**
 * What a rename may change on a Session; a title within the same bound as a
 * first-line label, trimmed, never cut.
 */
export const agentSessionUpdateSchema = z.strictObject({
  title: z.string().trim().min(1).max(AGENT_SESSION_LABEL_TEXT_MAX_LENGTH),
});

// A delegated task's result, delivered to its parent Session as a message from
// Platypus rather than as a User message.

export const taskResultOutcomeSchema = z.enum([
  "succeeded",
  "failed",
  "stopped",
]);
export type TaskResultOutcome = z.infer<typeof taskResultOutcomeSchema>;

export const taskRequestSchema = z.object({
  // The parent's Tool call that asked.
  toolCallId: z.string().min(1),
  // The start of what it asked, so the Agent can tell its requests apart.
  text: z.string(),
  // Set when nothing read this request before the task was stopped or refused.
  notDone: z.literal(true).optional(),
});
export type TaskRequest = z.infer<typeof taskRequestSchema>;

export const taskResultDataSchema = z.object({
  // Both absent on a result saved before each Turn had its own.
  turnId: z.string().min(1).optional(),
  requests: z.array(taskRequestSchema).optional(),
  agentSessionId: z.string().min(1),
  agentName: z.string().min(1),
  outcome: taskResultOutcomeSchema,
  text: z.string(),
});

export type TaskResultData = z.infer<typeof taskResultDataSchema>;

// Agent Session inbox: a message saved for a Session while its Agent is
// replying, to become a Turn of its own when the reply ends.

export const agentSessionInboxKindSchema = z.enum(["user", "task_result"]);
export type AgentSessionInboxKind = z.infer<typeof agentSessionInboxKindSchema>;

export const agentSessionInboxDeliverySchema = z.enum(["steer", "queue"]);
export type AgentSessionInboxDelivery = z.infer<
  typeof agentSessionInboxDeliverySchema
>;

export const agentSessionInboxStateSchema = z.enum([
  "waiting",
  "delivered",
  "removed",
]);
export type AgentSessionInboxState = z.infer<
  typeof agentSessionInboxStateSchema
>;

export const agentSessionInboxEntrySchema = z.object({
  id: z.string(),
  agentSessionId: z.string(),
  position: z.number().int(),
  kind: agentSessionInboxKindSchema,
  delivery: agentSessionInboxDeliverySchema.nullable(),
  // Typed like a stored message, not restated: the AI SDK validates part shapes.
  parts: z.custom<PlatypusUIMessage["parts"]>(),
  state: agentSessionInboxStateSchema,
  taskAgentSessionId: z.string().nullable(),
  taskOutcome: z.string().nullable(),
  taskTurnId: z.string().nullable(),
  taskRequests: z.array(taskRequestSchema).nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type AgentSessionInboxEntry = z.infer<
  typeof agentSessionInboxEntrySchema
>;

export const agentSessionInboxListSchema = z.object({
  results: z.array(agentSessionInboxEntrySchema),
});

export const agentSessionInboxCreateSchema = strictRequest(
  z.object({
    id: z.string().min(1),
    parts: turnMessagePartsSchema,
    delivery: agentSessionInboxDeliverySchema,
  }),
);

export const agentSessionInboxUpdateSchema = strictRequest(
  z.object({
    parts: turnMessagePartsSchema.optional(),
    delivery: agentSessionInboxDeliverySchema.optional(),
  }),
).refine((data) => data.parts !== undefined || data.delivery !== undefined, {
  error: "Provide the parts or the delivery to change.",
});

export const agentSessionListItemSchema = agentSessionSchema
  .pick({
    id: true,
    labelText: true,
    status: true,
    agentId: true,
    a2aClientName: true,
    delegatedBy: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    lastActiveAt: z.date(),
    // The Trigger's name; set only for a Trigger run's Session.
    triggerName: z.string().optional(),
    // Oldest first; set only when the list is asked for one parent's delegated
    // Sessions, and absent from one started before Turns were recorded.
    requests: z.array(delegatedRequestSchema).optional(),
  });

export type AgentSessionListItem = z.infer<typeof agentSessionListItemSchema>;

/** A server-side page of Sessions, plus the count the page was cut from. */
export const agentSessionListSchema = z.object({
  results: z.array(agentSessionListItemSchema),
  totalCount: z.number().int().nonnegative(),
});

// Agent

/**
 * Default agentic step ceiling for an agent that has no explicit `maxSteps`,
 * and the value the Agent form prefills. Keeps API-created agents sane (a
 * single step never lets a tool-calling agent finish its work) while staying
 * low enough to bound a model that fails to converge.
 *
 * Lives here rather than beside either consumer: both the Turn path and
 * the Sub-Agent delegation path resolve an unset `maxSteps` through it, and
 * homing it in one of them makes the other import a module it has no other
 * reason to load.
 */
export const DEFAULT_AGENT_MAX_STEPS = 15;

// The bounds the Agent form's counters and `maxLength` attributes read.
export const AGENT_NAME_MIN_LENGTH = 3;
export const AGENT_NAME_MAX_LENGTH = 30;
export const AGENT_DESCRIPTION_MIN_LENGTH = 1;
export const AGENT_DESCRIPTION_MAX_LENGTH = 1024;
export const AGENT_MAX_STEPS_MIN = 1;
export const AGENT_AVATAR_COLOR_COUNT = 12;

// An Agent is scoped to either a Workspace or an Organization (mutually
// exclusive), mirroring the dual-scope shape of `provider`/`mcp`/`skill`.
// Org-scoped Agents are Shared resources managed by Org Admins (ADR-0007);
// the XOR is enforced on `agentSchema` below, while the create routes inject
// the scope and Promote re-scopes a Workspace Agent to the Organization.
export const agentBaseSchema = z.object({
  id: z.string(),
  organizationId: z.string().optional(),
  workspaceId: z.string().optional(),
  providerId: z.string(),
  name: z
    .string()
    .min(AGENT_NAME_MIN_LENGTH, tooShort("Name"))
    .max(AGENT_NAME_MAX_LENGTH),
  description: z
    .string()
    .min(AGENT_DESCRIPTION_MIN_LENGTH)
    .max(AGENT_DESCRIPTION_MAX_LENGTH),
  instructions: z.string().optional(),
  modelId: z.string(),
  // The optional Fallback model (ADR-0043): a second Provider and model only a
  // Trigger run uses, and only when the primary Provider cannot serve the
  // request. Two nullable columns rather than one compound value so an ordered
  // list can replace it later without a breaking migration. Null clears the
  // pair; both are set together or both stay empty.
  fallbackProviderId: z.string().nullable().optional(),
  fallbackModelId: z.string().nullable().optional(),
  // Bounded because the value reaches `stepCountIs(n)`, whose predicate is
  // `steps.length === n`, evaluated only after a step has completed. A `0` (or
  // any negative, or a fraction the integer column would never match) is
  // therefore never equal to a real step count, so the loop runs unbounded —
  // the opposite of the ceiling the operator asked for. `min(1)` matches the
  // `min="1"` the Agent form already puts on the input.
  maxSteps: z.number().int().min(AGENT_MAX_STEPS_MIN).optional(),
  // Sampling params are nullable so the UI can clear them back to "unset"
  // (null) — without null, JSON.stringify drops the cleared `undefined` key
  // and the column keeps its previous value (#263). null is treated as "unset"
  // at run time, falling back to the provider/model default.
  temperature: samplingFields.temperature.nullable().optional(),
  topP: samplingFields.topP.nullable().optional(),
  topK: samplingFields.topK.nullable().optional(),
  seed: samplingFields.seed.nullable().optional(),
  presencePenalty: samplingFields.presencePenalty.nullable().optional(),
  frequencyPenalty: samplingFields.frequencyPenalty.nullable().optional(),
  ...reasoningFields,
  // Whether the Agent can search the web, when its Provider can. Off by
  // default; an A2A endpoint narrows it further, never widens it.
  search: z.boolean().default(false),
  toolSetIds: z.array(z.string()).optional(),
  skillIds: z.array(z.string()).optional(),
  subAgentIds: z.array(z.string()).optional(),
  avatarUrl: z.string().optional(),
  avatarColor: z.number().int().min(0).max(11),
  // Whether the Workspace Owner pinned this Agent in the Workspace being
  // listed. Per-Workspace, so present only on a Workspace's agents list.
  isPinned: z.boolean().optional(),
  // Whether the Workspace Owner hid this Agent in the Workspace being listed.
  // Per-Workspace, so present only on a Workspace's agents list.
  isHidden: z.boolean().optional(),
  // The newest activity among this Workspace's interactive Sessions with the
  // Agent, or null when it has none. Per-Workspace, so present only on a
  // Workspace's agents list.
  lastActiveAt: z.date().nullable().optional(),
  // Whether the Agent is replying in any Session in the Workspace being listed.
  // Per-Workspace, so present only on a Workspace's agents list.
  isRunning: z.boolean().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

// The three id arrays are stored non-null with an `[]` default, so a read
// always carries them. Creates and updates still leave them optional.
const agentStoredIdArrays = {
  toolSetIds: z.array(z.string()),
  skillIds: z.array(z.string()),
  subAgentIds: z.array(z.string()),
};

/**
 * The one rule the Fallback model's two fields share, wherever an Agent is
 * validated: set both or neither, and a pair may not repeat the primary pair
 * verbatim. The resolved-pair comparison (a concrete id against the alias that
 * names it) needs the Provider rows, so it lives in the Agent write model.
 *
 * The two messages live here because both the request schema and the write
 * model (which the Agent-management Tool reaches without the schema) answer
 * the same rules.
 */
export const FALLBACK_PAIR_MESSAGE =
  "The Fallback model needs both a Provider and a model, or neither.";
export const FALLBACK_SAME_MODEL_MESSAGE =
  "The Fallback model must differ from the primary model.";

export const checkFallbackPair = (
  data: {
    providerId?: string | null;
    modelId?: string | null;
    fallbackProviderId?: string | null;
    fallbackModelId?: string | null;
  },
  ctx: z.RefinementCtx,
): void => {
  const provider = data.fallbackProviderId?.trim()
    ? data.fallbackProviderId
    : null;
  const model = data.fallbackModelId?.trim() ? data.fallbackModelId : null;
  if ((provider === null) !== (model === null)) {
    ctx.addIssue({
      code: "custom",
      path: ["fallbackModelId"],
      message: FALLBACK_PAIR_MESSAGE,
    });
    return;
  }
  if (provider === null || model === null) return;
  if (
    data.providerId &&
    data.modelId &&
    provider === data.providerId &&
    model.toLowerCase() === data.modelId.toLowerCase()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["fallbackModelId"],
      message: FALLBACK_SAME_MODEL_MESSAGE,
    });
  }
};

export const agentSchema = agentBaseSchema
  .extend(agentStoredIdArrays)
  .refine(
    (data) => {
      const hasOrg = Boolean(data.organizationId);
      const hasWorkspace = Boolean(data.workspaceId);
      return (hasOrg || hasWorkspace) && !(hasOrg && hasWorkspace);
    },
    {
      error:
        "Agent must have either organizationId or workspaceId, but not both",
      path: ["organizationId"],
    },
  )
  .superRefine(checkFallbackPair);

export type Agent = z.infer<typeof agentSchema>;

/**
 * An Agent as a route returns one. `scope` is always present, including on the
 * Organization surface where every row is Organization-scoped by construction.
 */
export const agentResponseSchema = agentBaseSchema.extend({
  ...agentStoredIdArrays,
  scope: resourceScopeSchema,
});

export type AgentResponse = z.infer<typeof agentResponseSchema>;

/**
 * An archived or detached Agent as the Workspace's archived list returns it:
 * enough to show the row and open its History, and nothing else.
 */
export const archivedAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().optional(),
  avatarColor: z.number().int().min(0).max(11),
  reason: z.enum(["archived", "detached"]),
});

export type ArchivedAgent = z.infer<typeof archivedAgentSchema>;

const agentWriteFields = {
  providerId: true,
  name: true,
  description: true,
  instructions: true,
  modelId: true,
  fallbackProviderId: true,
  fallbackModelId: true,
  maxSteps: true,
  temperature: true,
  topP: true,
  topK: true,
  seed: true,
  presencePenalty: true,
  frequencyPenalty: true,
  reasoningThinking: true,
  reasoningEffort: true,
  thinkingBudget: true,
  search: true,
  toolSetIds: true,
  skillIds: true,
  subAgentIds: true,
} as const;

export const agentCreateSchema = strictRequest(
  agentBaseSchema.pick(agentWriteFields),
).superRefine(checkFallbackPair);

// why: the create schema defaults search off; an update must leave it alone
// when the caller omits it
export const agentUpdateSchema = strictRequest(
  agentBaseSchema.pick(agentWriteFields).extend({
    search: z.optional(agentBaseSchema.shape.search.unwrap()),
  }),
).superRefine(checkFallbackPair);

// Skill

/**
 * A Skill name's shape, as a source fragment rather than a finished pattern:
 * the name is matched whole here, and anchored differently by the composer's
 * slash command, which reads it after a leading `/` and greedily — so
 * `/deploy-staging` can never resolve as `/deploy`. One source, so the two
 * cannot drift into disagreeing about what the user typed.
 */
export const SKILL_NAME_SOURCE = "[a-z0-9]+(?:-[a-z0-9]+)*";

// The bounds the Skill form's counters and `maxLength` attributes read, so the
// input and the server rule cannot drift apart.
export const SKILL_NAME_MIN_LENGTH = 1;
export const SKILL_NAME_MAX_LENGTH = 64;
export const SKILL_DESCRIPTION_MIN_LENGTH = 1;
export const SKILL_DESCRIPTION_MAX_LENGTH = 1024;
export const SKILL_BODY_MIN_LENGTH = 1;
export const SKILL_BODY_MAX_LENGTH = 50000;
export const SKILL_ARGUMENT_HINT_MAX_LENGTH = 120;

const skillNameRegex = new RegExp(`^${SKILL_NAME_SOURCE}$`);

/**
 * The commands the composer runs itself rather than resolving to a Skill
 * (issue #1111). Their names are reserved: a Skill may not take one, so a
 * typed `/compact` can never mean two things and neither hides the other.
 */
export const BUILT_IN_AGENT_SESSION_COMMANDS = [
  {
    name: "compact",
    argumentHint: "[what the summary should keep]",
  },
] as const;

export type BuiltInAgentSessionCommandName =
  (typeof BUILT_IN_AGENT_SESSION_COMMANDS)[number]["name"];

const BUILT_IN_AGENT_SESSION_COMMAND_NAMES = new Set<string>(
  BUILT_IN_AGENT_SESSION_COMMANDS.map((command) => command.name),
);

/** Whether `name` is a built-in command's, and so no Skill's. */
export const isBuiltInAgentSessionCommandName = (
  name: string,
): name is BuiltInAgentSessionCommandName =>
  BUILT_IN_AGENT_SESSION_COMMAND_NAMES.has(name);

/**
 * One file bundled with a Skill other than `SKILL.md`, as the API lists it.
 * `isText` was decided from the content at import, never the extension.
 */
export const skillFileSchema = z.object({
  id: z.string(),
  path: z.string(),
  size: z.number(),
  sha256: z.string(),
  isText: z.boolean(),
});

export type SkillFile = z.infer<typeof skillFileSchema>;

// A Skill is scoped to either a Workspace or an Organization (mutually
// exclusive), mirroring the dual-scope shape of `provider`/`mcp`. Org-scoped
// Skills are Shared resources managed by Org Admins (ADR-0007). The XOR is
// enforced on `skillSchema` below; the create routes inject the scope.
export const skillBaseSchema = z.object({
  id: z.string(),
  organizationId: z.string().optional(),
  workspaceId: z.string().optional(),
  name: z
    .string()
    .min(SKILL_NAME_MIN_LENGTH, tooShort("Name"))
    .max(SKILL_NAME_MAX_LENGTH)
    .regex(skillNameRegex, "Skill name must be kebab-case")
    .refine(
      (name) => !isBuiltInAgentSessionCommandName(name),
      "This name is reserved for a built-in Session command",
    ),
  description: z
    .string()
    .min(SKILL_DESCRIPTION_MIN_LENGTH)
    .max(SKILL_DESCRIPTION_MAX_LENGTH),
  body: z.string().min(SKILL_BODY_MIN_LENGTH).max(SKILL_BODY_MAX_LENGTH),
  disableModelInvocation: z.boolean().default(false),
  argumentHint: z
    .string()
    .max(SKILL_ARGUMENT_HINT_MAX_LENGTH)
    .nullable()
    .optional(),
  // Every `SKILL.md` frontmatter key not mapped to a field above, kept as-is
  // from an imported bundle. Read-only.
  frontmatter: z.record(z.string(), z.unknown()).default({}),
  bundleHash: z.string().nullable().optional(),
  // Whether the bundle has scripts, a `#!` file or binary files, which only a
  // Sandbox can use. Derived from content at import. Read-only.
  needsSandbox: z.boolean().default(false),
  // Present on a single Skill's read, absent from lists.
  files: z.array(skillFileSchema).optional(),
  // Where a Skill installed from GitHub came from (ADR-0037): `source` is
  // `<owner>/<repo>`, `ref` as entered (null for the default branch),
  // `skillPath` the Skill's directory (`""` for the repo root), `commitSha`
  // what was installed and `installedHash` the bundle hash it had then. Null
  // for a Skill made by hand or from a zip. Read-only.
  sourceType: z.enum(["github"]).nullable().optional(),
  source: z.string().nullable().optional(),
  ref: z.string().nullable().optional(),
  skillPath: z.string().nullable().optional(),
  commitSha: z.string().nullable().optional(),
  installedHash: z.string().nullable().optional(),
  // Whether a Skill with a source record has been edited since it was
  // installed or updated: its bundle hash no longer matches `installedHash`.
  // Present on a single Skill's read. Read-only.
  modified: z.boolean().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const skillSchema = skillBaseSchema.refine(
  (data) => {
    const hasOrg = Boolean(data.organizationId);
    const hasWorkspace = Boolean(data.workspaceId);
    return (hasOrg || hasWorkspace) && !(hasOrg && hasWorkspace);
  },
  {
    error: "Skill must have either organizationId or workspaceId, but not both",
    path: ["organizationId"],
  },
);

export type Skill = z.infer<typeof skillSchema>;

/**
 * A Skill as a route returns one. `scope` is always present, including on the
 * Organization surface where every row is Organization-scoped by construction.
 * A single Skill's read may add its `agentIds`; lists do not.
 */
export const skillResponseSchema = skillBaseSchema.extend({
  scope: resourceScopeSchema,
  agentIds: z.array(z.string()).optional(),
});

export type SkillResponse = z.infer<typeof skillResponseSchema>;

export const skillCreateSchema = strictRequest(
  skillBaseSchema
    .pick({
      name: true,
      description: true,
      body: true,
      disableModelInvocation: true,
      argumentHint: true,
    })
    .extend({
      agentIds: z.array(z.string()).optional(),
    }),
);

export const skillUpdateSchema = strictRequest(
  skillBaseSchema
    .pick({
      name: true,
      description: true,
      body: true,
      argumentHint: true,
    })
    .extend({
      disableModelInvocation: z.boolean().optional(),
      agentIds: z.array(z.string()).optional(),
    }),
);

// Skill install from GitHub (ADR-0037)

/** The most Skills one install request may name. */
export const SKILL_GITHUB_INSTALL_MAX = 50;

// GitHub's own name rules: an owner is 1-39 letters, digits and single inner
// hyphens; a repo name is letters, digits, `.`, `_` and `-`, never `.` or `..`.
const githubOwnerSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/,
    "Not a valid GitHub owner",
  );
const githubRepoSchema = z
  .string()
  .regex(/^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/, "Not a valid GitHub repository");

// A path segment that can't climb out (`..`), and no control characters or
// backslashes. A ref also refuses what git refuses in a ref name.
const hasDotDotSegment = (value: string) => value.split("/").includes("..");
const githubRefSchema = z
  .string()
  .min(1)
  .max(255)
  // eslint-disable-next-line no-control-regex -- refusing them is the point
  .regex(/^(?!\/)[^\x00-\x20\x7f~^:?*[\\]+$/, "Not a valid Git ref")
  .refine((ref) => !ref.includes(".."), "Not a valid Git ref");
const githubPathSchema = z
  .string()
  .max(1024)
  // eslint-disable-next-line no-control-regex -- refusing them is the point
  .regex(/^(?!\/)[^\x00-\x1f\x7f\\]*$/, "Not a valid repository path")
  .refine((path) => !hasDotDotSegment(path), "Not a valid repository path");

/** A full commit SHA, as GitHub writes one: 40 lowercase hex digits. */
export const commitShaSchema = z
  .string()
  .regex(/^[0-9a-f]{40}$/, "Not a commit SHA");

/**
 * Where on GitHub to look for Skills: an owner, a repo, the ref as entered
 * (null for the default branch) and a path within it (`""` for the root).
 * Validated before any request leaves the backend.
 */
export const githubSkillSourceSchema = z.object({
  owner: githubOwnerSchema,
  repo: githubRepoSchema,
  ref: githubRefSchema.nullable(),
  path: githubPathSchema,
});

export type GithubSkillSource = z.infer<typeof githubSkillSourceSchema>;

/** A preview request: a GitHub URL or `<owner>/<repo>[/<path>][@<ref>]`. */
export const skillGithubPreviewRequestSchema = z.strictObject({
  source: z.string().trim().min(1).max(2048),
});

/**
 * One Skill a preview found: a directory holding a `SKILL.md`. `error` names
 * the rule it breaks, and `name`, `description` and `body` are null when it
 * couldn't be read. `taken` is true when the scope already has a Skill of
 * that name.
 */
export const skillGithubCandidateSchema = z.object({
  skillPath: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  body: z.string().nullable(),
  files: z.array(z.object({ path: z.string(), size: z.number() })),
  needsSandbox: z.boolean(),
  error: z.string().nullable(),
  taken: z.boolean(),
});

export type SkillGithubCandidate = z.infer<typeof skillGithubCandidateSchema>;

/** What a preview found, at the commit its ref resolved to. */
export const skillGithubPreviewSchema = githubSkillSourceSchema.extend({
  commitSha: z.string(),
  skills: z.array(skillGithubCandidateSchema),
});

export type SkillGithubPreview = z.infer<typeof skillGithubPreviewSchema>;

/**
 * An install: the Skills to take from a preview, fetched at the commit the
 * preview resolved, never the ref, so they are exactly what was reviewed.
 */
export const skillGithubInstallRequestSchema = strictRequest(
  githubSkillSourceSchema.omit({ path: true }).extend({
    commitSha: commitShaSchema,
    skillPaths: z
      .array(githubPathSchema)
      .min(1)
      .max(SKILL_GITHUB_INSTALL_MAX)
      .refine(
        (paths) => new Set(paths).size === paths.length,
        "Skill paths must be unique",
      ),
  }),
);

export type SkillGithubInstallRequest = z.infer<
  typeof skillGithubInstallRequestSchema
>;

/**
 * How each Skill in an install went: `201` installed, or the status and
 * `error` it failed with — `400` a rule it breaks, `404` no Skill at that
 * path, `409` its name is taken. One failing never undoes another.
 */
export const skillGithubInstallResultSchema = z.object({
  results: z.array(
    z.object({
      skillPath: z.string(),
      status: z.number().int(),
      skillId: z.string().optional(),
      name: z.string().optional(),
      error: z.string().optional(),
    }),
  ),
});

export type SkillGithubInstallResult = z.infer<
  typeof skillGithubInstallResultSchema
>;

/**
 * An update check on a Skill installed from GitHub: up to date, or what
 * updating to `toSha` would change. Files are compared by path and sha256;
 * `skillMd` is `SKILL.md` as an export writes it, before and after.
 */
export const skillGithubUpdateCheckSchema = z.discriminatedUnion("upToDate", [
  z.object({ upToDate: z.literal(true) }),
  z.object({
    upToDate: z.literal(false),
    fromSha: z.string(),
    toSha: z.string(),
    files: z.object({
      added: z.array(z.object({ path: z.string(), size: z.number() })),
      removed: z.array(z.object({ path: z.string(), size: z.number() })),
      changed: z.array(
        z.object({
          path: z.string(),
          oldSize: z.number(),
          newSize: z.number(),
        }),
      ),
    }),
    skillMd: z.object({ before: z.string(), after: z.string() }),
    needsSandbox: z.object({ before: z.boolean(), after: z.boolean() }),
  }),
]);

export type SkillGithubUpdateCheck = z.infer<
  typeof skillGithubUpdateCheckSchema
>;

/** An update: the commit the check resolved, never the ref, so it applies exactly what was reviewed. */
export const skillGithubUpdateRequestSchema = z.strictObject({
  commitSha: commitShaSchema,
});

// Tool

export const toolSchema = z.object({
  id: z.string(),
  description: z.string(),
  category: z.string().optional(),
});

// Tool Set

export const toolSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string().optional(),
  tools: z.array(toolSchema),
});

export type ToolSet = z.infer<typeof toolSetSchema>;

// Tool names

/**
 * The ceiling a tool name must satisfy to be callable by a model — the
 * Anthropic/OpenAI tool-name ceiling of 64 characters, tighter than the 128 the
 * MCP specification itself permits, and a stricter character set than that
 * specification's (which also allows `.`).
 *
 * Two producers namespace a tool name under a prefix and are held to this:
 * MCP-sourced tools, under their server's slug (issue #467), and a third-party
 * plugin's Tool-set tools, under its manifest name (issue #664). It is
 * producer-neutral for that reason — {@link namespaceMcpToolName} is one caller,
 * not the owner.
 */
export const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * The separator between a namespace and the tool name under it. `__` rather than
 * anything else because it survives {@link TOOL_NAME_PATTERN}, and because
 * `humanizeToolType` in the frontend treats `_` as a word boundary — so
 * `acme__createIssue` renders as "Acme create issue" with no separator left
 * showing.
 */
export const TOOL_NAME_NAMESPACE_SEPARATOR = "__";

/**
 * Namespace a tool name under a prefix.
 *
 * A name that already looks namespaced (`github__pull`) is prefixed anyway,
 * never stripped: stripping would guess at the author's intent, and would
 * reintroduce a collision for a producer exposing both `pull` and `github__pull`.
 */
export const namespaceToolName = (prefix: string, toolName: string): string =>
  `${prefix}${TOOL_NAME_NAMESPACE_SEPARATOR}${toolName}`;

/**
 * How long a third-party plugin's manifest `name` may be (issue #664).
 *
 * The name is the namespace every one of the plugin's Tool-set tool names enters
 * a turn under, so this and {@link MAX_PLUGIN_TOOL_NAME_LENGTH} together bound
 * the composed name below {@link TOOL_NAME_PATTERN}'s 64 — 24 + 2 + 32 = 58,
 * with six characters of slack. Bounding the two halves is why no total-length
 * check is needed anywhere.
 *
 * The two caps are independent: a short manifest name lends none of its unused
 * characters to a tool name, which is held to its own cap regardless.
 */
export const MAX_PLUGIN_NAME_LENGTH = 24;

/**
 * How long a tool name in a third-party plugin's Tool set may be (issue #664).
 * See {@link MAX_PLUGIN_NAME_LENGTH} for the arithmetic the pair guarantees.
 */
export const MAX_PLUGIN_TOOL_NAME_LENGTH = 32;

// MCP

export function humanizeToolName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word, index) =>
      index === 0
        ? word.charAt(0).toUpperCase() + word.slice(1)
        : word.toLowerCase(),
    )
    .join(" ");
}

/**
 * Derive an MCP's tool-namespace slug from its display `name` (issue #467):
 * lowercase, apostrophes dropped outright (so a possessive collapses onto its
 * unpunctuated spelling — "Marys MCP Server" and "Mary's MCP Server" both
 * resolve to `marys_mcp_server`, which is exactly the pre-existing-collision
 * case the turn-time backstop in the Tool session exists for), every
 * remaining run of characters outside `[a-z0-9]` collapsed to a single `_`,
 * and leading/trailing `_` trimmed. Collapsing runs (rather than mapping each
 * disallowed character individually) is what guarantees a slug never contains
 * `__` — the split point a namespaced tool name is decoded on later — since
 * two adjacent underscores can only arise from two adjacent disallowed
 * characters, which collapse to one.
 *
 * Shared by the MCP create/update schemas below, the create/update routes
 * (uniqueness checks), the MCP test-connection route, and the Tool session's
 * merge site, so every caller agrees on exactly what a given name slugifies
 * to. A name of only disallowed characters slugifies to `""`; the create and
 * update schemas reject that, but this function itself does not, so the
 * one-time data backfill can still resolve pre-existing rows with it.
 */
export const slugifyMcpName = (name: string): string =>
  name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** Namespace a raw MCP-server tool name under its owning MCP's slug. */
export const namespaceMcpToolName = (slug: string, toolName: string): string =>
  namespaceToolName(slug, toolName);

const mcpBearerTokenRefine = {
  validator: (data: { authType: string; bearerToken?: string }) => {
    if (data.authType === "Bearer") {
      return data.bearerToken && data.bearerToken.length > 0;
    }
    return true;
  },
  params: {
    message: "Bearer token is required when auth type is Bearer",
    path: ["bearerToken"],
  },
};

export const MCP_CLIENT_CREDENTIALS_REQUIRED_MESSAGE =
  "Client credentials need a client ID, client secret and issuer";

// Create only: an update may leave out a kept client ID and secret, so the
// backend checks the row it would save instead.
const mcpClientCredentialsRefine = {
  validator: (data: {
    authType: string;
    oauthClientId?: string;
    oauthClientSecret?: string;
    oauthIssuer?: string;
  }) =>
    data.authType !== "ClientCredentials" ||
    (!!data.oauthClientId && !!data.oauthClientSecret && !!data.oauthIssuer),
  params: {
    message: MCP_CLIENT_CREDENTIALS_REQUIRED_MESSAGE,
    path: ["oauthClientId"],
  },
};

const mcpNameSlugifiesRefine = {
  validator: (data: { name: string }) => slugifyMcpName(data.name).length > 0,
  params: {
    message:
      "Name must contain at least one letter or digit — it becomes this MCP's tool-namespace prefix",
    path: ["name"],
  },
};

const mcpBaseSchema = z.object({
  id: z.string(),
  organizationId: z.string().optional(),
  workspaceId: z.string().optional(),
  name: z.string().min(3, tooShort("Name")).max(30),
  slug: z.string(),
  url: z.url(),
  headers: z.record(z.string(), z.string()).optional(),
  // ClientCredentials: the OAuth client_credentials grant, for a service with
  // nobody to sign in. The form shows it as OAuth with a grant type.
  authType: z.enum(["None", "Bearer", "OAuth", "ClientCredentials"]),
  bearerToken: z.string().optional(),
  // Trimmed: a pasted client ID or secret often carries a stray space, which
  // the authorization server then rejects as an unknown client.
  oauthClientId: z.string().trim().optional(),
  oauthClientSecret: z.string().trim().optional(),
  oauthRequestedScope: z.string().trim().max(1024).optional(),
  // ClientCredentials only: the authorization server the client belongs to.
  // The secret is sent to this issuer's token endpoint and nowhere else.
  oauthIssuer: z.url().trim().optional(),
  oauthAuthorized: z.boolean().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const mcpOauthCallbackSchema = z.strictObject({
  code: z.string(),
  state: z.string(),
});

export const mcpSchema = mcpBaseSchema
  .refine(mcpBearerTokenRefine.validator, mcpBearerTokenRefine.params)
  .refine(
    (data) => {
      const hasOrg = Boolean(data.organizationId);
      const hasWorkspace = Boolean(data.workspaceId);
      return (hasOrg || hasWorkspace) && !(hasOrg && hasWorkspace);
    },
    {
      error: "MCP must have either organizationId or workspaceId, but not both",
      path: ["organizationId"],
    },
  );

export type MCP = z.infer<typeof mcpSchema>;

/**
 * An MCP as stored: nullable scope columns and nullable optional fields, as the
 * row resolves from Postgres. OAuth tokens and the cached tool listing are not
 * part of it — no response carries them (see `mcpResponseSchema`).
 */
export const mcpRecordSchema = mcpBaseSchema.extend({
  organizationId: z.string().nullish(),
  workspaceId: z.string().nullish(),
  url: z.url().nullish(),
  headers: z.record(z.string(), z.string()).nullish(),
  bearerToken: z.string().nullish(),
  oauthClientId: z.string().nullish(),
  oauthClientSecret: z.string().nullish(),
  oauthRequestedScope: z.string().max(1024).nullish(),
  oauthIssuer: z.string().nullish(),
});

/**
 * An MCP as a route returns one — one shape for every reader, writes included.
 * Minted OAuth tokens never appear; `oauthAuthorized` reports whether the server
 * is signed in. Operator-entered credentials are `bearerToken` / `headers` plus
 * their presence indicators: a caller who may manage the MCP gets the values,
 * every other caller gets the indicators alone. `scope` is always present.
 */
export const mcpResponseSchema = mcpRecordSchema
  .omit({ oauthClientSecret: true })
  .extend({
    scope: resourceScopeSchema,
    bearerToken: z.string().nullish(),
    bearerTokenSet: secretPresenceSchema,
    headers: z.record(z.string(), z.string()).nullish(),
    headersSet: secretPresenceSchema,
  });

export type McpResponse = z.infer<typeof mcpResponseSchema>;

/** The Workspace and Organization MCP lists. */
export const mcpListResponseSchema = z.object({
  results: z.array(mcpResponseSchema),
});

export const mcpCreateSchema = strictRequest(
  mcpBaseSchema
    .pick({
      name: true,
      url: true,
      headers: true,
      authType: true,
      bearerToken: true,
      oauthClientId: true,
      oauthClientSecret: true,
      oauthRequestedScope: true,
      oauthIssuer: true,
    })
    .refine(mcpBearerTokenRefine.validator, mcpBearerTokenRefine.params)
    .refine(
      mcpClientCredentialsRefine.validator,
      mcpClientCredentialsRefine.params,
    )
    .refine(mcpNameSlugifiesRefine.validator, mcpNameSlugifiesRefine.params),
);

export const mcpUpdateSchema = strictRequest(
  mcpBaseSchema
    .pick({
      name: true,
      url: true,
      headers: true,
      authType: true,
      bearerToken: true,
      oauthClientId: true,
      oauthClientSecret: true,
      oauthRequestedScope: true,
      oauthIssuer: true,
    })
    .refine(mcpBearerTokenRefine.validator, mcpBearerTokenRefine.params)
    .refine(mcpNameSlugifiesRefine.validator, mcpNameSlugifiesRefine.params),
);

const mcpTestBaseSchema = mcpBaseSchema
  .pick({
    url: true,
    headers: true,
    authType: true,
    bearerToken: true,
    oauthClientId: true,
    oauthClientSecret: true,
    oauthRequestedScope: true,
    oauthIssuer: true,
  })
  .refine(mcpBearerTokenRefine.validator, mcpBearerTokenRefine.params);

/**
 * Testing an unsaved MCP: nothing is stored to fall back on, so the form's
 * Name is required to report the tool names the MCP will contribute once
 * saved (issue #467). OAuth needs a stored row for its tokens, so this route
 * refuses it — the stored test does that. Client credentials are tested with
 * the form's own client ID and secret.
 */
export const mcpTestSchema = strictRequest(
  mcpTestBaseSchema
    .extend({ name: z.string().min(1, tooShort("Name")) })
    .refine((data) => data.authType !== "OAuth", {
      error: "OAuth requires a saved MCP",
      path: ["authType"],
    }),
);

/**
 * Testing a stored MCP, addressed by its id in the path. The body holds the
 * form's unsaved edits; `name` is optional because the stored row supplies
 * it.
 */
export const mcpStoredTestSchema = strictRequest(
  mcpTestBaseSchema.extend({ name: z.string().optional() }),
);

// Attachment — the explicit link that surfaces an org-scoped Shared resource
// inside a specific Workspace (ADR-0007 / #154). Polymorphic over resource type.

export const attachmentResourceTypeSchema = z.enum([
  "mcp",
  "provider",
  "skill",
  "agent",
]);
export type AttachmentResourceType = z.infer<
  typeof attachmentResourceTypeSchema
>;

export const ATTACHMENT_RESOURCE_TITLES: Record<
  AttachmentResourceType,
  string
> = {
  mcp: "MCP server",
  provider: "Provider",
  skill: "Skill",
  agent: "Agent",
};

const attachmentBaseSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  resourceType: attachmentResourceTypeSchema,
  resourceId: z.string(),
  createdAt: z.date(),
});

export const attachmentSchema = attachmentBaseSchema;

export const attachmentCreateSchema = strictRequest(
  attachmentBaseSchema
    .pick({
      resourceType: true,
      resourceId: true,
    })
    .extend({
      // why: attaching an Agent normally refuses while its needs are unattached;
      // this asks the server to attach the whole set in one transaction
      includeNeeds: z.boolean().optional(),
    }),
);

// A Shared resource the server worked out an Agent needs in a Workspace.
export const attachmentNeedSchema = z.object({
  resourceType: attachmentResourceTypeSchema,
  resourceId: z.string(),
  name: z.string(),
});
export type AttachmentNeed = z.infer<typeof attachmentNeedSchema>;

export const attachmentNeedsResponseSchema = z.object({
  results: z.array(attachmentNeedSchema),
});

/**
 * Which Shared resource's attachments to list: the list filter is a query
 * parameter pair, validated like every other list filter instead of
 * hand-checked in the handler.
 */
export const attachmentListQuerySchema = z.strictObject({
  resourceType: attachmentResourceTypeSchema,
  resourceId: z.string().min(1),
});

export const orgAttachmentListQuerySchema = attachmentListQuerySchema.extend({
  includeMissing: z.literal("true").optional(),
});

// Blueprint — a named, Organization-scoped macro that, applied to a Workspace,
// creates the Attachments for a chosen set of Shared resources in one step
// (ADR-0008). It is a snapshot, not a living binding: applying stamps
// Attachments at that moment; later edits never disturb already-provisioned
// Workspaces. A Blueprint may only list org-scoped (Shared) resources, so its
// items reuse the Attachment resource-type set.

// The bounds the Blueprint form's counters and `maxLength` attributes read.
export const BLUEPRINT_NAME_MIN_LENGTH = 3;
export const BLUEPRINT_NAME_MAX_LENGTH = 100;
export const BLUEPRINT_DESCRIPTION_MAX_LENGTH = 500;

const blueprintItemSchema = z.object({
  resourceType: attachmentResourceTypeSchema,
  resourceId: z.string(),
});
export type BlueprintItem = z.infer<typeof blueprintItemSchema>;

// Why a Blueprint or Agent attach would carry extra Attachments: the form asks
// the server which Shared resources the selected items need but do not list.
export const blueprintNeedsQuerySchema = z.strictObject({
  items: z.string(),
});

const blueprintBaseSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z
    .string()
    .min(BLUEPRINT_NAME_MIN_LENGTH, tooShort("Name"))
    .max(BLUEPRINT_NAME_MAX_LENGTH),
  description: z
    .string()
    .max(BLUEPRINT_DESCRIPTION_MAX_LENGTH)
    .nullable()
    .optional(),
  // The Shared resources this Blueprint provisions. Deduped/validated by the
  // route; each must be an org-scoped resource in the same organization.
  items: z.array(blueprintItemSchema),
  // Tier 2 pointer-settings (ADR-0008) stamped onto the Workspace on apply.
  // The two provider references must be org-scoped (Shared) — validated by
  // the route. `context` is the default Workspace context text. All optional;
  // a null/omitted slot leaves the Workspace's existing value untouched.
  memoryExtractionProviderId: z.string().nullable().optional(),
  memoryEmbeddingProviderId: z.string().nullable().optional(),
  context: z.string().max(CONTEXT_MAX_LENGTH).nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const blueprintSchema = blueprintBaseSchema;
export type Blueprint = z.infer<typeof blueprintSchema>;

export const blueprintCreateSchema = strictRequest(
  blueprintBaseSchema.pick({
    name: true,
    description: true,
    items: true,
    memoryExtractionProviderId: true,
    memoryEmbeddingProviderId: true,
    context: true,
  }),
);

export const blueprintUpdateSchema = blueprintCreateSchema;

// Apply a Blueprint to an existing Workspace (admin only, ad-hoc re-apply).
export const blueprintApplySchema = z.strictObject({
  workspaceId: z.string(),
});

// Provider

export const providerApiModeSchema = z.enum(["chat", "responses"]);

// Per-model configuration attached to a provider. Replaces the old free-form
// `modelIds: string[]`; each enabled model now carries its own metadata.
//
// `passthroughFileTypes` lists the media types (wildcards like `image/*`
// allowed) the model ingests NATIVELY. It is a capability ROUTER, not a
// security allow-list: an attached file whose type is absent is converted to
// text where possible (extracted for PDF/DOCX, see issue #342) — it is never
// blocked for safety. Empty or absent means none (ADR-0039). This object is the home for per-model
// metadata generally, which is why `contextWindow` lands here too.
//
// `maxExtractedTextChars` caps how much text a single file may inject, whether
// inlined or extracted, protecting small local contexts; omitted means the
// shared `DEFAULT_MAX_EXTRACTED_TEXT_CHARS` default. It stays a character budget
// and is deliberately NOT derived from `contextWindow`: the derivation needs a
// chars-per-token ratio, which is exactly the estimate ADR-0018 rejects, and it
// would silently change file handling for every Provider that declares a
// window.
//
// `contextWindow` is the vendor's published TOTAL token capacity for this
// model, declared by an Org Admin because nothing can discover it — see
// ADR-0018. Optional always: where it is absent, the context meter is
// hidden and nothing else changes.
//
// `maxOutputTokens` caps a SINGLE reply, and unlike `contextWindow` it is
// enforced: it becomes the generation call's output ceiling for every turn on
// this model. Omitted means Platypus sends nothing and the provider's own
// default applies — which is fine for the direct Anthropic provider (it carries
// a per-model fallback table) and silently truncating on Amazon Bedrock, whose
// Converse API omits `inferenceConfig.maxTokens` entirely when nothing is
// passed and falls back to a default far below the model's real ceiling (issue
// #454). Deliberately unbounded above: the only meaningful ceiling is the
// model's own, Platypus cannot know it behind a proxy, and a value the model
// won't take is the vendor's to reject.
//
// The universal wildcard (`*/*` or `*`) is an advanced escape hatch: it sends
// EVERY attached file to the model raw. Values are deliberately NOT validated
// as MIME patterns, so declaring a type the endpoint can't actually ingest is
// the operator's responsibility — e.g. `*/*` on an OpenAI chat-completions
// provider will forward a PDF raw and the endpoint will reject the turn. Use it
// only on endpoints that genuinely accept those types natively.
// --- Model aliases (issue #386, ADR-0017) ---
//
// A Model alias is a stable name a Provider gives one of its enabled models, so
// an Agent or Session can reference the name instead of the concrete vendor id and
// repointing the alias upgrades every reference at once.
//
// The prefix marks REFERENCES, never DEFINITIONS. `modelIds[].alias` holds the
// bare name (`flagship`); `agent.modelId` / `session.modelId` hold
// `alias:flagship`. Those two fields are the only places a string could mean
// either thing, so they are the only ones that need marking — and the marking
// makes a stored row readable on its own, without cross-referencing the
// Provider. The prefix is never user-visible: an Org Admin types `flagship`.
export const MODEL_ALIAS_PREFIX = "alias:";

/**
 * A model id that has been resolved against a Provider's `modelIds` — never a
 * raw `agent.modelId` / `session.modelId`, which may hold an alias reference.
 *
 * Nominal on purpose. Every bug this feature keeps producing has one shape:
 * logic answering "did the model change?" or "which entry is this?" by
 * string-comparing a stored reference. The backend resolver is the sole
 * producer, the capability helpers and the provider SDK require it, so passing
 * an unresolved reference into id-keyed code is a compile error rather than
 * something an audit has to keep catching. Storage types stay plain `string`.
 */
export type ConcreteModelId = string & {
  readonly __concreteModelId: unique symbol;
};

/** Whether a stored model reference names an alias rather than a concrete id. */
export const isAliasReference = (reference: string): boolean =>
  reference.startsWith(MODEL_ALIAS_PREFIX);

/** The bare alias name in a reference, or null when it names a concrete id. */
export const aliasNameFromReference = (reference: string): string | null =>
  isAliasReference(reference)
    ? reference.slice(MODEL_ALIAS_PREFIX.length)
    : null;

/** The narrow shape the reference helpers need — satisfied by `ModelConfig`. */
type AliasableModel = { id: string; alias?: string };

/** The reference a picker submits for an entry: its alias if it has one. */
export const modelReferenceFor = (model: AliasableModel): string =>
  model.alias ? `${MODEL_ALIAS_PREFIX}${model.alias}` : model.id;

/** The label an alias-aware picker shows for an entry. */
export const modelLabelFor = (model: AliasableModel): string =>
  model.alias ?? model.id;

/**
 * Resolve a stored reference to the `modelIds` ENTRY it names.
 *
 * Entry-based rather than string-based so that aliasing an already-referenced
 * model doesn't silently break selection: a stored bare `gpt-4` keeps matching
 * the entry now labelled `flagship`, and `alias:flagship` matches the same
 * entry. Alias names compare case-insensitively (the namespace rule below
 * guarantees at most one match); concrete ids compare exactly, because they are
 * case-sensitive vendor strings. An alias reference NEVER falls back to a
 * like-named concrete id — that ambiguity is what the prefix exists to prevent.
 */
export const findModelEntry = <T extends AliasableModel>(
  models: readonly T[],
  reference: string,
): T | undefined => {
  const aliasName = aliasNameFromReference(reference);
  if (aliasName !== null) {
    const folded = aliasName.toLowerCase();
    return models.find((m) => m.alias?.toLowerCase() === folded);
  }
  return models.find((m) => m.id === reference);
};

/**
 * Resolve a stored reference to the concrete model id it names — the SOLE
 * producer of `ConcreteModelId`, shared by the backend and frontend resolvers
 * so the brand has exactly one mint. `undefined` means the reference names
 * nothing this Provider has, which callers must treat as a hard error rather
 * than falling back to another model.
 *
 * Takes already-normalized entries because the two sides normalize differently
 * (the backend also fills provider-type passthrough defaults).
 */
export const resolveModelReference = (
  models: readonly AliasableModel[],
  reference: string,
): ConcreteModelId | undefined => {
  const entry = findModelEntry(models, reference);
  return entry ? (entry.id as ConcreteModelId) : undefined;
};

/** What a de-migration rewrote when an alias stopped existing (see ADR-0017). */
export const aliasRepointSchema = z.object({
  /** The alias name that no longer exists. */
  alias: z.string(),
  /** The concrete id its references were rewritten to. */
  modelId: z.string(),
  agents: z.number().int().nonnegative(),
});

export type AliasRepoint = z.infer<typeof aliasRepointSchema>;

/**
 * A Provider pointer-setting: always a concrete model id, never an alias.
 *
 * Schema-enforced rather than conventional. `handleEmbeddingConfigChange`
 * decides whether to null every stored embedding by string-comparing the
 * incoming `embeddingModelId` against the stored one, and the provider form
 * gates its confirmation dialog on the same comparison — an alias would leave
 * that string byte-identical across a repoint, skipping both the invalidation
 * and the warning and leaving vectors from a superseded embedding model in
 * place. Aliasing these three would save no edits anyway: each is referenced by
 * exactly one row, the Provider that defines the alias. See ADR-0017.
 */
const pointerModelIdSchema = z
  .string()
  // Case-insensitive on purpose, unlike `isAliasReference`. That helper reads
  // the exact storage format; this is a GUARD, so it rejects anything that
  // merely looks like a reference — `Alias:flagship` would otherwise slip
  // through as a bogus concrete id and fail the turn far from the typo.
  .refine((value) => !value.toLowerCase().startsWith(MODEL_ALIAS_PREFIX), {
    error: "Must be a concrete model id, not a Model alias",
  });

/**
 * Bounds on a declared Context window (ADR-0018). The floor rejects the number
 * of *thousands* — a `128` meaning 128k — because an under-declaration by three
 * orders of magnitude is indistinguishable from a deliberate one at read time
 * and would cripple every reading taken against it. The ceiling sits well above
 * today's largest published window without leaving the field unbounded.
 *
 * Exported because the documentation contract test pins the numbers the
 * Operator-facing docs quote to these, and the provider form's preset list has
 * to stay inside them.
 */
export const CONTEXT_WINDOW_MIN = 1_000;
export const CONTEXT_WINDOW_MAX = 10_000_000;

/**
 * Tool-result clearing (ADR-0018 Notes, issue #524).
 *
 * The core tool names whose results are large, disposable, and safe to clear
 * from what a model call receives once Context occupancy crosses the
 * threshold below. Deny by default: a new core tool is NOT clearable until
 * added here explicitly, which is the safe direction and so needs no
 * announcement.
 *
 * Excludes tools such as `fsWrite`, `fsEdit`, and `shellExec`, whose result
 * records an action. Older delegation results and loaded Skill bodies are
 * eligible, along with bundled files and other read results: both can be
 * large, the newest results are always kept, and the model can call
 * `loadSkill` again if it still needs a Skill's instructions (issue #2348).
 *
 * This is the core half of clearability, not the whole of it: an MCP tool
 * whose server declares `readOnlyHint` is also clearable (ADR-0021, issue
 * #626), resolved separately by the Tool session and combined with this set
 * at the one place both are consulted — `isClearableToolName` in
 * `apps/backend/src/runs/tool-result-clearing.ts`.
 */
export const CLEARABLE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "web_search",
  "read_url",
  "fetchUrl",
  "fsRead",
  "fsList",
  "fsView",
  "readSkillFile",
  "loadSkill",
  "delegate",
  "listSessions",
  // why: kept so stored messages with old calls stay clearable
  "listChats",
  "readTranscript",
  "readArtifact",
  "searchPastSessions",
  "readPastSession",
  "listDelegatedTasks",
  "readDelegatedTask",
]);

/**
 * Bounds on one page of a Session's Transcript, read by the **Sessions** Tool set's
 * `readTranscript` (issue #1005). A page holds at most this many messages and
 * at most this many bytes of them. An oversized message is reduced on its
 * own page and includes a notice.
 *
 * 50 messages and 32 KiB sit between the other read tools' page sizes — a
 * `fetchUrl` page defaults to 5,000 characters, and a Sandbox `fsRead` is
 * capped at 1 MB — while keeping a long Transcript a handful of pages rather
 * than hundreds.
 */
export const AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES = 50;
export const AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES = 32 * 1024;

/**
 * The fraction of the declared Context window at which Tool-result clearing
 * engages. Read against the total window, not the total less the Output
 * ceiling — see the ADR-0018 Notes.
 */
export const TOOL_RESULT_CLEARING_THRESHOLD = 0.7;

/** How many of the most recent clearable tool results survive a clearing pass. */
export const TOOL_RESULT_CLEARING_KEEP_RECENT = 4;

/**
 * Tool-input clearing (ADR-0018 Notes, issue #1722): the core write tools
 * whose bulky input fields are cleared from what a model call receives, at
 * Tool-result clearing's threshold, once the call has succeeded. Each maps to
 * the fields cleared; identifying fields (`path`, …) stay.
 *
 * Safe because what was written is reproducible — the model can read the file
 * back. Deny by default, and core only: no MCP or plugin tool joins,
 * since nothing tells core that another tool's input is reproducible.
 */
export const CLEARABLE_TOOL_INPUT_FIELDS: ReadonlyMap<
  string,
  readonly string[]
> = new Map([
  ["fsWrite", ["content"]],
  ["fsEdit", ["oldString", "newString"]],
]);

/** How many of the most recent clearable write calls keep their input. */
export const TOOL_INPUT_CLEARING_KEEP_RECENT = 4;

/**
 * How many clearable items a batched clearing pass moves the boundary by —
 * our stand-in for Anthropic's `clear_at_least`, which is a token amount we
 * cannot count locally (ADR-0018). Clearing invalidates the Provider's cached
 * prompt prefix from the oldest changed result onward, so a pass that clears
 * one item at a time pays that cost on almost every step while moving the
 * boundary by one. Moving it in fixed batches instead leaves the prefix
 * byte-identical between passes.
 *
 * One constant for both Tool-result and Tool-input clearing, and both
 * frontend mirrors, so the four boundaries move together.
 */
export const TOOL_CLEARING_BATCH = 4;

/**
 * What a cleared Tool result's content becomes in what the model is sent.
 * Deliberately says nothing about re-running the tool: a model told to call it
 * again would spend steps re-fetching what it was just told to forget, and that
 * holds regardless of whether the tool happens to be one core has affirmative
 * reason to believe only reads (issue #626) — the marker's audience is the
 * model, not an Operator deciding what is safe to clear.
 */
export const CLEARED_TOOL_RESULT_MARKER =
  "[Tool result cleared: this content was removed from what was sent to the model to free up space in its context window. It is no longer available here.]";

/**
 * What a cleared Tool input field becomes. Unlike the result marker this
 * points at reading back: the write succeeded, so its effect is still there to
 * read, which is exactly why its input is safe to drop.
 */
export const CLEARED_TOOL_INPUT_MARKER =
  "[Tool input cleared: this content was removed from what was sent to the model to free up space in its context window. The call succeeded; read the file back to see its current state.]";

/**
 * How many of the oldest clearable items a batched pass clears: the largest
 * multiple of `batchSize` that still leaves the newest `keepRecent` untouched.
 * With `n` clearable items, `floor((n - keepRecent) / batchSize) * batchSize`.
 *
 * The boundary therefore moves only every `batchSize` items: between `keepRecent`
 * and `keepRecent + batchSize - 1` stay live, and each append changes no earlier
 * message until the count crosses the next multiple. That is the whole point —
 * an earlier message that does not change keeps the Provider's cached prompt
 * prefix valid (ADR-0041).
 *
 * `keepRecent: 0` is the summary pass, whose input has no protected tail to
 * hold back: it clears every clearable item, because a batch that left some
 * live would defeat the pass's own bound.
 *
 * Returns a prefix length, not a count of live items: callers slice the same
 * oldest-first prefix, and already-cleared items in front of it are no-ops.
 *
 * Shared by Tool-result clearing, Tool-input clearing and both frontend
 * mirrors, so the four cannot round a boundary differently (ADR-0018 Notes
 * record a past divergence between the backend gate and its mirror).
 */
export const clearingPrefixLength = (input: {
  itemCount: number;
  keepRecent: number;
  batchSize: number;
}): number => {
  if (input.keepRecent === 0) return input.itemCount;
  const movable = Math.max(0, input.itemCount - input.keepRecent);
  return Math.floor(movable / input.batchSize) * input.batchSize;
};

/**
 * The Context occupancy readings already persisted on a Session's Active path, in
 * transcript order. Only assistant messages carrying the key count: an absent
 * key means the turn reported no reading, while `null` is an erased reading
 * and reads as unknown, like `nextTurnOccupancy` treats it.
 *
 * Shared so the backend's gate and the frontend mirror cannot disagree about
 * which messages are on the path — a Delete or an Alternative changes this
 * list, and the same change reaches both sides.
 */
export const occupancyReadingsOf = (
  messages: readonly {
    role?: string;
    metadata?: { contextOccupancy?: ContextOccupancyReading | null };
  }[],
): (ContextOccupancyReading | null)[] =>
  messages.flatMap((message) => {
    if (message.role !== "assistant") return [];
    const metadata = message.metadata;
    if (metadata === undefined || !("contextOccupancy" in metadata)) return [];
    return [metadata.contextOccupancy ?? null];
  });

/**
 * Transcript summarising (ADR-0041, issue #1716): a durable **Transcript
 * summary** of a Session's older Transcript, sent to the model in place of the
 * messages it covers.
 *
 * Constants, deliberately not env knobs — the same shape as Tool-result
 * clearing, so an Operator can predict one rule from the one number they set
 * (the declared Context window). No kill switch: a failed summary is never
 * fatal and simply doesn't engage (the signed notes on the ADR).
 */

/**
 * The fraction of the declared Context window at which a turn's finish takes
 * a Transcript summary off the response path. Above Tool-result clearing's own
 * 0.7, so the clearing that needs no model call always gets the first try.
 */
export const TRANSCRIPT_SUMMARY_TRIGGER = 0.8;

/**
 * The fraction at which the pre-turn **backstop** engages: a Session whose
 * Projected occupancy is already this full, with no usable summary, waits for
 * a summary before calling the model rather than risking a Provider overflow.
 */
export const TRANSCRIPT_SUMMARY_BACKSTOP = 0.95;

/**
 * How many of the most recent turns a summary leaves verbatim — the anchor is
 * the assistant message before them. The tail that is not re-sent as summary
 * keeps the last exchange in full so the model answers what the User just
 * asked. With an earlier summary already in place the kept tail shrinks (see
 * `TRANSCRIPT_SUMMARY_KEEP_TURNS_WITH_SUMMARY`), so a heavy tail cannot cause
 * a summary on every turn.
 */
export const TRANSCRIPT_SUMMARY_KEEP_TURNS = 4;

/**
 * The kept tail when the reading that triggers a summary was itself taken
 * with a summary in place: one turn, so a turn whose tail alone crossed the
 * trigger does not grow a new summary on top of the one it already reads.
 */
export const TRANSCRIPT_SUMMARY_KEEP_TURNS_WITH_SUMMARY = 1;

/**
 * The summary-handoff call's output ceiling, the same as memory extraction's.
 * On a thinking model it counts the reasoning too, and a reply that reaches it
 * is a failed summary, not a stored one — so it leaves room for a long Session's
 * summary after the model's thinking. A fixed constant, not derived from a
 * Context window; the Agent's own model is held to its declared Max output
 * tokens.
 */
export const TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS = 8_192;

/**
 * A Context occupancy reading as it is stored on an assistant message
 * (`AgentSessionMessageMetadata.contextOccupancy`): the input-token count the vendor
 * reported for the last model call of a turn, and that call's output count.
 *
 * Both figures are the vendor's own. Nothing here is estimated, and no reading
 * is ever synthesised where a Provider reported no usage (ADR-0018).
 */
export type ContextOccupancyReading = {
  inputTokens: number;
  outputTokens: number | null;
};

/**
 * The size the NEXT model call starts at, given the last one's reading:
 * everything that call was sent, plus the reply it produced, because a Session
 * re-sends its Transcript in full and that reply is now part of it.
 *
 * Distinct from Context occupancy itself, which is one call's input count and
 * is what a retrospective display (a Trigger run's stats) should show. This is
 * the forward-looking figure, and the one to show anywhere a reader is about to
 * send — the composer's meter — or anywhere a decision is being made about the
 * call that has not happened yet: Tool-result clearing's gate on a turn's first
 * call.
 *
 * ADR-0018 anticipated this derivation ("makes the next turn's starting size
 * derivable exactly") without naming it; it lives here rather than in either
 * app because both compute it and a silent disagreement between them shows up
 * as a meter contradicting the clearing it is supposed to explain.
 *
 * `null`/absent output means the Provider reported an input count and no output
 * one. The reply's tokens are then unknown, not zero, so this reads low by
 * however many they were — the same conservative direction as an under-declared
 * window, and the only alternative would be estimating them.
 */
export const nextTurnOccupancy = (
  reading: ContextOccupancyReading | null | undefined,
): number | undefined =>
  reading ? reading.inputTokens + (reading.outputTokens ?? 0) : undefined;

/**
 * Whether a clearing pass engages (ADR-0041's trigger, made sticky).
 *
 * True when the current reading is at or above the trigger, or when any
 * reading already persisted on the Active path projects at or above it. The
 * second half is what stops the gate flip-flop: a pass clears a batch, the
 * turn's last reading is taken with that batch in place and falls back under
 * the trigger, and gating on the latest reading alone would re-send every
 * cleared item next turn — then clear again the turn after.
 *
 * Readings come from the Active path the caller is working from, so a Delete
 * or an Alternative that removes the high reading disengages clearing
 * naturally, with no stored flag to go stale.
 *
 * ponytail: after a Transcript summary, the covered messages stay on the
 * Active path, so a pre-summary high reading keeps clearing engaged even with
 * headroom. Accepted: the pass only drops older read-only results and
 * successful write inputs, which is harmless.
 */
export const clearingEngaged = (input: {
  occupancy?: number;
  contextWindow?: number;
  thresholdFraction: number;
  priorReadings?: readonly (ContextOccupancyReading | null)[];
}): boolean => {
  const { occupancy, contextWindow, thresholdFraction } = input;
  if (contextWindow === undefined) return false;
  const trigger = contextWindow * thresholdFraction;
  if (occupancy !== undefined && occupancy >= trigger) return true;
  return (input.priorReadings ?? []).some((reading) => {
    const projected = nextTurnOccupancy(reading);
    return projected !== undefined && projected >= trigger;
  });
};

/**
 * Top-level request-body keys Platypus itself writes, which no Reasoning map
 * fragment may set and no Thinking budget may be sent under (ADR-0040).
 * `max_tokens`/`max_completion_tokens` belong to the Output ceiling and
 * `response_format` to structured output; the rest are the request's own
 * shape. Sampling keys are not here: a fragment may default them, and the run
 * drops any the Agent or Session already set (#1521).
 */
export const REASONING_RESERVED_KEYS = [
  "model",
  "messages",
  "tools",
  "tool_choice",
  "stream",
  "stream_options",
  "n",
  "max_tokens",
  "max_completion_tokens",
  "response_format",
] as const;

/** The most a Reasoning map may weigh, as JSON. */
export const REASONING_MAP_MAX_BYTES = 16 * 1024;

const isReservedKey = (key: string): boolean =>
  (REASONING_RESERVED_KEYS as readonly string[]).includes(key);

/** A request-body fragment: a plain JSON object. */
const reasoningFragmentSchema = (where: string) =>
  z
    .record(z.string(), z.unknown(), {
      error: `${where} must be a JSON object`,
    })
    .superRefine((fragment, ctx) => {
      for (const key of Object.keys(fragment).filter(isReservedKey)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${where} cannot set "${key}": Platypus sets that field itself`,
        });
      }
    });

// Values are `unknown` rather than `z.json()`: a fragment only ever arrives as
// parsed JSON, and the recursive JSON type is too deep for consumers that
// infer through `Provider` (TS2589).
export type ReasoningFragment = Record<string, unknown>;

/**
 * The Reasoning map an Org Admin declares on a Model entry (ADR-0040): which
 * Reasoning controls the model has and the request-body fragment each one
 * becomes. Every key is optional; a missing key hides that control.
 */
export const reasoningMapSchema = z
  .object({
    always: reasoningFragmentSchema("always").optional(),
    thinking: z
      .object(
        {
          on: reasoningFragmentSchema("thinking.on"),
          off: reasoningFragmentSchema("thinking.off"),
        },
        { error: "thinking must be an object with both on and off" },
      )
      .strict()
      .optional(),
    effort: z
      .strictObject(
        Object.fromEntries(
          REASONING_EFFORT_STEPS.map((step) => [
            step,
            reasoningFragmentSchema(`effort.${step}`).optional(),
          ]),
        ) as Record<
          ReasoningEffort,
          z.ZodOptional<ReturnType<typeof reasoningFragmentSchema>>
        >,
        {
          error: (issue) =>
            issue.code === "unrecognized_keys"
              ? `effort has no step named ${issue.keys.map((k) => `"${k}"`).join(", ")}; steps are ${REASONING_EFFORT_STEPS.join(", ")}`
              : undefined,
        },
      )
      .optional(),
    budget: z
      .object({
        field: z
          .string()
          .min(1, "budget.field cannot be empty")
          .refine((field) => !isReservedKey(field), {
            error: (issue) =>
              `budget.field cannot be "${String(issue.input)}": Platypus sets that field itself`,
          }),
      })
      .strict()
      .optional(),
    default: z
      .object({
        thinking: z.boolean().optional(),
        effort: reasoningEffortSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((map, ctx) => {
    const step = map.default?.effort;
    if (step !== undefined && map.effort?.[step] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["default", "effort"],
        message: `default.effort is "${step}", which effort does not declare`,
      });
    }
    if (
      new TextEncoder().encode(JSON.stringify(map)).length >
      REASONING_MAP_MAX_BYTES
    ) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `The Reasoning map is larger than ${REASONING_MAP_MAX_BYTES / 1024} KB`,
      });
    }
  });

export type ReasoningMap = z.infer<typeof reasoningMapSchema>;

export const modelConfigSchema = z.object({
  id: z.string().min(1),
  // The bare alias name. Absent means the model is referenced by its id.
  // Whitespace is trimmed; the remaining name must be non-empty and must not
  // itself look like a reference (no `alias:alias:foo`).
  alias: z
    .string()
    .trim()
    .min(1, "Alias cannot be empty")
    .refine((value) => !value.toLowerCase().startsWith(MODEL_ALIAS_PREFIX), {
      error: `Alias cannot begin with "${MODEL_ALIAS_PREFIX}"`,
    })
    .optional(),
  passthroughFileTypes: z.array(z.string()).default([]),
  maxExtractedTextChars: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  contextWindow: z
    .number()
    .int()
    .min(CONTEXT_WINDOW_MIN)
    .max(CONTEXT_WINDOW_MAX)
    .optional(),
  // ADR-0040. Honoured only by an OpenAI-type Provider in chat mode.
  reasoning: reasoningMapSchema.optional(),
});

export type ModelConfig = z.infer<typeof modelConfigSchema>;

// Provider `modelIds`: per-model config objects only. A bare string is a 400
// — the stored column and the request body share this shape (ADR-0039).
export const modelIdsSchema = z
  .array(modelConfigSchema)
  .min(1, "At least one model is required")
  // Aliases and concrete ids share one flat namespace per Provider. Because the
  // `alias:` prefix is hidden in the UI, an alias named after a real model id
  // would render a second, identical-looking picker option pointing somewhere
  // else entirely. Compared case-insensitively (the maintainer's call on #386):
  // two options differing only in case read as duplicates to a human.
  //
  // A whole-array invariant, so it cannot live on `modelConfigSchema`. The
  // provider form and the API validation get it for free.
  //
  // Only alias-vs-alias and alias-vs-id are checked. Duplicate concrete ids
  // stay legal here and are collapsed by `dedupeModelConfigs` on the route, as
  // they were before aliases existed.
  .superRefine((models, ctx) => {
    const idsFolded = new Set(models.map((m) => m.id.toLowerCase()));
    const seenAliases = new Set<string>();
    models.forEach((model, index) => {
      if (!model.alias) return;
      const folded = model.alias.toLowerCase();
      const clashes = seenAliases.has(folded) || idsFolded.has(folded);
      if (!clashes) {
        seenAliases.add(folded);
        return;
      }
      ctx.addIssue({
        code: "custom",
        path: [index, "alias"],
        message: `Alias "${model.alias}" duplicates another model's alias or id`,
      });
    });
  });

// --- Model file-capability helpers (issue #328) ---
//
// Framework-agnostic and dependency-free, so both the backend gate and the
// frontend warning import the SAME logic instead of maintaining mirrored
// copies. Provider-type strings are accepted loosely (`string`) so callers on
// either side can pass their own provider shape.

/**
 * Extensions whose bytes are plain text (source, config, data, markup). Used
 * to decide the text-vs-binary split by the file's real nature rather than the
 * unreliable browser-supplied media type. Binary document formats
 * (pdf/docx/xlsx/pptx) are deliberately absent — those are extracted rather
 * than inlined (see `EXTRACTABLE_DOCUMENT_EXTENSIONS`).
 */
export const TEXT_LIKE_EXTENSIONS: ReadonlySet<string> = new Set([
  "txt",
  "text",
  "md",
  "markdown",
  "mdx",
  "rst",
  "log",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "ndjson",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "env",
  "properties",
  "xml",
  "html",
  "htm",
  "svg",
  "css",
  "scss",
  "sass",
  "less",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "scala",
  "c",
  "h",
  "cc",
  "cpp",
  "cxx",
  "hpp",
  "cs",
  "php",
  "swift",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "bat",
  "sql",
  "graphql",
  "gql",
  "proto",
  "dockerfile",
  "makefile",
  "gitignore",
  "editorconfig",
  "lua",
  "pl",
  "pm",
  "r",
  "jl",
  "dart",
  "vue",
  "svelte",
  "tf",
  "hcl",
]);

/**
 * The metadata every file-classification decision is made from. Deliberately
 * just the browser-supplied pair — the same shape a `file` message part, an
 * upload, and a stored attachment all reduce to.
 */
export type FileMetadata = { mediaType?: string; filename?: string };

/** A filename's lower-cased extension, or `""` when it has none. */
export const fileExtension = (filename: string | undefined): string => {
  const base = (filename ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
};

/** Whether a filename's extension is a known plain-text/code/config format. */
export const isTextLikeExtension = (filename: string | undefined): boolean =>
  TEXT_LIKE_EXTENSIONS.has(fileExtension(filename));

/**
 * Whether `mediaType` matches any pattern. A pattern may be exact
 * (`application/pdf`), a subtype wildcard ("image slash star"), or the
 * universal wildcard. Case-insensitive; media-type parameters are ignored.
 */
export const mediaTypeMatches = (
  mediaType: string | undefined,
  patterns: string[],
): boolean => {
  if (!mediaType || patterns.length === 0) return false;
  const type = (mediaType.split(";")[0] ?? "").trim().toLowerCase();
  return patterns.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (p === "*/*" || p === "*") return true;
    if (p.endsWith("/*")) return type.startsWith(p.slice(0, -1));
    return type === p;
  });
};

/**
 * Binary document formats the backend can convert to text (issue #342). Kept
 * deliberately narrow — one extractor per format, no OCR. PPTX/XLSX may follow.
 * The backend picks its extractor from this same table, so the classification
 * and the extraction can never disagree about what is extractable.
 */
export type ExtractableDocumentFormat = "pdf" | "docx";

const EXTRACTABLE_DOCUMENTS: ReadonlyArray<{
  format: ExtractableDocumentFormat;
  extensions: readonly string[];
  mediaTypes: readonly string[];
}> = [
  { format: "pdf", extensions: ["pdf"], mediaTypes: ["application/pdf"] },
  {
    format: "docx",
    extensions: ["docx"],
    mediaTypes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  },
];

/**
 * Which extractable format a file is, or `null` for none. Matches on extension
 * OR declared media type, because either can be the reliable half: the OS may
 * tag a `.pdf` as `application/octet-stream`, and a file arriving from a paste
 * buffer may carry a media type but no name. Extension wins when both are known
 * — it survives the media-type lottery that motivated #328.
 */
export const extractableDocumentFormat = (
  file: FileMetadata,
): ExtractableDocumentFormat | null => {
  const ext = fileExtension(file.filename);
  for (const entry of EXTRACTABLE_DOCUMENTS) {
    if (ext && entry.extensions.includes(ext)) return entry.format;
  }
  for (const entry of EXTRACTABLE_DOCUMENTS) {
    if (mediaTypeMatches(file.mediaType, [...entry.mediaTypes])) {
      return entry.format;
    }
  }
  return null;
};

/**
 * Default cap on the characters a single file may inject, whether inlined as
 * text or extracted from a document. Sized to stay well inside a modest local
 * context (~12k tokens) while still carrying a normal report; operators raise or
 * lower it per model with `maxExtractedTextChars`.
 */
export const DEFAULT_MAX_EXTRACTED_TEXT_CHARS = 50_000;

// why: allow roughly four full-budget contributions before clearing or summarising when no Context window is declared (ADR-0018 / ADR-0041)
const FALLBACK_CONTEXT_BUDGET_MULTIPLIER = 4;

export const fallbackContextBudgetChars = (textBudgetChars: number): number =>
  textBudgetChars * FALLBACK_CONTEXT_BUDGET_MULTIPLIER;

export const contextTextSize = (value: unknown): number => {
  const json: string | undefined = JSON.stringify(
    value,
    (_key, part: unknown) => {
      if (typeof part !== "object" || part === null || !("type" in part))
        return part;
      if (
        part.type === "file" &&
        "data" in part &&
        part.data &&
        typeof part.data === "object" &&
        "type" in part.data &&
        part.data.type === "text"
      )
        return part;
      if (
        part.type === "file" ||
        part.type === "image" ||
        part.type === "file-data"
      ) {
        return { type: part.type };
      }
      return part;
    },
  );
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for undefined, functions, or symbols, though typed string
  return json === undefined ? 0 : json.length;
};

/**
 * The effective character cap for a declared (or absent) per-model value. One
 * place decides what a missing, zero, or otherwise nonsense value means, so the
 * schema's `.int().positive()` and the runtime can't drift: a cap is a guard
 * rail, and must never resolve to something that drops the whole document.
 */
export const resolveExtractedTextCap = (declared?: number): number =>
  typeof declared === "number" && Number.isFinite(declared) && declared > 0
    ? declared
    : DEFAULT_MAX_EXTRACTED_TEXT_CHARS;

/**
 * Cut `text` to `end` characters without splitting a surrogate pair, so a
 * truncated string is never left holding half a character.
 */
export const sliceWhole = (text: string, end: number): string =>
  text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(end - 1)) ? end - 1 : end);

export type FileClassification = "passthrough" | "text" | "extract" | "reject";

/**
 * Classify a file from metadata shared by the frontend and backend. The
 * backend can additionally provide its byte-sniff result when content is
 * available.
 *
 * `extract` is checked after `text` — the two sets never overlap, but the
 * ordering makes the precedence explicit: native ingestion beats extraction,
 * and extraction is only ever the branch a `reject` would otherwise have taken.
 */
export const classifyFile = (
  file: FileMetadata,
  passthroughFileTypes: string[],
  contentLooksBinary = false,
): FileClassification => {
  if (mediaTypeMatches(file.mediaType, passthroughFileTypes)) {
    return "passthrough";
  }
  if (isTextLikeExtension(file.filename) && !contentLooksBinary) {
    return "text";
  }
  if (extractableDocumentFormat(file)) {
    return "extract";
  }
  return "reject";
};

/**
 * The three-valued `searchSource` a Provider row stores (ADR-0014) —
 * replaces the `nativeSearchEnabled` switch + `webBackend` select, which
 * fought over the same slot ("this provider's own tool, a plugin backend, or
 * neither" was two fields answering one question). `"none"` and `"native"`
 * are the two reserved literals; anything else is a Web-search backend
 * Contribution's `backend` discriminator.
 */
export const SEARCH_SOURCE_NONE = "none";
export const SEARCH_SOURCE_NATIVE = "native";

// The bound the Provider form's `maxLength` attribute reads.
export const PROVIDER_SECURITY_GUARDRAILS_MAX_LENGTH = 8000;

export const PROVIDER_NAME_MAX_LENGTH = 80;

/**
 * The only placeholder a Provider custom Header **value** may contain. Every
 * occurrence is replaced, on every request, with the Session's id — or, for a
 * headless Trigger run, that run's id — so an upstream can route by a stable
 * per-session value. Header names are never substituted.
 */
export const SESSION_ID_HEADER_PLACEHOLDER = "${SESSION_ID}";

/**
 * Whether every `${` in a header value opens exactly the allowed placeholder.
 * A `$` not followed by `{` is ordinary text, so a price like `costs $5` is
 * untouched; a `${` that never closes, or a differently named token, is not.
 */
const headerValuePlaceholdersValid = (value: string): boolean => {
  let cursor = value.indexOf("${");
  while (cursor !== -1) {
    if (!value.startsWith(SESSION_ID_HEADER_PLACEHOLDER, cursor)) return false;
    cursor = value.indexOf("${", cursor + SESSION_ID_HEADER_PLACEHOLDER.length);
  }
  return true;
};

/**
 * Validated on the field rather than in a schema-level `.refine` so
 * `providerCreateSchema` (`.pick()`ed off `providerRequestSchema`, which
 * inherits these field schemas from `providerBaseSchema`) and
 * `providerUpdateSchema` get it at both Organization and Workspace scope.
 */
const providerHeadersSchema = z
  .record(z.string(), z.string())
  .refine(
    (headers) => Object.values(headers).every(headerValuePlaceholdersValid),
    {
      error: `Header values may only use the ${SESSION_ID_HEADER_PLACEHOLDER} placeholder`,
    },
  );

// Shared by the create shape and the stored record so the two cannot drift.
const providerSecurityGuardrailsSchema = z
  .string()
  .max(PROVIDER_SECURITY_GUARDRAILS_MAX_LENGTH);

// Provider endpoints are called by the SDK verbatim, so a value without an
// http(s) scheme fails on every turn. The empty string stays the "unset"
// sentinel the provider form already submits instead of undefined.
export const providerBaseUrlSchema = z.union([
  z.literal(""),
  z.url({ protocol: /^https?$/ }),
]);

const providerBaseSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z.string().min(3, tooShort("Name")).max(PROVIDER_NAME_MAX_LENGTH),
  providerType: z.enum([
    "OpenAI",
    "OpenRouter",
    "Bedrock",
    "Google",
    "Anthropic",
  ]),
  apiKey: z.string(),
  region: z
    .string()
    // Widened past the common `xx-name-N` shape because partition prefixes
    // (`us-gov-`, `us-iso-`, `eusc-de-`) add segments to the name.
    .regex(/^[a-z]{2,}(-[a-z]+)+-\d+$/, "Invalid AWS region format")
    .optional(),
  baseUrl: providerBaseUrlSchema.optional(),
  headers: providerHeadersSchema.optional(),
  extraBody: z.record(z.string(), z.unknown()).optional(),
  organization: z.string().optional(),
  project: z.string().optional(),
  apiMode: providerApiModeSchema,
  // Which of "no search" / this provider's own tool / a plugin Web-search
  // backend serves the search toggle (ADR-0014). Replaces the old
  // `nativeSearchEnabled` + `webBackend` pair — a switch and
  // a select cannot both gate the same slot without one of them being
  // unreachable-false from the other. `SEARCH_SOURCE_NATIVE` is offered only
  // when `providerHasNativeSearch`; any other non-reserved value is a backend
  // discriminator, not validated against the registry here — the registry is
  // a backend-runtime concern, and a stale id degrades to no search tools
  // plus a warn-log rather than blocking the form.
  //
  // Length-bounded because the value is free text that reaches a log line on
  // every searching turn; 200 is far above a namespaced plugin id
  // (`@scope/name.backend`). Required, and one representation of "no search":
  // `SEARCH_SOURCE_NONE`, never the empty string.
  searchSource: z.string().min(1).max(200),
  // Free-text system-prompt security directives appended LAST (recency) to
  // every run on this provider — including sub-agent runs resolved to this
  // provider. Provider-scoped because guard strength is a property of the model
  // endpoint: weaker self-hosted models warrant more guarding than frontier
  // ones. Append-only and non-suppressible — the escape hatch is to point the
  // agent at a different provider. A prompt-level FLOOR, not a guarantee.
  // Length-bounded against abuse; nullable so existing providers are unchanged.
  securityGuardrails: providerSecurityGuardrailsSchema.nullable().optional(),
  modelIds: modelIdsSchema,
  // The pointer-settings hold a concrete model id and never an alias —
  // enforced on the FIELD, not in a `providerSchema.refine`, because
  // `providerCreateSchema` / `providerUpdateSchema` pick from
  // `providerRequestSchema` (derived from this base) and so never see
  // `providerSchema`'s refinements. The API routes validate with those schemas,
  // which is exactly where the guard has to bite.
  memoryExtractionModelId: pointerModelIdSchema,
  // Job settings for the memory extraction pointer above (ADR-0045).
  memoryExtractionModelSettings: jobSettingsSchema.nullable().optional(),
  embeddingModelId: pointerModelIdSchema.nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const BEDROCK_REGION_REQUIRED_MESSAGE =
  "Region is required for Bedrock providers";

type ProviderType = z.infer<typeof providerBaseSchema>["providerType"];
type ProviderMode = Pick<
  z.infer<typeof providerBaseSchema>,
  "providerType" | "apiMode"
>;

type ProviderCapabilitySpec = {
  embeddings: boolean;
  structuredOutputs: boolean;
  nativeSearch: "always" | "responses" | "never";
  region: boolean;
  requiresApiKey: boolean;
  ambientCredentials: boolean;
  baseUrlRequiresApiKey: boolean;
  extraBody: boolean;
  openAISettings: boolean;
  reasoningMap: boolean;
  openRouterReasoning: boolean;
};

const providerCapabilities = {
  OpenAI: {
    embeddings: true,
    structuredOutputs: true,
    nativeSearch: "responses",
    region: false,
    requiresApiKey: true,
    ambientCredentials: false,
    baseUrlRequiresApiKey: false,
    extraBody: false,
    openAISettings: true,
    reasoningMap: true,
    openRouterReasoning: false,
  },
  OpenRouter: {
    embeddings: true,
    structuredOutputs: true,
    nativeSearch: "always",
    region: false,
    requiresApiKey: true,
    ambientCredentials: false,
    baseUrlRequiresApiKey: false,
    extraBody: true,
    openAISettings: false,
    reasoningMap: false,
    openRouterReasoning: true,
  },
  Bedrock: {
    embeddings: true,
    structuredOutputs: true,
    nativeSearch: "never",
    region: true,
    requiresApiKey: true,
    ambientCredentials: true,
    baseUrlRequiresApiKey: true,
    extraBody: false,
    openAISettings: false,
    reasoningMap: false,
    openRouterReasoning: false,
  },
  Google: {
    embeddings: true,
    structuredOutputs: true,
    nativeSearch: "always",
    region: false,
    requiresApiKey: true,
    ambientCredentials: false,
    baseUrlRequiresApiKey: false,
    extraBody: false,
    openAISettings: false,
    reasoningMap: false,
    openRouterReasoning: false,
  },
  Anthropic: {
    embeddings: false,
    structuredOutputs: true,
    nativeSearch: "always",
    region: false,
    requiresApiKey: true,
    ambientCredentials: false,
    baseUrlRequiresApiKey: false,
    extraBody: false,
    openAISettings: false,
    reasoningMap: false,
    openRouterReasoning: false,
  },
} satisfies Record<ProviderType, ProviderCapabilitySpec>;

const capabilitiesOf = (
  providerType: ProviderType,
): ProviderCapabilitySpec | undefined =>
  Object.hasOwn(providerCapabilities, providerType)
    ? providerCapabilities[providerType]
    : undefined;

export const providerHasEmbeddings = (providerType: ProviderType): boolean =>
  capabilitiesOf(providerType)?.embeddings ?? false;

// A provider can request structured outputs. Individual models determine which
// schemas and output modes their API accepts.
export const providerHasStructuredOutputs = (
  providerType: ProviderType,
): boolean => capabilitiesOf(providerType)?.structuredOutputs ?? false;

export const providerEmbeddingsUnsupportedMessage = (
  providerType: ProviderType,
): string =>
  `Provider type '${providerType}' does not support text embeddings.`;

export const providerUsesRegion = (providerType: ProviderType): boolean =>
  capabilitiesOf(providerType)?.region ?? false;

export type ProviderCapabilityOptions = {
  allowBedrockAmbientCredentials?: boolean;
};

export const providerSupportsAmbientCredentials = (
  providerType: ProviderType,
): boolean => capabilitiesOf(providerType)?.ambientCredentials ?? false;

export const providerRequiresApiKey = (
  providerType: ProviderType,
  options: ProviderCapabilityOptions = {},
): boolean => {
  if (
    options.allowBedrockAmbientCredentials &&
    providerSupportsAmbientCredentials(providerType)
  ) {
    return false;
  }
  return capabilitiesOf(providerType)?.requiresApiKey ?? true;
};

export const BEDROCK_CUSTOM_BASE_URL_REQUIRES_API_KEY =
  "A custom Bedrock Base URL requires an API key";

export const providerAllowsBaseUrl = (
  providerType: ProviderType,
  apiKey?: string,
): boolean =>
  !(capabilitiesOf(providerType)?.baseUrlRequiresApiKey ?? false) ||
  Boolean(apiKey?.trim());

export const providerUsesExtraBody = (providerType: ProviderType): boolean =>
  capabilitiesOf(providerType)?.extraBody ?? false;

export const providerUsesOpenAISettings = (
  providerType: ProviderType,
): boolean => capabilitiesOf(providerType)?.openAISettings ?? false;

type ProviderCapabilityFields = ProviderMode & {
  apiKey?: string;
  region?: string | null;
  baseUrl?: string | null;
  extraBody?: Record<string, unknown> | null;
  organization?: string | null;
  project?: string | null;
  searchSource?: string;
  embeddingModelId?: string | null;
};

/**
 * Normalizes provider-type-specific settings to `empty` (`undefined` for API
 * request payloads, `null` for DB updates) so callers share one rule for which
 * fields each Provider type retains.
 */
export const stripUnsupportedProviderFields = <
  T extends ProviderCapabilityFields,
  TEmpty extends null | undefined,
>(
  data: T,
  empty: TEmpty,
): {
  region: T["region"] | TEmpty;
  baseUrl: T["baseUrl"] | TEmpty;
  extraBody: T["extraBody"] | TEmpty;
  organization: T["organization"] | TEmpty;
  project: T["project"] | TEmpty;
  apiMode: Provider["apiMode"];
  embeddingModelId: T["embeddingModelId"] | TEmpty;
} => {
  const { providerType } = data;
  const usesOpenAI = providerUsesOpenAISettings(providerType);
  const hasEmbeddings = providerHasEmbeddings(providerType);
  return {
    region: providerUsesRegion(providerType) ? data.region : empty,
    baseUrl: providerAllowsBaseUrl(providerType, data.apiKey)
      ? data.baseUrl
      : empty,
    extraBody: providerUsesExtraBody(providerType) ? data.extraBody : empty,
    organization: usesOpenAI ? data.organization : empty,
    project: usesOpenAI ? data.project : empty,
    apiMode: usesOpenAI ? data.apiMode : "responses",
    embeddingModelId: hasEmbeddings ? data.embeddingModelId : empty,
  };
};

const checkProviderCapabilities = (
  data: ProviderCapabilityFields,
  ctx: z.RefinementCtx,
  options: ProviderCapabilityOptions = {},
): void => {
  const { providerType } = data;
  const issue = (field: keyof ProviderCapabilityFields, message: string) =>
    ctx.addIssue({ code: "custom", path: [field], message });

  if (providerRequiresApiKey(providerType, options) && !data.apiKey?.trim()) {
    issue("apiKey", "API key is required");
  }
  if (data.baseUrl && !providerAllowsBaseUrl(providerType, data.apiKey)) {
    issue("baseUrl", BEDROCK_CUSTOM_BASE_URL_REQUIRES_API_KEY);
  }
  if (providerUsesRegion(providerType)) {
    if (!data.region) issue("region", BEDROCK_REGION_REQUIRED_MESSAGE);
  } else if (data.region !== undefined) {
    issue("region", "Region is only supported for Bedrock providers");
  }
  if (data.extraBody !== undefined && !providerUsesExtraBody(providerType)) {
    issue("extraBody", "Extra body is only supported for OpenRouter providers");
  }
  if (!providerUsesOpenAISettings(providerType)) {
    if (data.organization)
      issue(
        "organization",
        "Organization is only supported for OpenAI providers",
      );
    if (data.project)
      issue("project", "Project is only supported for OpenAI providers");
    if (data.apiMode === "chat")
      issue(
        "apiMode",
        "Chat Completions mode is only supported for OpenAI providers",
      );
  }
  if (
    data.searchSource === SEARCH_SOURCE_NATIVE &&
    !providerHasNativeSearch(data)
  ) {
    const nativeSearch = capabilitiesOf(providerType)?.nativeSearch ?? "never";
    issue(
      "searchSource",
      `Provider type '${providerType}' does not support native web search${
        nativeSearch === "responses" && data.apiMode === "chat"
          ? " in Chat Completions mode"
          : ""
      }.`,
    );
  }
  if (!providerHasEmbeddings(providerType)) {
    const message = providerEmbeddingsUnsupportedMessage(providerType);
    if (data.embeddingModelId) issue("embeddingModelId", message);
  }
};

const providerRequestSchema = providerBaseSchema.extend({
  apiKey: providerBaseSchema.shape.apiKey
    .transform((key) => (key.trim() ? key : ""))
    .optional(),
  organization: providerBaseSchema.shape.organization.nullable(),
  project: providerBaseSchema.shape.project.nullable(),
});

export const providerSchema = providerBaseSchema.refine(
  (data) => !providerUsesRegion(data.providerType) || Boolean(data.region),
  { error: BEDROCK_REGION_REQUIRED_MESSAGE, path: ["region"] },
);

export type Provider = z.infer<typeof providerSchema>;

/**
 * A Provider as stored: the create shape with the columns a saved row always
 * resolves, where "unset" is a stored `null` rather than a missing key. Kept
 * apart from {@link providerCreateSchema} so a response can be checked against
 * what the database actually returns.
 */
export const providerRecordSchema = providerBaseSchema.extend({
  region: z.string().nullish(),
  baseUrl: z.string().nullish(),
  headers: providerHeadersSchema.nullish(),
  extraBody: z.record(z.string(), z.unknown()).nullish(),
  organization: z.string().nullish(),
  project: z.string().nullish(),
  securityGuardrails: providerSecurityGuardrailsSchema.nullish(),
  memoryExtractionModelSettings: jobSettingsSchema.nullish(),
  embeddingModelId: pointerModelIdSchema.nullish(),
});

/**
 * A Provider as a route returns one — one shape for every reader.
 *
 * The credential fields are `apiKey` / `headers` plus their presence
 * indicators: a caller who may manage the Provider gets the values, every other
 * caller gets the indicators alone. `scope` is always present, including on the
 * Organization surface where every row is Organization-scoped by construction.
 */
export const providerResponseSchema = providerRecordSchema
  .omit({ apiKey: true, headers: true })
  .extend({
    scope: resourceScopeSchema,
    apiKey: z.string().optional(),
    apiKeySet: secretPresenceSchema,
    headers: providerHeadersSchema.nullish(),
    headersSet: secretPresenceSchema,
  });

export type ProviderResponse = z.infer<typeof providerResponseSchema>;

/** The Workspace and Organization Provider lists. */
export const providerListResponseSchema = z.object({
  results: z.array(providerResponseSchema),
});

/** A Provider update, which reports any alias references it rewrote. */
export const providerUpdateResponseSchema = providerResponseSchema.extend({
  aliasRepoints: z.array(aliasRepointSchema),
});

/**
 * Whether a Provider sends a Model entry's Reasoning map (ADR-0040): only the
 * OpenAI chat-mode path passes raw body fields through. Every other Provider
 * is native: it ignores any map, offers Thinking and every Effort step but no
 * budget, and is sent the SDK's own `reasoning` option (#1689).
 */
export const providerHonoursReasoningMap = (
  provider: Pick<Provider, "providerType" | "apiMode">,
): boolean =>
  (capabilitiesOf(provider.providerType)?.reasoningMap ?? false) &&
  provider.apiMode === "chat";

/** Whether reasoning effort for this Provider is sent as OpenRouter's own option. */
export const providerUsesOpenRouterReasoning = (
  providerType: ProviderType,
): boolean => capabilitiesOf(providerType)?.openRouterReasoning ?? false;

/**
 * Whether a provider can search the web on its own, with no Web-search backend
 * configured — i.e. whether the AI SDK exposes a provider-native `web_search`
 * tool for this provider type and API mode.
 *
 * Lives here because the backend's injection gate and the frontend's toggle
 * visibility must agree, and mirrored copies of a capability table drift. Bedrock has no native search, and
 * OpenAI's lives on the Responses API only — which is why an OpenAI-compatible
 * endpoint on the chat API (vLLM, llama.cpp, LiteLLM) returns false and gains
 * search only through a Web-search backend (ADR-0014).
 *
 * `default` covers unknown provider types conservatively: a type this table has
 * never seen cannot be assumed to carry a native tool.
 */
export const providerHasNativeSearch = (
  provider: Pick<Provider, "providerType" | "apiMode">,
): boolean => {
  const mode = capabilitiesOf(provider.providerType)?.nativeSearch ?? "never";
  return (
    mode === "always" || (mode === "responses" && provider.apiMode !== "chat")
  );
};

/**
 * Whether a URL supplied by a Web-search backend may be presented — passed to the
 * model in a `web_search` result, and rendered as a clickable Sources pill.
 *
 * The backend's egress guard covers **model-supplied** URLs going *into*
 * `read_url`. This covers **backend-supplied** URLs coming *out* of `web_search`,
 * which nothing else checks: a `javascript:` or `data:` href in a clickable pill
 * is a live hole, and dropping the entry also keeps garbage out of the context
 * window.
 *
 * Shared rather than mirrored for `providerHasNativeSearch`'s reason, with more
 * at stake: core drops an unpresentable result before the model sees it and the
 * frontend re-checks before it reaches the DOM, so the two are belt-and-braces on
 * one rule. Two copies of a security predicate drift, and the frontend's is the
 * copy that decides what becomes an `href`.
 *
 * Scheme only. Length is a separate, caller-owned concern — core bounds a result
 * URL by `MAX_URL_CHARS` before this runs, because the treatment differs (a URL
 * cut to fit is a broken link, so it is dropped, not truncated).
 */
export const isPresentableUrl = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * The `toolMetadata` key that marks a `web_search` / `read_url` Tool as one core
 * built around a Web-search backend's executors (ADR-0014).
 *
 * The tool *name* cannot identify one: provider-native search registers under the
 * same `web_search` key on OpenAI, OpenRouter and Anthropic, so a native call and
 * a plugin call produce message parts of the same type. The AI SDK's
 * `providerExecuted` separates them wherever a provider sets it — Anthropic and
 * OpenAI do, on the first chunk — but that flag belongs to the provider package,
 * and `@openrouter/ai-sdk-provider` never sets it, so a discriminator built on it
 * alone is only as good as each vendor's plumbing.
 *
 * Core owns the Tool it builds, so it marks it: the AI SDK propagates a Tool's
 * `metadata` onto the tool call's `toolMetadata` and from there onto UI message
 * parts, which persist with the message. Nothing a provider executes can carry
 * this key, on any vendor, whether or not that vendor reports itself.
 *
 * Shared here rather than mirrored for `isPresentableUrl`'s reason: the frontend
 * reads what the backend writes, and two copies of the key drift.
 *
 * Also stamped on the web-fetch Tool set's `fetchUrl` (issue #525): that tool is
 * not a Web-search backend, but it is core-built in exactly the same sense — a
 * fixed, model-facing contract with no vendor behind it — and needs the same
 * "core built this, don't guess" signal so its page reads join the Web tool
 * block instead of dumping page content into the Transcript.
 */
export const WEB_BACKEND_TOOL_MARKER = "platypusWebBackend";

/**
 * The `toolMetadata` key holding the outcome of backend-side web-tool
 * normalization (issue #525): one shape for a native provider search, a
 * Web-search backend's search or page read, and the web-fetch Tool set's
 * `fetchUrl` — computed once, server-side (`normalizeWebToolPart` in
 * `apps/backend/src/runs/web-tool-normalize.ts`), and read by the frontend
 * with no vendor knowledge of its own.
 *
 * Absent means "not a recognised web tool" — the part renders on the generic
 * tool renderer. Never inferred from the payload on the frontend; the backend
 * is the only place that decides this.
 */
export const WEB_TOOL_NORMALIZED_KEY = "platypusNormalizedWebTool";

/**
 * A web tool's result, reduced to what every reader needs regardless of which
 * search ran, which page-reader fetched it, or which vendor answered — the
 * uniform presentation issue #525 asks for. Supersedes the frontend's old,
 * search-only `WebSearchSource`-adjacent shape, which could not express a
 * page read at all.
 *
 * `kind` follows what actually happened, not which tool was called: OpenAI's
 * hosted web tool covers a search, an opened page, and an in-page find under
 * one tool name, and only its output says which occurred.
 *
 * `results` is present only for a Web-search backend's search — the one case
 * whose entries may still be lifted into the Sources row (ADR-0014). Native
 * search deliberately omits it: the Provider emits its own citation parts for
 * the pages it actually used, and lifting a native search's full result list
 * as well would fill the row with pages the reply never cited. `resultCount`
 * carries a native search's raw, unfiltered count instead — the entries the
 * vendor returned, not the subset that could become a pill.
 */
export type NormalizedWebToolResult =
  | {
      kind: "search";
      query?: string;
      results?: Array<{ title: string; url: string; snippet?: string }>;
      resultCount?: number;
      answer?: string;
      error?: string;
    }
  | {
      kind: "page";
      url?: string;
      contentType?: string;
      contentLength?: number;
      truncated?: boolean;
      error?: string;
    }
  | {
      kind: "find";
      url?: string;
      pattern?: string;
      error?: string;
    };

/**
 * Tool names a Provider may execute natively for web search, keyed by the part
 * type the AI SDK produces (`tool-<name>`). Read alongside `providerExecuted`,
 * never alone: `google_search` is in this set purely because Google's native
 * search registers under a name the old shape-guessing discriminator never
 * saw, not because the name alone proves anything.
 */
export const WEB_TOOL_KNOWN_NATIVE_SEARCH_NAMES: ReadonlySet<string> = new Set([
  "web_search",
  "google_search",
]);

const providerCreateRequestSchema = providerRequestSchema.pick({
  name: true,
  providerType: true,
  apiKey: true,
  region: true,
  baseUrl: true,
  headers: true,
  extraBody: true,
  organization: true,
  project: true,
  apiMode: true,
  searchSource: true,
  securityGuardrails: true,
  modelIds: true,
  memoryExtractionModelId: true,
  memoryExtractionModelSettings: true,
  embeddingModelId: true,
});

export const providerCreateSchemaFor = (
  options: ProviderCapabilityOptions = {},
) =>
  strictRequest(providerCreateRequestSchema).superRefine((data, ctx) =>
    checkProviderCapabilities(data, ctx, options),
  );

export const providerCreateSchema = providerCreateSchemaFor();

/**
 * Why a Provider's Test action failed, as a class the UI can explain: the
 * Provider's own message arrives alongside it, verbatim, so the class says what
 * to fix and the message says what the vendor said.
 */
export const providerTestFailureClassSchema = z.enum([
  "api-key-rejected",
  "model-not-available",
  "api-mode-wrong",
  "base-url-unreachable",
  "rate-limited",
  "embeddings-unsupported",
  "unknown",
]);
export type ProviderTestFailureClass = z.infer<
  typeof providerTestFailureClassSchema
>;

/**
 * Testing one model from the Provider form. It carries only the fields opening
 * the connection reads, plus optional search and embedding settings so a probe
 * can flag an unsupported configuration. Name is optional and follows the
 * create rule when present. The test schema picks fields from
 * `providerRequestSchema` so connection tests and saves share the same field
 * definitions before request-specific refinements are applied.
 *
 * A chat test names a model the Provider's own `modelIds` list contains; an
 * embedding test does not, because the Embedding model ID is typed rather than
 * picked from that list. The `kind` discriminator decides which rule applies.
 */
const providerTestRequestSchema = providerRequestSchema
  .pick({
    providerType: true,
    apiKey: true,
    region: true,
    baseUrl: true,
    headers: true,
    extraBody: true,
    organization: true,
    project: true,
    apiMode: true,
    modelIds: true,
    embeddingModelId: true,
  })
  .extend({
    name: providerBaseSchema.shape.name.optional(),
    kind: z.enum(["chat", "embedding"]).default("chat"),
    modelIds: modelIdsSchema.optional(),
    modelId: z.string().min(1),
    searchSource: providerBaseSchema.shape.searchSource.optional(),
  });

export const providerTestSchemaFor = (
  options: ProviderCapabilityOptions = {},
) =>
  strictRequest(providerTestRequestSchema)
    .superRefine((data, ctx) => checkProviderCapabilities(data, ctx, options))
    .superRefine((data, ctx) => {
      if (data.kind === "chat" && !data.modelIds) {
        ctx.addIssue({
          code: "custom",
          message: "At least one model is required to test a chat model",
          path: ["modelIds"],
        });
      }
    });

export const providerTestSchema = providerTestSchemaFor();
export type ProviderTest = z.infer<typeof providerTestSchema>;

/**
 * The Test action's result. A failing test is still a completed request — the
 * class is the outcome, not an HTTP error — so both arms are a 200. Every arm
 * names the model that was tested, and says whether a `${SESSION_ID}` header
 * placeholder was replaced with the fixed test id.
 */
export const providerTestResponseSchema = z.discriminatedUnion("success", [
  z.object({
    success: z.literal(true),
    modelId: z.string(),
    /** How many dimensions an embedding test got back; absent for a chat test. */
    dimensions: z.number().int().positive().optional(),
    sessionIdSubstituted: z.boolean(),
  }),
  z.object({
    success: z.literal(false),
    modelId: z.string(),
    failureClass: providerTestFailureClassSchema,
    message: z.string(),
    sessionIdSubstituted: z.boolean(),
  }),
]);
export type ProviderTestResponse = z.infer<typeof providerTestResponseSchema>;

// Sandbox

// The id of the tool set that gives an Agent the Workspace's Sandbox tools.
export const SANDBOX_TOOLSET_ID = "sandbox";

// Workspace-default environment variables merged into every sandbox shell.exec
// call. See docs/adr/0004-sandbox-workspace-default-env-vars.md for rationale,
// threat model, and merge precedence.
export const SANDBOX_ENV_MAX_ENTRIES = 64;
export const SANDBOX_ENV_MAX_VALUE_BYTES = 4 * 1024;
const SANDBOX_ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const sandboxEnvSchema = z
  .record(
    z.string().regex(SANDBOX_ENV_KEY_REGEX, {
      error: "env keys must match POSIX env var rules: [A-Za-z_][A-Za-z0-9_]*",
    }),
    z
      .string()
      .refine(
        (v) => Buffer.byteLength(v, "utf8") <= SANDBOX_ENV_MAX_VALUE_BYTES,
        {
          error: `env values must be at most ${SANDBOX_ENV_MAX_VALUE_BYTES} bytes`,
        },
      ),
  )
  .refine((rec) => Object.keys(rec).length <= SANDBOX_ENV_MAX_ENTRIES, {
    error: `at most ${SANDBOX_ENV_MAX_ENTRIES} env entries are allowed`,
  });

const sandboxBaseSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string().min(3, tooShort("Name")).max(30),
  backend: z.string().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  // Two-tier env (ADR-0004 amendment, ADR-0006): adminEnv is org-admin-managed
  // and wins at merge; userEnv is workspace-owner-managed. See the sandbox
  // route for field-level authorization and the admin/user collision check.
  adminEnv: sandboxEnvSchema.optional(),
  userEnv: sandboxEnvSchema.optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

// The read model. A response never carries `credentials`; `hasCredentials`
// says whether any are stored, and `transfer` which file-transfer directions
// the backend offers.
export const sandboxSchema = sandboxBaseSchema
  .omit({ credentials: true })
  .extend({
    hasCredentials: z.boolean(),
    transfer: z.object({ upload: z.boolean(), download: z.boolean() }),
  });

export type Sandbox = z.infer<typeof sandboxSchema>;

export const sandboxCreateSchema = strictRequest(
  sandboxBaseSchema.pick({
    workspaceId: true,
    name: true,
    backend: true,
    config: true,
    credentials: true,
    adminEnv: true,
    userEnv: true,
  }),
);

// How a Workspace turns Memory on during creation: through the Provider the
// same request creates, or through one of the Shared Providers it attaches.
export const workspaceMemoryCreateSchema = z.discriminatedUnion("source", [
  z.strictObject({ source: z.literal("new") }),
  z.strictObject({
    source: z.literal("shared"),
    providerId: z.string().min(1),
  }),
]);

// Declared after the Provider and Sandbox schemas it nests.
export const workspaceCreateSchemaFor = (
  options: ProviderCapabilityOptions = {},
) =>
  strictRequest(
    workspaceSchema
      .pick({
        name: true,
        context: true,
      })
      .extend({
        // ownerId is admin-assignable (ADR-0008). When omitted, the create
        // handler defaults the owner to the calling admin.
        ownerId: z.string().optional(),
        // Optional resources created with the Workspace in one transaction, so a
        // Workspace can be provisioned ready to use in a single write. The
        // Provider is created in the Organization and attached to the new
        // Workspace.
        provider: providerCreateSchemaFor(options).optional(),
        // Shared Providers of this Organization to attach (ADR-0007).
        sharedProviderIds: z.array(z.string()).optional(),
        // Turn Memory on as part of creation, using the Provider above or one
        // of the Shared Providers attached above.
        memory: workspaceMemoryCreateSchema.optional(),
        sandbox: sandboxCreateSchema.omit({ workspaceId: true }).optional(),
      }),
  ).superRefine((data, ctx) => {
    if (!data.memory) return;
    if (data.memory.source === "new" && !data.provider) {
      ctx.addIssue({
        code: "custom",
        path: ["memory"],
        message: "Creating Memory requires creating a Provider",
      });
    }
    if (
      data.memory.source === "shared" &&
      !data.sharedProviderIds?.includes(data.memory.providerId)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["memory", "providerId"],
        message: "Memory provider must be one of sharedProviderIds",
      });
    }
  });

export const workspaceCreateSchema = workspaceCreateSchemaFor();

export const sandboxUpdateSchema = strictRequest(
  sandboxBaseSchema.pick({
    name: true,
    backend: true,
    config: true,
    credentials: true,
    adminEnv: true,
    userEnv: true,
  }),
);

// Invitation

export const invitationStatusSchema = z.enum([
  "pending",
  "accepted",
  "declined",
  "expired",
]);

export const invitationSchema = z.object({
  id: z.string(),
  email: z.email(),
  organizationId: z.string(),
  // Null once the inviter's account has been deleted.
  invitedBy: z.string().nullable(),
  status: invitationStatusSchema,
  // Optional name for the Workspace provisioned when this invitation is
  // accepted (ADR-0008). When null/omitted the accept handler defaults it to
  // "<member name>'s Workspace".
  workspaceName: z
    .string()
    .min(WORKSPACE_NAME_MIN_LENGTH, tooShort("Workspace name"))
    .max(WORKSPACE_NAME_MAX_LENGTH)
    .nullable()
    .optional(),
  // The ordered set of Blueprints applied to the provisioned Workspace on
  // accept (ADR-0009). Stored in the invitation_blueprint junction; surfaced
  // here in `position` order on reads.
  blueprintIds: z.array(z.string()).optional(),
  // Redemption token minted with the invitation (ADR-0019, #549). Every
  // invitation has one; the column is NOT NULL.
  token: z.string(),
  expiresAt: z.date(),
  createdAt: z.date(),
});

export type Invitation = z.infer<typeof invitationSchema>;

export const invitationCreateSchema = strictRequest(
  invitationSchema.pick({
    email: true,
    workspaceName: true,
    blueprintIds: true,
  }),
);

export const invitationListItemSchema = invitationSchema.extend({
  organizationName: z.string().optional(),
  invitedByName: z.string().nullable().optional(),
});

export type InvitationListItem = z.infer<typeof invitationListItemSchema>;

// Response of the unauthenticated invitation-link resolution endpoint
// (#549, ADR-0019): only what a bare "choose a password" form needs to
// look legitimate rather than like a phishing page. Never the inviter,
// the Blueprint set, or the Workspace name.
export const invitationLinkResolutionSchema = z.object({
  email: z.email(),
  organizationName: z.string(),
});

export type InvitationLinkResolution = z.infer<
  typeof invitationLinkResolutionSchema
>;

// Body of the unauthenticated invitation-link registration endpoint
// (#549, ADR-0019). The email is deliberately absent: it comes only from
// the token server-side, matching the frontend's non-editable email field.
export const invitationRedemptionRegisterSchema = z.strictObject({
  name: z.string().min(1, tooShort("Name")),
  password: z.string().min(8),
});

// Response of the invitation-link redemption and accept endpoints (#549,
// ADR-0019): where the accept landed the new member, so the client can send
// them straight to the Workspace it just provisioned.
export const invitationAcceptResultSchema = z.object({
  message: z.string(),
  organizationId: z.string(),
  workspaceId: z.string(),
});

export type InvitationAcceptResult = z.infer<
  typeof invitationAcceptResultSchema
>;

// Response of the unauthenticated sign-up availability endpoint (#550,
// ADR-0019): whether public sign-up is open, or an Invitation link is the only
// way to an account. The one thing the frontend reads to decide whether to
// offer Sign up.
export const signUpAvailabilitySchema = z.object({
  open: z.boolean(),
});

export type SignUpAvailability = z.infer<typeof signUpAvailabilitySchema>;

export const providerUpdateSchema = providerCreateSchema;
export const providerUpdateSchemaFor = providerCreateSchemaFor;

export type ProviderUpdateData = z.infer<typeof providerUpdateSchema>;

// Organization Member

export const orgRoleSchema = z.enum(["admin", "member"]);

export type OrgRole = z.infer<typeof orgRoleSchema>;

export const organizationMemberSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  userId: z.string(),
  role: orgRoleSchema,
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const organizationMemberUpdateSchema = strictRequest(
  organizationMemberSchema.pick({
    role: true,
  }),
);

/**
 * What Remove from org does with one Workspace the member owns: transfer it
 * to another member, or delete it (ADR-0035).
 */
export const memberWorkspaceDecisionSchema = z.discriminatedUnion("action", [
  workspaceTransferSchema.extend({
    workspaceId: z.string().min(1),
    action: z.literal("transfer"),
  }),
  z.object({ workspaceId: z.string().min(1), action: z.literal("delete") }),
]);

export type MemberWorkspaceDecision = z.infer<
  typeof memberWorkspaceDecisionSchema
>;

/**
 * Remove from org: one decision for each Workspace the member owns. The array
 * is required — `[]` states "owns none", while a missing key is a 400 rather
 * than a guess.
 */
export const organizationMemberRemoveSchema = z.strictObject({
  workspaces: z.array(memberWorkspaceDecisionSchema),
});

export const organizationMemberWithUserSchema = organizationMemberSchema.extend(
  {
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      image: z.string().nullable().optional(),
    }),
  },
);

// Combined Org Member for List

export const orgMemberListItemSchema = organizationMemberWithUserSchema.extend({
  isSuperAdmin: z.boolean(),
  // Banned now; a banned member cannot receive a Workspace transfer.
  isBanned: z.boolean(),
});

export type OrgMemberListItem = z.infer<typeof orgMemberListItemSchema>;

// Context

export const contextSchema = z.object({
  id: z.string(),
  userId: z.string(),
  content: z.string().max(CONTEXT_MAX_LENGTH),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Context = z.infer<typeof contextSchema>;

export const contextCreateSchema = strictRequest(
  contextSchema.pick({
    content: true,
  }),
);

export const contextUpdateSchema = strictRequest(
  contextSchema.pick({
    content: true,
  }),
);

// User fact

export const userFactAuthorSchema = z.enum(["user", "agent", "job"]);
export type UserFactAuthor = z.infer<typeof userFactAuthorSchema>;

export const userFactTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(USER_FACT_TEXT_MAX_LENGTH);

export const userFactSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  text: userFactTextSchema,
  author: userFactAuthorSchema,
  agentSessionId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type UserFact = z.infer<typeof userFactSchema>;

export const userFactListSchema = z.object({
  results: z.array(userFactSchema),
});

export const userFactCreateSchema = strictRequest(
  z.object({
    text: userFactTextSchema,
  }),
);
export const userFactUpdateSchema = strictRequest(
  z.object({
    text: userFactTextSchema,
  }),
);

// Webhook Event (defined here so trigger schemas can reference it). Each
// event's payload is declared beside the name in `webhookEventDataSchemas` at
// the foot of this file, where the Card and Notification pieces it builds on
// are already in scope.

/**
 * The events an **Event Trigger** can subscribe to: the Workspace occurrences
 * the stream's two consumers share.
 */
export const eventTriggerEventSchema = z.enum([
  "notification.created",
  "notification.updated",
  "notification.read",
  "notification.dismissed",
  "card.created",
  "card.updated",
  "card.moved",
  "card.deleted",
]);

export type EventTriggerEvent = z.infer<typeof eventTriggerEventSchema>;

/**
 * Webhook-only events: a Trigger run reaching a terminal status. An Event
 * Trigger never sees them — a run ending must not be able to start another.
 */
export const triggerRunWebhookEventSchema = z.enum([
  "trigger_run.succeeded",
  "trigger_run.failed",
  "trigger_run.cancelled",
  "trigger_run.suppressed",
]);

export type TriggerRunWebhookEvent = z.infer<
  typeof triggerRunWebhookEventSchema
>;

/** Every event a **Webhook** can subscribe to. */
export const webhookEventSchema = z.enum([
  ...eventTriggerEventSchema.options,
  ...triggerRunWebhookEventSchema.options,
]);

export type WebhookEvent = z.infer<typeof webhookEventSchema>;

// Timezone

/** An IANA timezone name: any zone `Intl.DateTimeFormat` accepts, plus `UTC`. */
export const timezoneSchema = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz !== "";
    } catch {
      return false;
    }
  },
  { error: "Invalid timezone" },
);

// Trigger

export const triggerTypeSchema = z.enum(["cron", "event", "inbound"]);

export type TriggerType = z.infer<typeof triggerTypeSchema>;

export const cronTriggerConfigSchema = z.object({
  cronExpression: z.string().min(1),
  timezone: timezoneSchema.default("UTC"),
  isOneOff: z.boolean().default(false),
});

export type CronTriggerConfig = z.infer<typeof cronTriggerConfigSchema>;

export const eventTriggerFiltersSchema = z.object({
  boardId: z.string().optional(),
  columnId: z.string().optional(),
  changedFields: z.array(z.string()).optional(),
});

export const eventTriggerConfigSchema = z.object({
  events: z.array(eventTriggerEventSchema).min(1),
  filters: eventTriggerFiltersSchema.optional(),
});

export type EventTriggerConfig = z.infer<typeof eventTriggerConfigSchema>;

// Inbound Trigger (ADR-0030): fired by an authenticated call to
// `POST /hooks/triggers/:triggerId` rather than a schedule or a Webhook event.

export const INBOUND_TRIGGER_MAX_INPUTS = 10;
export const INBOUND_TRIGGER_INPUT_NAME_MAX_LENGTH = 64;
export const INBOUND_TRIGGER_INPUT_DESCRIPTION_MAX_LENGTH = 500;

/** The token lifetimes an Owner picks from, in days. */
export const BEARER_TOKEN_EXPIRY_DAYS = [30, 90, 180, 365] as const;
export const DEFAULT_BEARER_TOKEN_EXPIRY_DAYS = 90;

/**
 * An input's name is an identifier, so the Instruction can refer to it by name
 * and the caller's JSON key is unambiguous.
 */
export const inboundTriggerInputNameRegex = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const inboundTriggerInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(INBOUND_TRIGGER_INPUT_NAME_MAX_LENGTH)
    .regex(
      inboundTriggerInputNameRegex,
      "Input names start with a letter or underscore and contain only letters, digits and underscores",
    ),
  required: z.boolean().default(false),
  description: z
    .string()
    .max(INBOUND_TRIGGER_INPUT_DESCRIPTION_MAX_LENGTH)
    .optional(),
});

export type InboundTriggerInput = z.infer<typeof inboundTriggerInputSchema>;

// Strict, unlike the cron and event configs: every field here has a default,
// so a non-strict schema would read any other shape — a cron config sent for
// an Inbound Trigger — as a valid config with no inputs.
export const inboundTriggerConfigSchema = z
  .strictObject({
    inputs: z
      .array(inboundTriggerInputSchema)
      .max(INBOUND_TRIGGER_MAX_INPUTS)
      .default([]),
    /**
     * The one required input that identifies the record a call is about (an
     * issue key). The run-rate breaker counts per value of it, and a call for a
     * record that already has an active run returns that run instead.
     */
    recordKey: z.string().optional(),
    /**
     * The lifetime the next token is issued with. Changing it does not move the
     * current token's expiry; regenerating does.
     */
    tokenExpiryDays: z
      .literal(BEARER_TOKEN_EXPIRY_DAYS)
      .default(DEFAULT_BEARER_TOKEN_EXPIRY_DAYS),
  })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    config.inputs.forEach((input, index) => {
      if (seen.has(input.name)) {
        ctx.addIssue({
          code: "custom",
          path: ["inputs", index, "name"],
          message: `Input '${input.name}' is declared more than once`,
        });
      }
      seen.add(input.name);
    });
    if (config.recordKey !== undefined) {
      const keyInput = config.inputs.find((i) => i.name === config.recordKey);
      if (!keyInput?.required) {
        ctx.addIssue({
          code: "custom",
          path: ["recordKey"],
          message: "The record key must name a required input",
        });
      }
    }
  });

export type InboundTriggerConfig = z.infer<typeof inboundTriggerConfigSchema>;

// The bounds the Trigger form, shared schemas and Tool read.
export const TRIGGER_NAME_MIN_LENGTH = 1;
export const TRIGGER_NAME_MAX_LENGTH = 100;
export const TRIGGER_DESCRIPTION_MIN_LENGTH = 1;
export const TRIGGER_DESCRIPTION_MAX_LENGTH = 500;
export const TRIGGER_INSTRUCTION_MIN_LENGTH = 1;
export const TRIGGER_INSTRUCTION_MAX_LENGTH = 10000;
export const TRIGGER_MAX_RUNS_TO_KEEP_MIN = 1;
export const TRIGGER_MAX_RUNS_TO_KEEP_MAX = 1000;

export const triggerRunStatusSchema = z.enum([
  "pending",
  "running",
  "success",
  "failed",
  "cancelled",
  "suppressed",
]);

export type TriggerRunStatus = z.infer<typeof triggerRunStatusSchema>;

/** Every Trigger field but `type` and `config`, which vary together. */
export const triggerBaseSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  agentId: z.string(),
  name: z
    .string()
    .min(TRIGGER_NAME_MIN_LENGTH, tooShort("Name"))
    .max(TRIGGER_NAME_MAX_LENGTH),
  description: z
    .string()
    .max(TRIGGER_DESCRIPTION_MAX_LENGTH)
    .nullable()
    .optional(),
  instruction: z
    .string()
    .min(TRIGGER_INSTRUCTION_MIN_LENGTH)
    .max(TRIGGER_INSTRUCTION_MAX_LENGTH),
  enabled: z.boolean().default(true),
  maxRunsToKeep: z
    .number()
    .int()
    .min(TRIGGER_MAX_RUNS_TO_KEEP_MIN)
    .max(TRIGGER_MAX_RUNS_TO_KEEP_MAX)
    .default(10),
  // Whether a firing composes the `<memories>` block. Off by default: a
  // headless run should not have a system prompt that drifts with the
  // Workspace User's unrelated interactive-turn activity.
  includeMemories: z.boolean().default(false),
  // Whether memory extraction reads this Trigger's run Sessions. Off by default:
  // a run has no User whose preferences a Memory would capture.
  extractMemories: z.boolean().default(false),
  lastRunAt: z.date().nullable().optional(),
  nextRunAt: z.date().nullable().optional(),
  // One-off Triggers only: when it fired. A fired One-off is spent.
  firedAt: z.date().nullable().optional(),
  // The newest run's status, on list reads; null before the first run.
  lastRunStatus: triggerRunStatusSchema.nullable().optional(),
  // When that newest run started, on list reads; null before the first run.
  // Unlike `lastRunAt`, it always describes the same run as `lastRunStatus`.
  lastRunStartedAt: z.date().nullable().optional(),
  // Inbound Triggers only. The token itself is never returned after it is
  // issued; these describe it.
  tokenStatus: bearerTokenStatusSchema.optional(),
  tokenCreatedAt: z.date().nullable().optional(),
  tokenExpiresAt: z.date().nullable().optional(),
  lastUsedAt: z.date().nullable().optional(),
  lastRejectedAt: z.date().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/**
 * The stored shape, for reading: discriminated on `type`, so narrowing a
 * Trigger's `type` narrows its `config` to that type's schema — the same
 * pairing `triggerCreateSchema` validates writes against.
 */
export const triggerSchema = z.discriminatedUnion("type", [
  triggerBaseSchema.extend({
    type: z.literal("cron"),
    config: cronTriggerConfigSchema,
  }),
  triggerBaseSchema.extend({
    type: z.literal("event"),
    config: eventTriggerConfigSchema,
  }),
  triggerBaseSchema.extend({
    type: z.literal("inbound"),
    config: inboundTriggerConfigSchema,
  }),
]);

export type Trigger = z.infer<typeof triggerSchema>;

const triggerCreateBaseSchema = triggerBaseSchema.pick({
  workspaceId: true,
  agentId: true,
  name: true,
  description: true,
  instruction: true,
  enabled: true,
  maxRunsToKeep: true,
  includeMemories: true,
  extractMemories: true,
});

/**
 * A create names its type, and its config is validated against that type's
 * schema alone — never against whichever member of a union happens to accept
 * it first.
 */
export const triggerCreateSchema = z.discriminatedUnion("type", [
  triggerCreateBaseSchema
    .extend({
      type: z.literal("cron"),
      config: cronTriggerConfigSchema,
    })
    .strict(),
  triggerCreateBaseSchema
    .extend({
      type: z.literal("event"),
      config: eventTriggerConfigSchema,
    })
    .strict(),
  triggerCreateBaseSchema
    .extend({
      type: z.literal("inbound"),
      config: inboundTriggerConfigSchema,
      // `false` creates it with no token, for the Owner to issue later.
      // Omitted, the create issues one and returns it once.
      issueToken: z.boolean().optional(),
    })
    .strict(),
]);

export const triggerUpdateSchema = strictRequest(
  partialWithoutDefaults(
    triggerBaseSchema
      .pick({
        name: true,
        description: true,
        instruction: true,
        agentId: true,
        enabled: true,
        maxRunsToKeep: true,
        includeMemories: true,
        extractMemories: true,
      })
      .extend({ type: triggerTypeSchema }),
  ).extend({
    // An update may omit `type`, so only the stored Trigger settles which
    // schema its config must meet: the backend validates it against that.
    config: z.record(z.string(), z.unknown()).optional(),
  }),
);

// Trigger Run

/**
 * How each run status is written wherever a User reads one — the row badge and
 * the page's status filter. Keyed by the status type, so a status added to the
 * domain fails the typecheck rather than rendering raw.
 *
 * `suppressed` is not a run that failed: it is a firing the run-rate breaker
 * dropped before it started, so the Trigger did not run against that record at
 * all (see the Operator reference on Triggers). Nor is `cancelled`: someone
 * stopped the run, nothing faulted, so it carries no error message (#647).
 */
export const TRIGGER_RUN_STATUS_LABELS: Record<TriggerRunStatus, string> = {
  pending: "Pending",
  running: "Running",
  success: "Success",
  failed: "Failed",
  cancelled: "Cancelled",
  suppressed: "Suppressed",
};

/**
 * A Provider's cached-input breakdown of an input-token figure (issue #734):
 * how many of the input tokens were READ from cache, and how many the model
 * calls caused to be WRITTEN. A breakdown of the figure, never subtracted from
 * it.
 *
 * Both keys optional following the rule `contextOccupancy` sets below: a
 * Provider that reports nothing persists no key, because `0` reads as a
 * measurement rather than "unknown".
 *
 * The single declaration of the pair — spread into `triggerRunStatsSchema` and
 * inferred as `CachedInputTokens`, so the schema and the type cannot drift
 * apart (issue #745).
 */
export const cachedInputTokensShape = {
  /**
   * Cached input tokens READ across the model calls, summed the same way the
   * input figure beside it is. A breakdown of that figure, which already
   * includes cached tokens — never subtracted.
   */
  cacheReadTokens: z.number().int().nonnegative().optional(),
  /**
   * Cached input tokens the model calls caused to be WRITTEN, summed as above.
   * Only present where the Provider reports a write count — OpenAI and Google
   * cache implicitly and report none.
   */
  cacheWriteTokens: z.number().int().nonnegative().optional(),
};

export type CachedInputTokens = z.infer<
  z.ZodObject<typeof cachedInputTokensShape>
>;

/**
 * One (Provider, model) pair's share of a run's Token usage (issue #1634): the
 * run's own model calls are one row, and each Sub-Agent it delegated to adds
 * to the row for the pair that delegate ran on. Rows are merged by pair, so
 * two delegates on the same model are one row.
 */
export const modelUsageSchema = z.object({
  providerId: z.string(),
  model: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  ...cachedInputTokensShape,
});

export type ModelUsage = z.infer<typeof modelUsageSchema>;

/**
 * One Fallback model switch, in the terms every reader names it by: the pair
 * the run was on and the pair it moved to (ADR-0043). Shared by the Run event
 * that records the switch, the run-level stats marker the runs list reads, and
 * the `trigger_run.*` Webhook payload — so all three spell it the same way.
 */
export const modelSwitchSchema = z.object({
  from: z.object({ providerId: z.string(), model: z.string() }),
  to: z.object({ providerId: z.string(), model: z.string() }),
});

export type ModelSwitch = z.infer<typeof modelSwitchSchema>;

export const triggerRunStatsSchema = z.object({
  steps: z.number(),
  toolCalls: z.array(z.object({ name: z.string(), count: z.number() })),
  // Cross-step SUMS, and billing figures: every step's usage folded together.
  // They are rendered on the trigger runs page and deliberately keep that
  // meaning — occupancy gets its own field below rather than reinterpreting a
  // number an Operator already reads (ADR-0018). They include the tokens of
  // every Sub-Agent run the run delegated to — the sum of `usageByModel`.
  inputTokens: z.number(),
  outputTokens: z.number(),
  ...cachedInputTokensShape,
  /** The figures above broken down by (Provider, model). Absent on a run
   *  recorded before the breakdown existed, or that made no model call. */
  usageByModel: z.array(modelUsageSchema).optional(),
  /**
   * How full the model's context got: the input tokens reported for the FINAL
   * step of the run, which is the whole conversation as last sent. A last
   * value, never a sum. Absent where the Provider reported no usage — occupancy
   * is then unknown and nothing is estimated.
   */
  contextOccupancy: z.number().int().nonnegative().optional(),
  /**
   * Set only when the run stopped because it hit the model's output ceiling.
   * Absent rather than `false` so an untruncated run stores nothing, matching
   * the equivalent marker on a Session message.
   */
  truncatedByTokenLimit: z.literal(true).optional(),
  /**
   * Set only when the run's model loop was stopped because it reached its step
   * ceiling with the model still asking to continue. Absent rather than `false`,
   * the same way the output-ceiling marker above is, and never set for a run the
   * no-progress detector halted — that stop is reported as a failure with its
   * own message.
   */
  stoppedAtStepLimit: z.literal(true).optional(),
  /**
   * The run switched to its Fallback model at some point (ADR-0043). Absent on
   * a run that never switched, so the marker's presence is the whole of its
   * meaning — it never changes the run's `status`.
   */
  fallback: modelSwitchSchema.optional(),
});

export type TriggerRunStats = z.infer<typeof triggerRunStatsSchema>;

/**
 * Why one of an Agent's granted Tool sets or MCPs served no tools to a run
 * (#1184): the id names nothing, a plugin factory threw, timed out or returned
 * no tool map, an MCP is missing its URL, rejected its credentials, or could
 * not be reached in time with no last-known listing to fall back on.
 */
export const unloadedToolSetReasonSchema = z.enum([
  "not_found",
  "factory_failed",
  "misconfigured",
  "unauthorized",
  "unreachable",
]);

export type UnloadedToolSetReason = z.infer<typeof unloadedToolSetReasonSchema>;

/**
 * A granted Tool set or MCP that loaded no tools for a run. `name` is its
 * display name, or null when the id names nothing.
 */
export const unloadedToolSetSchema = z.object({
  toolSetId: z.string(),
  name: z.string().nullable(),
  reason: unloadedToolSetReasonSchema,
});

export type UnloadedToolSet = z.infer<typeof unloadedToolSetSchema>;

export const triggerRunSchema = z.object({
  id: z.string(),
  triggerId: z.string(),
  status: triggerRunStatusSchema,
  eventType: z.string().nullable().optional(),
  eventData: z.unknown().nullable().optional(),
  startedAt: z.date(),
  completedAt: z.date().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  stats: triggerRunStatsSchema.nullable().optional(),
  /**
   * The Agent's granted Tool sets and MCPs that loaded no tools for this run,
   * and how many of its tool calls ended in error (#1184). Warnings only:
   * neither ever changes the run's status.
   */
  unloadedToolSets: z.array(unloadedToolSetSchema),
  failedToolCalls: z.number().int().nonnegative(),
  createdAt: z.date(),
});

/**
 * A run as the workspace-wide Trigger runs list returns it: the run plus the
 * name of the Trigger it belongs to. The list mixes runs from every Trigger, so
 * a row that only carried `triggerId` could not name its own Trigger; the
 * listing endpoint already joins the trigger table to scope the query, so the
 * name comes back with it rather than being resolved a second time client-side.
 */
export const triggerRunWithTriggerSchema = triggerRunSchema.extend({
  triggerName: z.string(),
});

export type TriggerRunWithTrigger = z.infer<typeof triggerRunWithTriggerSchema>;

export const triggerRunWithTriggerListSchema = z.object({
  results: z.array(triggerRunWithTriggerSchema),
});

export type TriggerRunWithTriggerList = z.infer<
  typeof triggerRunWithTriggerListSchema
>;

// Run events (#647, ADR-0023)

/**
 * What kind of thing a **Run event** records. Shape only: a tool call, the
 * model streaming a tool call's arguments (`tool-input`, before the call
 * runs), a stretch of reasoning, a stretch of generated text, or a delegation
 * to a Sub-Agent (whose own events nest beneath it). There is deliberately no
 * `step` — the SDK exposes only a step-finish hook, so a step event could not
 * exist when its children are emitted — and no `failed`: failure is a status.
 */
export const runEventTypeSchema = z.enum([
  "tool-call",
  "tool-input",
  "reasoning",
  "text",
  "delegate",
  // A Fallback model switch (ADR-0043): the pair the run left and the pair it
  // moved to. Carries no content beyond those names and the primary's error.
  "model-switch",
]);

export type RunEventType = z.infer<typeof runEventTypeSchema>;

/**
 * How a Run event stands. `running` while open; one of the three terminal
 * values once it ended, or once the run it belongs to ended without it.
 */
export const runEventStatusSchema = z.enum([
  "running",
  "completed",
  "error",
  "cancelled",
]);

export type RunEventStatus = z.infer<typeof runEventStatusSchema>;

/**
 * The most of an error string a Run event keeps, in bytes. The one content a
 * Run event carries at all (ADR-0023); anything longer is stored as a preview
 * that says so, never silently shortened.
 */
export const RUN_EVENT_ERROR_MAX_BYTES = 1024;

/**
 * A failed event's error, capped. `truncated` is explicit — and `originalBytes`
 * is kept — so a reader can tell a short error from a clipped one. The preview
 * is cut on a character boundary, never inside a UTF-8 codepoint.
 */
export const runEventErrorSchema = z.object({
  message: z.string(),
  truncated: z.boolean(),
  originalBytes: z.number().int().nonnegative(),
});

export type RunEventError = z.infer<typeof runEventErrorSchema>;

/**
 * A durable, timestamped record of one thing that happened during a Trigger
 * run — see **Run event** in `GLOSSARY.md`. Carries what it was, when it
 * started, how long it took and how it ended; never what it said (ADR-0023).
 *
 * `startedAt` is an absolute wall-clock instant in epoch milliseconds, so it
 * lines up with backend logs and a delegate's events need no rebasing;
 * `durationMs` comes from a monotonic clock and is null while the event is
 * still open. `parentEventId` is null for an event of the root run and the id
 * of the `delegate` event for an event of that delegate's run. `seq` is the
 * run's monotonic insertion order, kept for incremental polling; display order
 * is by `startedAt`.
 */
export const runEventSchema = z.object({
  id: z.string(),
  runId: z.string(),
  parentEventId: z.string().nullable(),
  seq: z.number().int().nonnegative(),
  type: runEventTypeSchema,
  toolName: z.string().nullable(),
  startedAt: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative().nullable(),
  status: runEventStatusSchema,
  error: runEventErrorSchema.nullable(),
  /**
   * The two pairs a `model-switch` event names; null on every other event.
   * Model identity, not content — the same pairs the run's usage is billed
   * under (ADR-0043).
   */
  modelSwitch: modelSwitchSchema.nullable(),
  /**
   * Set when the run hit its event ceiling while this event was open, so
   * children it would have had were dropped. Marked on the node — not only on
   * the run — so a delegate whose children were dropped does not render as a
   * delegate that did nothing.
   */
  childrenTruncated: z.boolean(),
});

export type RunEvent = z.infer<typeof runEventSchema>;

/**
 * A run as its detail page reads it: the list row's shape plus the fields the
 * list never selects — the final assistant text, whether the run has a
 * Session, and whether the run's timeline was cut at the event ceiling.
 */
export const triggerRunDetailSchema = triggerRunWithTriggerSchema.extend({
  finalText: z.string().nullable().optional(),
  hasSession: z.boolean(),
  eventsTruncated: z.boolean(),
});

export type TriggerRunDetail = z.infer<typeof triggerRunDetailSchema>;

/**
 * The run detail endpoint's response. `events` is the **Run timeline** —
 * ordered by `seq` on the wire; the renderer orders by start time — and may be
 * a partial page when the caller asked only for events past a sequence number.
 */
export const triggerRunDetailResponseSchema = z.object({
  run: triggerRunDetailSchema,
  events: z.array(runEventSchema),
});

export type TriggerRunDetailResponse = z.infer<
  typeof triggerRunDetailResponseSchema
>;

// Notification

/**
 * The Session or Trigger run a Notification was posted from; null outside a run,
 * or once that Session is deleted or that run is pruned.
 */
export const notificationSourceSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("session"), agentSessionId: z.string() }),
    z.object({ kind: z.literal("triggerRun"), triggerRunId: z.string() }),
  ])
  .nullable();

export type NotificationSource = z.infer<typeof notificationSourceSchema>;

export const notificationSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  // Null on a Notification Platypus itself posted, such as a Workspace
  // transfer notice.
  agentId: z.string().nullable(),
  title: z.string().nullable().optional(),
  body: z.string().min(1).max(2000),
  source: notificationSourceSchema,
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const notificationListItemSchema = notificationSchema.extend({
  agentName: z.string().nullable(),
  agentAvatarUrl: z.string().optional(),
  agentAvatarColor: z.number().int().min(0).max(11).optional(),
  isRead: z.boolean(),
});

export type NotificationListItem = z.infer<typeof notificationListItemSchema>;

// Kanban Label Colors

export const KANBAN_LABEL_COLORS = [
  { name: "Red", value: "#ef4444" },
  { name: "Orange", value: "#f97316" },
  { name: "Amber", value: "#f59e0b" },
  { name: "Green", value: "#22c55e" },
  { name: "Teal", value: "#14b8a6" },
  { name: "Blue", value: "#3b82f6" },
  { name: "Indigo", value: "#6366f1" },
  { name: "Purple", value: "#a855f7" },
  { name: "Pink", value: "#ec4899" },
  { name: "Gray", value: "#6b7280" },
] as const;

// Kanban Label

export const kanbanLabelSchema = z.object({
  id: z.string(),
  name: z.string().min(1, tooShort("Name")).max(50),
  color: z.enum(
    KANBAN_LABEL_COLORS.map((c) => c.value) as [string, ...string[]],
  ),
});

export type KanbanLabel = z.infer<typeof kanbanLabelSchema>;

// Kanban Board

const kanbanBoardDescriptionSchema = z.string().max(500).nullable();

export const kanbanBoardSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string().min(1, tooShort("Name")).max(100),
  description: kanbanBoardDescriptionSchema.optional(),
  labels: z.array(kanbanLabelSchema).default([]),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type KanbanBoard = z.infer<typeof kanbanBoardSchema>;

export const kanbanBoardCreateSchema = strictRequest(
  kanbanBoardSchema.pick({
    name: true,
    description: true,
    labels: true,
  }),
);

// PUT replaces the whole board: every editable field is required, so an
// omitted one is a 400 rather than leaving its stored value. `labels` is
// deliberately not defaulted here for the same reason.
export const kanbanBoardUpdateSchema = strictRequest(
  kanbanBoardSchema
    .pick({
      name: true,
      description: true,
      labels: true,
    })
    .extend({
      description: kanbanBoardDescriptionSchema,
      labels: z.array(kanbanLabelSchema),
    }),
);

// Kanban Column

export const kanbanColumnSchema = z.object({
  id: z.string(),
  boardId: z.string(),
  name: z.string().min(1, tooShort("Name")).max(100),
  position: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type KanbanColumn = z.infer<typeof kanbanColumnSchema>;

export const kanbanColumnCreateSchema = strictRequest(
  kanbanColumnSchema.pick({
    name: true,
  }),
);

export const kanbanColumnUpdateSchema = kanbanColumnCreateSchema;

export const kanbanColumnReorderSchema = z.strictObject({
  columnIds: z.array(z.string()).min(1),
});

// Kanban Card Priority

export const kanbanCardPrioritySchema = z.enum([
  "none",
  "low",
  "medium",
  "high",
  "urgent",
]);

export type KanbanCardPriority = z.infer<typeof kanbanCardPrioritySchema>;

export const KANBAN_CARD_PRIORITIES = [
  { value: "none" as const, label: "None", color: null },
  { value: "low" as const, label: "Low", color: "#3b82f6" },
  { value: "medium" as const, label: "Medium", color: "#f59e0b" },
  { value: "high" as const, label: "High", color: "#f97316" },
  { value: "urgent" as const, label: "Urgent", color: "#ef4444" },
] as const;

// Kanban Card Assignee

export const kanbanCardAssigneeSchema = z.object({
  type: z.enum(["user", "agent"]),
  id: z.string(),
});

export type KanbanCardAssignee = z.infer<typeof kanbanCardAssigneeSchema>;

export const kanbanResolvedAssigneeSchema = z.object({
  type: z.enum(["user", "agent"]),
  id: z.string(),
  name: z.string(),
  image: z.string().nullable().optional(),
  avatarColor: z.number().int().min(0).max(11).nullable().optional(),
});

export type KanbanResolvedAssignee = z.infer<
  typeof kanbanResolvedAssigneeSchema
>;

// Kanban Card

/**
 * A Card's due date: an ISO 8601 calendar date (`2026-12-10`, stored as
 * midnight UTC) or an ISO 8601 datetime (`2026-12-10T09:00:00.000Z`, what the
 * frontend sends). `null` clears it. Anything else is rejected here so the
 * service never builds an Invalid Date from a caller's text.
 */
export const kanbanCardDueDateSchema = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .nullable()
  .optional();

export const kanbanCardSchema = z.object({
  id: z.string(),
  columnId: z.string(),
  title: z.string().min(1).max(200),
  body: z.string().nullable().optional(),
  labelIds: z.array(z.string()).default([]),
  assignees: z.array(kanbanCardAssigneeSchema).max(1).default([]),
  dueDate: kanbanCardDueDateSchema,
  priority: kanbanCardPrioritySchema.default("none"),
  position: z.number(),
  createdByUserId: z.string().nullable().optional(),
  createdByAgentId: z.string().nullable().optional(),
  lastEditedByUserId: z.string().nullable().optional(),
  lastEditedByAgentId: z.string().nullable().optional(),
  createdByName: z.string().nullable().optional(),
  lastEditedByName: z.string().nullable().optional(),
  resolvedAssignees: z.array(kanbanResolvedAssigneeSchema).optional(),
  commentCount: z.number().int().default(0),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type KanbanCard = z.infer<typeof kanbanCardSchema>;

export const kanbanCardCreateSchema = strictRequest(
  kanbanCardSchema.pick({
    title: true,
    body: true,
    labelIds: true,
    assignees: true,
    dueDate: true,
    priority: true,
  }),
);

export const kanbanCardUpdateSchema = strictRequest(
  partialWithoutDefaults(
    kanbanCardSchema.pick({
      title: true,
      body: true,
      dueDate: true,
      labelIds: true,
      assignees: true,
      priority: true,
    }),
  ),
);

export const kanbanCardMoveSchema = z.strictObject({
  columnId: z.string(),
  afterCardId: z.string().nullable(),
  /**
   * The column the card was in when the caller last read it. When given, the
   * move applies only while the card is still there, so a caller working from
   * a stale view cannot overwrite a move made in the meantime.
   */
  expectedColumnId: z.string().optional(),
});

// Kanban Card Comment

export const kanbanCardCommentSchema = z.object({
  id: z.string(),
  cardId: z.string(),
  body: z.string().min(1),
  createdByUserId: z.string().nullable().optional(),
  createdByAgentId: z.string().nullable().optional(),
  createdByName: z.string().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const kanbanCardCommentCreateSchema = strictRequest(
  kanbanCardCommentSchema.pick({
    body: true,
  }),
);

export const kanbanCardCommentUpdateSchema = strictRequest(
  partialWithoutDefaults(kanbanCardCommentSchema.pick({ body: true })),
);

export type KanbanCardComment = z.infer<typeof kanbanCardCommentSchema>;

// Kanban Card history

/**
 * The most recent entries a Card's history keeps. Older entries are dropped,
 * never archived: a Card history is working context for whoever acts on the
 * Card next, not an audit trail (ADR-0024). Deliberately a constant rather
 * than an Operator setting — the cap is what keeps the concept honest.
 */
export const KANBAN_CARD_HISTORY_LIMIT = 50;

/**
 * A Label or Column as it stood when the entry was written. The id keeps the
 * entry joinable while the referent exists; the name is what makes it readable
 * after a rename or a deletion — and for a history the snapshot is the more
 * correct of the two, since a Column renamed last month did not have its
 * current name when the Card entered it.
 */
export const kanbanCardHistoryRefSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export type KanbanCardHistoryRef = z.infer<typeof kanbanCardHistoryRefSchema>;

/**
 * One field's movement within a single write. `body` is the deliberate
 * exception and carries no values at all: it is unbounded Markdown, and
 * storing it twice per edit is the capture ADR-0024 refuses. A body edit is
 * legible ("who touched it, when") but not recoverable.
 */
export const kanbanCardHistoryChangeSchema = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("title"),
    before: z.string().nullable(),
    after: z.string().nullable(),
  }),
  z.object({ field: z.literal("body") }),
  z.object({
    field: z.literal("priority"),
    before: kanbanCardPrioritySchema,
    after: kanbanCardPrioritySchema,
  }),
  z.object({
    field: z.literal("dueDate"),
    before: z.string().nullable(),
    after: z.string().nullable(),
  }),
  z.object({
    field: z.literal("assignees"),
    before: z.array(kanbanCardAssigneeSchema),
    after: z.array(kanbanCardAssigneeSchema),
  }),
  z.object({
    field: z.literal("labelIds"),
    before: z.array(kanbanCardHistoryRefSchema),
    after: z.array(kanbanCardHistoryRefSchema),
  }),
  z.object({
    field: z.literal("columnId"),
    before: kanbanCardHistoryRefSchema.nullable(),
    after: kanbanCardHistoryRefSchema,
  }),
]);

export type KanbanCardHistoryChange = z.infer<
  typeof kanbanCardHistoryChangeSchema
>;

/**
 * One write addressed to a Card, as its history remembers it. A `created`
 * entry carries the single `columnId` change that brought the Card into
 * existence; an `updated` entry carries every field that actually moved.
 */
export const kanbanCardHistoryEntrySchema = z.object({
  id: z.string(),
  cardId: z.string(),
  kind: z.enum(["created", "updated"]),
  changes: z.array(kanbanCardHistoryChangeSchema).default([]),
  actorUserId: z.string().nullable().optional(),
  actorAgentId: z.string().nullable().optional(),
  actorName: z.string().nullable().optional(),
  createdAt: z.date(),
});

export type KanbanCardHistoryEntry = z.infer<
  typeof kanbanCardHistoryEntrySchema
>;

// Kanban Board State (nested response)

export const kanbanBoardStateSchema = z.object({
  board: kanbanBoardSchema,
  columns: z.array(
    kanbanColumnSchema.extend({
      cards: z.array(kanbanCardSchema),
    }),
  ),
});

export type KanbanBoardState = z.infer<typeof kanbanBoardStateSchema>;

// Webhook

/** The Webhook form's Name input reads it as `maxLength`. */
export const WEBHOOK_NAME_MAX_LENGTH = 100;

export const webhookSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string().min(1, tooShort("Name")).max(WEBHOOK_NAME_MAX_LENGTH),
  url: z.url().refine((url) => url.startsWith("https://"), {
    error: "Webhook URL must use HTTPS",
  }),
  signingSecret: z.string(),
  headers: z.record(z.string(), z.string()).nullable().optional(),
  enabled: z.boolean(),
  events: z.array(webhookEventSchema).min(1),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Webhook = z.infer<typeof webhookSchema>;

// One shape for both writes. A create fills the two defaults here, so the
// handler has no fallback of its own; an update is the same shape with every
// key optional, so a PATCH touches exactly what it sends.
const webhookWriteSchema = z.object({
  name: z.string().min(1, tooShort("Name")).max(WEBHOOK_NAME_MAX_LENGTH),
  url: z.url().refine((url) => url.startsWith("https://"), {
    error: "Webhook URL must use HTTPS",
  }),
  headers: z.record(z.string(), z.string()).nullable().optional(),
  enabled: z.boolean(),
  events: z.array(webhookEventSchema).min(1),
});

export const webhookCreateSchema = strictRequest(
  webhookWriteSchema.extend({
    headers: z.record(z.string(), z.string()).nullable().default(null),
    enabled: z.boolean().default(true),
    // Every event the schema knows, not a hand-kept list: one here once
    // missed `card.moved`.
    events: z
      .array(webhookEventSchema)
      .min(1)
      .default([...webhookEventSchema.options]),
  }),
);

export const webhookUpdateSchema = strictRequest(webhookWriteSchema.partial());

// A2A endpoint (ADR-0032): one Agent made reachable over A2A from one
// Workspace, under its own unguessable URL. The public name and description
// are what outside callers see on the Agent Card; they default to the Agent's.

export const A2A_ENDPOINT_NAME_MAX_LENGTH = 100;
// why: a blank description copies the Agent's, so it must fit
export const A2A_ENDPOINT_DESCRIPTION_MAX_LENGTH = AGENT_DESCRIPTION_MAX_LENGTH;
export const A2A_TOKEN_NAME_MAX_LENGTH = 100;

export const a2aEndpointSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  agentId: z.string(),
  name: z.string().min(1, tooShort("Name")).max(A2A_ENDPOINT_NAME_MAX_LENGTH),
  description: z.string().min(1).max(A2A_ENDPOINT_DESCRIPTION_MAX_LENGTH),
  enabled: z.boolean(),
  // Off by default: an outside caller cannot turn search on for an Agent it
  // does not own.
  search: z.boolean(),
  // Both default off, because the caller may not be the Owner.
  includeMemories: z.boolean(),
  extractMemories: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type A2aEndpoint = z.infer<typeof a2aEndpointSchema>;

/** The JSON-RPC interface URL of an endpoint; its Agent Card sits beneath. */
export const a2aInterfaceUrl = (backendUrl: string, endpointId: string) =>
  `${backendUrl.replace(/\/+$/, "")}/a2a/${endpointId}`;

// Name and description are optional on create: omitted, the SERVICE copies
// them from the Agent, which is the only source that knows the Agent. The
// three switches are static defaults, so they live here.
export const a2aEndpointCreateSchema = strictRequest(
  a2aEndpointSchema
    .pick({
      agentId: true,
      enabled: true,
      name: true,
      description: true,
      search: true,
      includeMemories: true,
      extractMemories: true,
    })
    .partial()
    .required({ agentId: true })
    .extend({
      enabled: z.boolean().default(true),
      search: z.boolean().default(false),
      includeMemories: z.boolean().default(false),
      extractMemories: z.boolean().default(false),
    }),
);

export type A2aEndpointCreate = z.infer<typeof a2aEndpointCreateSchema>;

// The Agent is fixed once the endpoint exists: its URL and tokens were handed
// out for that Agent.
export const a2aEndpointUpdateSchema = strictRequest(
  a2aEndpointSchema
    .pick({
      name: true,
      description: true,
      enabled: true,
      search: true,
      includeMemories: true,
      extractMemories: true,
    })
    .partial(),
);

export type A2aEndpointUpdate = z.infer<typeof a2aEndpointUpdateSchema>;

/**
 * A token as listed: never its value, which is shown once when it is issued
 * or regenerated. Its lifecycle follows an Inbound Trigger's token.
 */
export const a2aTokenSchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  name: z.string().min(1, tooShort("Name")).max(A2A_TOKEN_NAME_MAX_LENGTH),
  tokenStatus: bearerTokenStatusSchema,
  tokenCreatedAt: z.date(),
  tokenExpiresAt: z.date(),
  lastUsedAt: z.date().nullable(),
  lastRejectedAt: z.date().nullable(),
  createdAt: z.date(),
});

export type A2aToken = z.infer<typeof a2aTokenSchema>;

/** A row of a Workspace's endpoint list: the endpoint, its Agent's name and its live token count. */
export const a2aEndpointListItemSchema = a2aEndpointSchema.extend({
  agentName: z.string(),
  /** Whether the endpoint's Agent is archived, so the endpoint answers nothing. */
  agentArchived: z.boolean(),
  /** Its tokens that have not expired; `0` means no client can call it. */
  liveTokenCount: z.number().int().nonnegative(),
});

export type A2aEndpointListItem = z.infer<typeof a2aEndpointListItemSchema>;

/**
 * A row of an Org Admin's oversight list: where the endpoint is, whose it is,
 * which Agent it reaches and how each of its tokens stands. Never a token's
 * value.
 */
export const orgA2aEndpointSchema = a2aEndpointSchema
  .pick({
    id: true,
    name: true,
    enabled: true,
    agentId: true,
    workspaceId: true,
    createdAt: true,
  })
  .extend({
    agentName: z.string(),
    agentArchived: z.boolean(),
    workspaceName: z.string(),
    ownerId: z.string(),
    ownerName: z.string(),
    tokens: z.array(a2aTokenSchema),
  });

export type OrgA2aEndpoint = z.infer<typeof orgA2aEndpointSchema>;

export const a2aTokenCreateSchema = strictRequest(
  a2aTokenSchema.pick({ name: true }).extend({
    expiryDays: z
      .literal(BEARER_TOKEN_EXPIRY_DAYS)
      .default(DEFAULT_BEARER_TOKEN_EXPIRY_DAYS),
  }),
);

// --- Webhook event payloads --------------------------------------------------

/**
 * What each **Webhook event** carries as its `data`.
 *
 * The name and the payload are one value ({@link WebhookEventPayload}), so a
 * producer cannot pair `card.deleted` with a Notification's shape and the
 * dispatcher does not have to guess where the entity id is (#811, #840).
 *
 * Declared here rather than beside {@link webhookEventSchema} only because the
 * Card and Notification pieces these build on are defined further down the
 * file. The enum points here.
 *
 * The record-carrying events spread the stored row whole, so their schemas are
 * loose: a row that gains a column keeps parsing, and what an external
 * subscriber receives on the wire is unchanged. These describe the value handed
 * to `dispatchEvent`, not the delivered body — a delivery is that value
 * JSON-encoded, so a `z.date()` here reaches a subscriber as an ISO string. What is pinned is the part the
 * dispatcher, the Trigger filters and the docs all read — the entity id, the
 * Board and Column, and `card.updated`'s `changedFields`.
 *
 * The Card record is spelled out rather than derived from
 * {@link kanbanCardSchema}, which describes the Card an API response carries:
 * the row a dispatch spreads holds `dueDate` and the timestamps as `Date`s, and
 * none of the read-side fields the board view joins on (`createdByName`,
 * `resolvedAssignees`, `commentCount`).
 */
const webhookCardRecordShape = {
  id: z.string(),
  boardId: z.string(),
  columnId: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  labelIds: z.array(z.string()),
  assignees: z.array(kanbanCardAssigneeSchema),
  dueDate: z.date().nullable(),
  priority: kanbanCardPrioritySchema,
  position: z.number(),
  createdByUserId: z.string().nullable(),
  createdByAgentId: z.string().nullable(),
  lastEditedByUserId: z.string().nullable(),
  lastEditedByAgentId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
};

const webhookNotificationRecordShape = {
  id: z.string(),
  workspaceId: z.string(),
  agentId: z.string(),
  title: z.string().nullable(),
  body: z.string(),
  source: notificationSourceSchema,
  createdAt: z.date(),
  updatedAt: z.date(),
};

/**
 * A Trigger run that reached a terminal status. Field names match the Inbound
 * poll response; `status` is the stored word, pinned per event. No final text,
 * no stats, no event data — the run's output stays inside Platypus. A
 * `suppressed` run never ran, so its list is empty and its count is 0.
 */
const webhookTriggerRunShape = <S extends TriggerRunStatus>(status: S) =>
  z.object({
    runId: z.string(),
    status: z.literal(status),
    startedAt: z.date(),
    completedAt: z.date().nullable(),
    errorMessage: z.string().nullable(),
    triggerId: z.string(),
    triggerName: z.string(),
    triggerType: triggerTypeSchema,
    agentId: z.string(),
    eventType: z.string().nullable(),
    entityId: z.string().nullable(),
    unloadedToolSets: z.array(unloadedToolSetSchema),
    failedToolCalls: z.number().int().nonnegative(),
    /**
     * Present only when the run switched to its Fallback model (ADR-0043),
     * naming both pairs. An added optional field, so a consumer written before
     * it existed is unaffected.
     */
    fallback: modelSwitchSchema.optional(),
  });

/**
 * Every event's payload, keyed by event name. The `satisfies` is the whole
 * enforcement: an event added to {@link webhookEventSchema} without a payload
 * here fails to compile, and a payload for an event that does not exist fails
 * the same way.
 */
export const webhookEventDataSchemas = {
  "notification.created": z.looseObject(webhookNotificationRecordShape),
  "notification.updated": z.looseObject(webhookNotificationRecordShape),
  /**
   * Two legitimate shapes: marking one Notification read names it, while
   * "mark all as read" names the set it covered in a single event rather than
   * one event per Notification.
   */
  "notification.read": z.union([
    z.object({ notificationId: z.string(), userId: z.string() }),
    z.object({
      notificationIds: z.array(z.string()),
      userId: z.string(),
      bulk: z.literal(true),
    }),
  ]),
  /** The id and nothing else — a dismissal has nobody to attribute it to. */
  "notification.dismissed": z.object({ notificationId: z.string() }),
  "card.created": z.looseObject(webhookCardRecordShape),
  "card.updated": z.looseObject({
    ...webhookCardRecordShape,
    changedFields: z.array(z.string()),
  }),
  "card.moved": z.looseObject({
    ...webhookCardRecordShape,
    previousColumnId: z.string(),
  }),
  "card.deleted": z.object({
    cardId: z.string(),
    boardId: z.string(),
    columnId: z.string(),
  }),
  "trigger_run.succeeded": webhookTriggerRunShape("success"),
  "trigger_run.failed": webhookTriggerRunShape("failed"),
  "trigger_run.cancelled": webhookTriggerRunShape("cancelled"),
  "trigger_run.suppressed": webhookTriggerRunShape("suppressed"),
} satisfies Record<WebhookEvent, z.ZodType>;

/** The `data` the named event carries. */
export type WebhookEventData<E extends WebhookEvent = WebhookEvent> = z.infer<
  (typeof webhookEventDataSchemas)[E]
>;

/** An event and its payload — the value a Webhook delivery carries. */
export type WebhookEventPayload = {
  [E in WebhookEvent]: { event: E; data: WebhookEventData<E> };
}[WebhookEvent];

/**
 * An event an Event Trigger can fire on, and its payload — the value
 * `dispatchEvent` takes. The accessors below are total over this type alone:
 * a `trigger_run.*` event never reaches the debounce or the breaker.
 */
export type EventTriggerEventPayload = Extract<
  WebhookEventPayload,
  { event: EventTriggerEvent }
>;

/** A Trigger run's terminal event and its payload. */
export type TriggerRunWebhookEventPayload = Extract<
  WebhookEventPayload,
  { event: TriggerRunWebhookEvent }
>;

/**
 * What an event names: one entity, or a set of them. The debounce bucket and
 * the run-rate breaker both key off this, so an event naming a set says so in
 * its type rather than by failing a chain of probes for keys it never had
 * (#811).
 */
export type WebhookEventEntity =
  { kind: "entity"; id: string } | { kind: "set" };

/** The entity an event names. The one place that knows where the id lives. */
export const webhookEventEntity = (
  payload: EventTriggerEventPayload,
): WebhookEventEntity => {
  switch (payload.event) {
    case "notification.created":
    case "notification.updated":
    case "card.created":
    case "card.updated":
    case "card.moved":
      return { kind: "entity", id: payload.data.id };
    case "notification.dismissed":
      return { kind: "entity", id: payload.data.notificationId };
    case "notification.read":
      // `bulk` is the flag the two shapes are told apart by — the same one the
      // Webhooks page tells an integrator to branch on.
      return "bulk" in payload.data
        ? { kind: "set" }
        : { kind: "entity", id: payload.data.notificationId };
    case "card.deleted":
      return { kind: "entity", id: payload.data.cardId };
  }
};

/**
 * The value-diff an event reports, where it reports one. Only `card.updated`
 * declares `changedFields`; every other event answers `undefined` rather than
 * each reader deciding for itself what carries a diff.
 */
export const webhookEventChangedFields = (
  payload: EventTriggerEventPayload,
): string[] | undefined =>
  payload.event === "card.updated" ? payload.data.changedFields : undefined;

/** The Board and Column an event names, where it names them. */
export const webhookEventScope = (
  payload: EventTriggerEventPayload,
): { boardId?: string; columnId?: string } => {
  switch (payload.event) {
    case "card.created":
    case "card.updated":
    case "card.moved":
    case "card.deleted":
      return { boardId: payload.data.boardId, columnId: payload.data.columnId };
    default:
      return {};
  }
};
// Artifact

/**
 * The content kinds an Artifact can hold. Fixed when the Artifact is created;
 * `markdown`, `code` and `mermaid` render in the app's own DOM, while `html`
 * and `svg` render only inside the sandboxed Artifact frame.
 */
export const artifactTypeSchema = z.enum([
  "markdown",
  "code",
  "mermaid",
  "html",
  "svg",
]);

export type ArtifactType = z.infer<typeof artifactTypeSchema>;

/** Who wrote one Artifact version: an Agent's tool call, or the User. */
export const artifactAuthorSchema = z.enum(["agent", "user"]);

export type ArtifactAuthor = z.infer<typeof artifactAuthorSchema>;

/**
 * A plain DNS hostname: dot-separated labels of letters, digits and hyphens,
 * each starting and ending alphanumeric. The URL parser accepts far more than
 * this — `*`, `;`, quotes, underscores, an empty label — and any of those in a
 * CSP source list would silently widen or break the policy.
 */
const DNS_HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

/**
 * The canonical `https` origin `value` names, or `undefined` when it is not a
 * bare origin. A bare origin has a plain DNS host and no path, query,
 * credentials or hash; host case and an explicit default port normalise away,
 * so `https://CDNJS.Cloudflare.com:443` becomes `https://cdnjs.cloudflare.com`.
 */
export const bareHttpsOrigin = (value: string): string | undefined => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    if (url.username || url.password || url.search || url.hash)
      return undefined;
    if (url.pathname !== "/") return undefined;
    if (!DNS_HOSTNAME.test(url.hostname)) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
};

/**
 * One approved library origin: a bare `https` origin, canonicalised on the way
 * through so the Operator's setting and the frame's policy name the same string.
 */
export const artifactScriptOriginSchema = z.string().transform((value, ctx) => {
  const origin = bareHttpsOrigin(value);
  if (origin === undefined) {
    ctx.addIssue({
      code: "custom",
      message: `"${value}" is not a bare https origin (for example https://cdnjs.cloudflare.com)`,
    });
    return z.NEVER;
  }
  return origin;
});

export const ARTIFACT_TITLE_MIN_LENGTH = 1;
export const ARTIFACT_TITLE_MAX_LENGTH = 200;

/** An Artifact's title within its bounds, wherever one is written. */
export const artifactTitleSchema = z
  .string()
  .min(ARTIFACT_TITLE_MIN_LENGTH)
  .max(ARTIFACT_TITLE_MAX_LENGTH);

/** The most a single Artifact version may hold, measured in UTF-8 bytes. */
export const ARTIFACT_CONTENT_MAX_BYTES = 512 * 1024;

/** The exact UTF-8 byte length of Artifact content, which is what the cap bounds. */
export const artifactContentByteLength = (content: string): number =>
  new TextEncoder().encode(content).length;

/** What a writer is told when a version is over the cap. */
export const ARTIFACT_CONTENT_TOO_LARGE_MESSAGE = `Artifact content must be at most ${ARTIFACT_CONTENT_MAX_BYTES / 1024} KB`;

/**
 * Artifact content within its per-version cap. Bytes rather than characters:
 * the cap protects storage and the wire, and a multi-byte character is worth
 * more of both. Nothing truncates — a version over the cap is refused whole.
 */
export const artifactContentSchema = z
  .string()
  .refine(
    (content) =>
      artifactContentByteLength(content) <= ARTIFACT_CONTENT_MAX_BYTES,
    { error: ARTIFACT_CONTENT_TOO_LARGE_MESSAGE },
  );

export const artifactSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  /** The Session that made the Artifact; null for an upload, or once that Session is deleted. */
  sourceAgentSessionId: z.string().nullable().optional(),
  /** The Agent whose Tool call created the Artifact; null once that Agent is gone. */
  createdByAgentId: z.string().nullable().optional(),
  /** The creating Agent's name, joined by id; null when there is no Agent. */
  createdByAgentName: z.string().nullable().optional(),
  title: artifactTitleSchema,
  type: artifactTypeSchema,
  /** Set for `code` Artifacts only; null for every other type. */
  language: z.string().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Artifact = z.infer<typeof artifactSchema>;

export const artifactVersionSchema = z.object({
  id: z.string(),
  artifactId: z.string(),
  version: z.number().int().positive(),
  content: z.string(),
  author: artifactAuthorSchema,
  createdAt: z.date(),
});

/** One Artifact with the single version the reader asked for (or the latest). */
export const artifactReadSchema = z.object({
  artifact: artifactSchema,
  version: artifactVersionSchema,
  /**
   * The library origins this deployment's Operator approved for the Artifact
   * frame. Sent with every read so the viewer can build the frame's policy
   * without a setting of its own.
   */
  scriptOrigins: z.array(artifactScriptOriginSchema),
  /**
   * The public base this deployment serves stored files from, when a bucket or
   * CDN is configured, so a markdown Artifact may load images from there; null
   * when files come from `/files`. Sent with every read, so the viewer needs no
   * setting of its own.
   */
  storageBaseUrl: z.string().nullable(),
});

export type ArtifactRead = z.infer<typeof artifactReadSchema>;

/** A list row carries its latest version number, but not that version's content. */
export const artifactListItemSchema = artifactSchema.extend({
  latestVersion: z.number().int().positive(),
});
export type ArtifactListItem = z.infer<typeof artifactListItemSchema>;

/** A server-side page of Artifacts, plus the count the page was cut from. */
export const artifactListSchema = z.object({
  results: z.array(artifactListItemSchema),
  totalCount: z.number().int().nonnegative(),
});

export type ArtifactList = z.infer<typeof artifactListSchema>;

/**
 * Which page of a list to read: up to a hundred rows, `defaultLimit` when the
 * query names no size, starting `offset` rows in. Every paged list route builds
 * its query on this, so the bounds are written once, and a parameter the list
 * does not add is refused.
 */
export const paginationQuerySchema = (defaultLimit: number) =>
  z.strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(defaultLimit),
    offset: z.coerce.number().int().min(0).default(0),
  });

/**
 * Which Sessions a list shows: one Agent's, one kind, one parent Session's, or
 * only the running ones. `automated` holds Trigger runs, delegated tasks and
 * A2A Sessions together; omitting `kind` holds the Owner's own and A2A ones.
 */
export const agentSessionListQuerySchema = paginationQuerySchema(100).extend({
  agentId: z.string().min(1).optional(),
  kind: z
    .enum(["interactive", "a2a", "delegated", "trigger_run", "automated"])
    .optional(),
  /** Only the delegated Sessions of this parent Session, whatever `kind` says. */
  parentAgentSessionId: z.string().min(1).optional(),
  status: z.literal("running").optional(),
});

/**
 * Which page of a Workspace's Artifacts to list, optionally narrowed to the
 * titles containing some text, to one type, or to one source Session.
 */
export const artifactListQuerySchema = paginationQuerySchema(50).extend({
  search: z.string().optional(),
  type: artifactTypeSchema.optional(),
  /** Narrow the list to Artifacts first produced by one Session. */
  sourceAgentSessionId: z.string().optional(),
});

/** The body that renames an Artifact; the title obeys the same bound as create. */
export const artifactUpdateSchema = z.strictObject({
  title: artifactTitleSchema,
});

/**
 * A version to read; omitted means the latest. Named in the query string so a
 * Session card can open the version its turn produced.
 */
export const artifactVersionQuerySchema = z.strictObject({
  version: z.coerce.number().int().positive().optional(),
});

/** The body an Agent's `createArtifact` call writes into version 1. */
export const artifactCreateSchema = z.strictObject({
  title: artifactTitleSchema,
  type: artifactTypeSchema,
  language: z.string().optional(),
  content: artifactContentSchema,
});

/**
 * One targeted replacement in an Agent's `updateArtifact` call. `old` must
 * occur exactly once in the content it is applied to; an empty needle would
 * match at every position, so it is refused before the edit runs.
 */
export const artifactEditSchema = z.strictObject({
  old: z.string().min(1),
  new: z.string(),
});

export type ArtifactEdit = z.infer<typeof artifactEditSchema>;

/**
 * A version as a list shows it: its identity and who wrote it, never its
 * content. The version picker needs one of these per version, and a page of
 * whole versions would carry the Artifact many times over.
 */
export const artifactVersionSummarySchema = artifactVersionSchema.omit({
  content: true,
});

/** Every version of one Artifact, newest first. */
export const artifactVersionListSchema = z.object({
  results: z.array(artifactVersionSummarySchema),
});

export type ArtifactVersionList = z.infer<typeof artifactVersionListSchema>;

export * from "./agent-session-ui-message.ts";
export * from "./agent-session-summary.ts";
