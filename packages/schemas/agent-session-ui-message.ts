import type { UIMessage } from "ai";
import type {
  ArtifactType,
  CachedInputTokens,
  SandboxUpload,
  TaskResultData,
} from "./index.ts";

/**
 * The AgentSession UI message contract: the shape of a message as the frontend renders
 * it and the backend streams and stores it.
 *
 * Written by hand rather than inferred from the backend's tool definitions,
 * because the frontend must not compile backend source to learn it. The
 * backend's types module asserts, at compile time, that each of its tools
 * matches its `CustomUITools` entry exactly — so a change on either side fails
 * `pnpm typecheck` until the other is updated.
 */

/**
 * One **File part** the model was given only a prefix of, because its text ran
 * past the target model's per-file text cap. Listed on the assistant message
 * the turn produced, in the order the parts were sent.
 */
export type CappedFilePart = {
  /** The name the model's own notice labelled the file with. */
  label: string;
  /** How many characters of text the model was given. */
  includedChars: number;
  /** How many characters the file's text ran to before the cut. */
  totalChars: number;
};

/**
 * Metadata the run pipeline attaches to a streamed assistant message.
 *
 * Every field is optional and each is emitted on its own stream chunk: the
 * client merges metadata chunks into the message rather than replacing it, so
 * a run that resolves no agent but ends truncated still carries the truncation
 * flag, and a truncated agent run keeps its attribution.
 *
 * A key that does not apply is absent rather than `false`, so a message's
 * metadata says only what is true of it. `contextOccupancy` is the one
 * departure: it is written as a concrete `null` where an earlier reading has to
 * be erased, because the merge that makes the above work skips `undefined`.
 */
export type AgentSessionMessageMetadata = {
  /** Agent the run resolved; the UI renders its name and avatar. */
  agentId?: string;
  /**
   * Set on an assistant message written by an **Automatic Turn**, started by a
   * finished Task's result rather than by the User. Absent on every other
   * reply.
   */
  automatic?: true;
  /**
   * The turn's terminal finish hit the model's output token ceiling, so the
   * answer stops mid-thought. The UI marks the message as cut short.
   */
  truncatedByTokenLimit?: true;
  /**
   * The turn's model loop was stopped because it reached its **Step ceiling**,
   * with the model still asking to continue — so the reply is whatever it had
   * produced by then, often a tool card and no answer at all. The UI marks
   * the message as cut short.
   *
   * The sibling of `truncatedByTokenLimit`, and never both: one bounds the loop
   * and the other bounds a single reply, and the terminal finish reason names
   * only one of them.
   */
  stoppedAtStepLimit?: true;
  /**
   * The **File parts** whose text this turn's target model was given only a
   * prefix of, cut to the model's per-file text cap. Absent rather than empty
   * when no file was cut, matching the rest of this type's optional fields.
   *
   * Describes the turn, not the Session: the cut is recomputed on every turn at
   * that turn's model cap, so a later reply on a model whose cap fits the file
   * carries none, and a regenerated reply carries its own. The UI renders a
   * notice under the reply naming each file and the counts above.
   *
   * Known before the model is called, so it is emitted on `start`.
   */
  cappedFileParts?: CappedFilePart[];
  /**
   * Search was requested for this turn and Turn resolution served no search
   * tools, so the reply was written without it — the **Unavailable capability**
   * of `GLOSSARY.md`. The model was not told; the UI renders a notice under the
   * reply.
   *
   * Outcome-based, not cause-based: it covers an unregistered backend id, and a
   * backend whose `createExecutors` threw, outran its timeout, or returned no
   * `web_search` executor. An empty native tool set is covered by the same
   * check but cannot currently arise — every provider type that passes
   * `providerHasNativeSearch` returns a tool — so a `true` here always names a
   * Web-search backend today.
   *
   * A `searchSource` that *resolves* to no search never sets this: nothing was
   * promised, so nothing was missing. `"native"` on a Provider with no native tool
   * is that case, not the defensive one above — it resolves to the none-kind
   * long before any tool set is built.
   *
   * Known before the model is called, so it is emitted on `start`, not derived
   * from a `finish` part.
   */
  searchUnavailable?: true;
  /**
   * How long each of the turn's locally-executed tools took, in whole
   * milliseconds, keyed by `toolCallId`.
   *
   * A delivery channel, not the record: the same figures are stamped onto the
   * tool parts themselves (`toolMetadata.durationMs`), which is what a reload
   * reads and what every message persisted so far carries. They live here as
   * well because the UI message stream's tool reducer discards metadata an
   * output chunk carries, leaving message metadata as the only seam that
   * reaches the browser mid-turn (issue #353).
   *
   * Absent for a turn that ran no local tools. A single call is absent where the
   * Provider executed it in its own service, which Platypus never measures.
   */
  toolDurations?: Record<string, number>;
  /**
   * The delegated Sessions this message's delegations started, keyed by the
   * Tool call id of the delegation call. Present on an assistant message that
   * delegated work, whether the delegation finished or failed, so the parent
   * can find the Session later even when the delegation produced no output.
   *
   * Per message on purpose: a Provider can reuse a Tool call id in a later
   * message.
   */
  delegatedSessions?: Record<string, string>;
  /**
   * How full the model's Context window was when this message was produced
   * (ADR-0018): the input-token count the Provider reported for the **last**
   * model call of the turn — inclusive of cached reads and writes, so the true
   * size of what was sent — plus that same call's output tokens, which makes
   * the next turn's starting size derivable exactly.
   *
   * A last value, never a sum: the conversation is re-sent in full on every
   * turn, so occupancy replaces rather than accumulates. Absent where the
   * Provider reported no usage — occupancy is then unknown and nothing is
   * estimated. `null` where a Provider reported a count for an earlier call of
   * the turn but not for the last one, which makes the earlier figure stale
   * rather than current.
   *
   * Absent and `null` say the same thing to a reader — occupancy is unknown,
   * show nothing — and differ only in why. Normalise with `?? null` at the read
   * site rather than branching on both.
   */
  /**
   * The id of the **Transcript summary** whose summarised view this message's
   * occupancy reading was taken with (ADR-0041, issue #1716). Present on an
   * assistant message when the turn that produced it ran with a summary in
   * place of its older Transcript.
   *
   * Read back at the start of the next turn to detect a **stale reading**: a
   * Delete inside the summary's range makes it unusable, so the stored reading
   * no longer describes the view that turn will send — the turn is then due
   * for the backstop even though its raw figure is beneath it.
   *
   * Absent on a turn that ran with no summary, on the seeded `loadSkill`
   * message, and on messages with no reading at all.
   */
  summaryId?: string;
  /**
   * The Provider rejected one of this turn's model calls as too long for the
   * model's context, and nothing recovered it (issue #1717). The next turn
   * takes a Transcript summary before it calls the model, whatever its reading
   * says; `summaryId`, when present, names the summary this turn overflowed
   * with, so a newer one is known to be a fresh attempt.
   */
  contextOverflow?: true;
  contextOccupancy?: {
    /** The occupancy figure itself. */
    inputTokens: number;
    /**
     * `null` rather than absent when the Provider reported an input count and
     * no output one, because metadata chunks are deep-merged: an omitted key
     * would leave an earlier step's output figure looking current.
     */
    outputTokens: number | null;
  } | null;
  /**
   * The turn's billed Token usage (`GLOSSARY.md`): the vendor's reported input
   * and output counts folded across every model call the turn made. A sum,
   * legitimately, because each call is billed separately — distinct from
   * `contextOccupancy`, which is a last value and means something else
   * entirely (issue #354).
   *
   * Absent where the Provider reported no usage on any step of the turn;
   * nothing is estimated. Never needs erasing: unlike occupancy, it only ever
   * grows as the turn's steps report in, so a later step cannot make it stale.
   */
  tokenUsage?: {
    inputTokens: number;
    outputTokens: number;
  } & CachedInputTokens;
  /**
   * How long Turn resolution took, in whole milliseconds, before the model
   * request was sent. Surfaced to Users as **Preparation** (`GLOSSARY.md`).
   *
   * Known before the stream exists — Turn resolution has already finished by
   * the time this message starts — so it rides `start` the same way `agentId`
   * does, and survives a turn cancelled before any model content arrives.
   */
  prepDurationMs?: number;
  /**
   * How long the Drive ran, in whole milliseconds, from the model request
   * being sent to the moment this reading was taken. Surfaced to Users as
   * **Model** (`GLOSSARY.md`); tool execution happens inside this phase and is
   * reported separately, nested, from `toolDurations`.
   *
   * Emitted per step, last one standing, for the same reason `contextOccupancy`
   * is: the terminal `finish` part never arrives on an aborted run, and a
   * cancelled turn is exactly when someone wants to know how long it ran.
   */
  modelDurationMs?: number;
  /**
   * The names of this turn's clearable Tools among the ones it actually
   * called — the core allowlist and any MCP tool whose server declared
   * `readOnlyHint` (ADR-0021, issue #626) — not the turn's whole resolved Tool
   * set, which would put a large MCP server's whole catalogue on every
   * message.
   *
   * The UI's client-side clearing mirror unions this across every
   * assistant message rather than importing a name list of its own: an MCP
   * tool's clearability is only knowable by connecting, which only the server
   * that resolved it has done. Absent for a turn that called no clearable
   * tool — never an empty array, matching the rest of this type's optional
   * fields.
   */
  readOnlyToolNames?: string[];
};

/** What `loadSkill` returns, and what a slash command seeds. */
export type SkillLoadResult =
  | { name: string; body: string }
  | {
      name: string;
      body: string;
      files: { path: string; isText: boolean }[];
      /** Where the Sandbox copy is, when the Skill was copied into one. */
      directory?: string;
      note: string;
    };

/**
 * Activity log entry for a sub-agent's execution.
 */
export type SubAgentActivityEntry = {
  type: "tool-call" | "thinking" | "generating" | "failed";
  toolName?: string;
  status: "running" | "completed" | "error";
  error?: string;
  /**
   * The note a `generating` entry wrote, once its text is finished. Absent while
   * it streams and on entries saved before notes were kept.
   */
  text?: string;
};

/**
 * Activity log yielded by a sub-agent tool during execution.
 */
export type SubAgentActivity = {
  entries: SubAgentActivityEntry[];
  /**
   * Set when the delegation started in the background and its result will arrive
   * later as a message from Platypus, so the reply carries on without waiting.
   */
  started?: true;
  /** The final answer: the last step that wrote text, else the last tool result. */
  text?: string;
  /**
   * Set when the sub-agent's terminal finish hit its model's output ceiling, so
   * `text` is a fragment. Named as the run path names the same fact on a Session
   * message, because it is the same fact one level down.
   */
  truncatedByTokenLimit?: true;
  /**
   * Set when the sub-agent's model loop was stopped at its step ceiling with the
   * model still asking to continue, so `text` is whatever it had produced by
   * then — often a tool result and no answer. The sibling of the flag above, and
   * named the same way the run path names it on a Session message.
   */
  stoppedAtStepLimit?: true;
  /**
   * Set when the User stopped this delegated task before it finished, so it is
   * not a failed Tool call and `text` is whatever it had written so far.
   */
  stoppedByUser?: true;
  /** Set when the task failed, so `text` says why and holds what it had written. */
  failed?: true;
  /** The delegated Session, for the Agent only: the User gets a link, never the id. */
  agentSessionId?: string;
  /** Which Turn of that Session this is, so its row keeps its own state. */
  turnId?: string;
  /**
   * Which message of that Session this is, when it was sent while the Sub-Agent
   * worked: its Turn is not known until something reads it.
   */
  requestId?: string;
  /** Set when the result of another delegation in this reply covers this one. */
  covered?: true;
  /** Set when the User stopped the task before it read this request. */
  notDone?: true;
};

export const isStoppedByUser = (
  value: unknown,
): value is { stoppedByUser: true } =>
  typeof value === "object" &&
  value !== null &&
  "stoppedByUser" in value &&
  (value as { stoppedByUser?: unknown }).stoppedByUser === true;

/** Each delegation on these messages, as its Tool call and the Session it asked. */
export const delegatedCallsOf = (
  messages: readonly Pick<PlatypusUIMessage, "metadata">[],
): [toolCallId: string, agentSessionId: string][] =>
  messages.flatMap(({ metadata }) =>
    Object.entries(metadata?.delegatedSessions ?? {}),
  );

/**
 * Whether every request a waiting result answers is on the Active path. A result
 * saved before requests were kept only names its Session.
 */
export const taskResultIsOnPath = (
  entry: {
    taskAgentSessionId: string | null;
    taskRequests: readonly { toolCallId: string }[] | null;
  },
  delegatedCalls: readonly (readonly [string, string])[],
): boolean => {
  const asked = delegatedCalls
    .filter(([, sessionId]) => sessionId === entry.taskAgentSessionId)
    .map(([toolCallId]) => toolCallId);
  return (
    asked.length > 0 &&
    (entry.taskRequests ?? []).every(({ toolCallId }) =>
      asked.includes(toolCallId),
    )
  );
};

/**
 * Tools whose input/output shapes are consumed by bespoke UI.
 *
 * Deliberately not the whole tool surface, and it cannot be one: the native
 * tool sets are plugins loaded at runtime (ADR-0013), third-party plugins
 * contribute tools under namespaced contribution ids, and MCP tools are
 * unknown until connect time. Add an entry only when a component needs that
 * tool's typed input or output — every other tool renders through the generic
 * `ToolUIPart` path.
 *
 * `delegate` earns its place because the Sub-Agent card reads the target's name
 * off the tool's input. Sessions that predate the single dispatcher still hold
 * parts named `tool-delegateTo<Name>`, which no static key can cover — the
 * renderer keeps matching those by prefix, in addition to this one.
 *
 * `fsDownload` earns its place because its card builds the download link from
 * the tool's output path.
 *
 * `readSkillFile` earns its place because its row reads the Skill name and
 * file path off the tool's input.
 */
export type CustomUITools = {
  loadSkill: {
    input: { name: string };
    output: SkillLoadResult | { error: string };
  };
  readSkillFile: {
    input: { name: string; path: string };
    output: { path: string; content: string } | { error: string };
  };
  delegate: {
    input: { subAgent: string; task: string; sessionId?: string };
    output: SubAgentActivity;
  };
  fsDownload: {
    input: { path: string };
    output: { path: string; size: number | undefined };
  };
  createArtifact: {
    input: {
      id?: string;
      title: string;
      type: ArtifactType;
      language?: string;
      content: string;
    };
    output: { id: string; title: string; version: number } | { error: string };
  };
  updateArtifact: {
    input: { id: string; edits: { old: string; new: string }[] };
    output: { id: string; title: string; version: number } | { error: string };
  };
};

/**
 * A server-emitted, per-turn status row in a Session's message stream — the
 * **run-timeline event** a Turn carries (ADR-0023), as opposed to a
 * one-off client flag. The pre-turn backstop's "Summarising earlier
 * messages…" status rides this (ADR-0041); the later `/compact` live trace is
 * the same event shown in more places, not a second mechanism.
 */
export type TranscriptSummaryStatusData = { text: string };

/** The data parts a message may carry: a User's Sandbox uploads, the turn's
 *  server-emitted status rows, and a delegated task's result. */
export type PlatypusDataTypes = {
  "sandbox-upload": SandboxUpload;
  "transcript-summary-status": TranscriptSummaryStatusData;
  "task-result": TaskResultData;
};

export type PlatypusUIMessage = UIMessage<
  AgentSessionMessageMetadata,
  PlatypusDataTypes,
  CustomUITools
>;
