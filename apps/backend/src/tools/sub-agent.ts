import { randomUUID } from "node:crypto";
import {
  getToolName,
  isToolUIPart,
  tool,
  type Tool,
  type ToolExecutionOptions,
} from "ai";
import { z } from "zod";
import { logger } from "../logger.ts";
import { capContextText } from "../services/context-text.ts";
import { registerToolResultReshaper } from "../services/tool-result.ts";
import {
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  isStoppedByUser,
  type SubAgentActivity,
  type SubAgentActivityEntry,
} from "@platypus/schemas";
import { errorMessage } from "../utils/error-message.ts";
import { runEventScopeOf } from "../runs/run-events.ts";
import { TimeoutError } from "../runs/run-registry.ts";
import { describeSdkError } from "../runs/stream-error.ts";
import type {
  DelegatedTurn,
  Delegation,
  ParentRunContext,
} from "../runs/types.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { DELEGATE_TOOL_NAME } from "./turn-tool-names.ts";
import {
  delegatedSessionLine,
  describeTaskEnd,
  joinedRequestNote,
  replyEnding,
  SUB_AGENT_ADDED_NOTE,
  SUB_AGENT_STARTED_NOTE,
  SUB_AGENT_STEP_LIMIT_NOTE,
  SUB_AGENT_STOPPED_NOTE,
  SUB_AGENT_TRUNCATION_NOTE,
} from "../services/task-result.ts";

export {
  SUB_AGENT_STARTED_NOTE,
  SUB_AGENT_STEP_LIMIT_NOTE,
  SUB_AGENT_STOPPED_NOTE,
  SUB_AGENT_TRUNCATION_NOTE,
};

const capWithNote = (
  value: string,
  note: string,
  maxChars: number,
  label: string,
): string => {
  if (maxChars <= 0) return "";
  if (value.length === 0) return capContextText(note, maxChars, label);
  const separator = "\n\n";
  const textBudget = maxChars - note.length - separator.length;
  if (textBudget <= 0) return capContextText(note, maxChars, label);
  const capped = capContextText(value, textBudget, label);
  return capped.length === 0 ? note : `${capped}${separator}${note}`;
};

const activityEntries = (
  message: PlatypusUIMessage,
): SubAgentActivityEntry[] => {
  const entries: SubAgentActivityEntry[] = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      const done = part.state === "done";
      const note = done ? part.text.trim() : "";
      entries.push({
        type: "generating",
        status: done ? "completed" : "running",
        ...(note ? { text: note } : {}),
      });
    } else if (part.type === "reasoning") {
      entries.push({
        type: "thinking",
        status: part.state === "done" ? "completed" : "running",
      });
    } else if (isToolUIPart(part)) {
      const toolName = getToolName(part);
      if (part.state === "output-error") {
        entries.push({
          type: "tool-call",
          toolName,
          status: "error",
          error: part.errorText,
        });
      } else {
        entries.push({
          type: "tool-call",
          toolName,
          status: part.state === "output-available" ? "completed" : "running",
        });
      }
    }
  }
  return entries;
};

export type SubAgentTarget = {
  id: string;
  name: string;
  description?: string;
};

type DelegatingRun = Pick<
  ParentRunContext,
  "setDelegateUsage" | "setDelegatedSession"
>;

const rethrowDescribed = (error: unknown): never => {
  throw new Error(describeSdkError(error), { cause: error });
};

const delegateTask = async function* (
  { id, name }: SubAgentTarget,
  { task, continues }: { task: string; continues?: string },
  delegation: Delegation,
  run: DelegatingRun,
  options: ToolExecutionOptions<unknown>,
): AsyncGenerator<SubAgentActivity> {
  const { toolCallId, abortSignal } = options;
  let live!: ReadableStreamDefaultController<SubAgentActivity>;
  const activity = new ReadableStream<SubAgentActivity>({
    start: (controller) => void (live = controller),
  });
  let lastEntry = "";
  // why: not the Session, which can do several tasks for one parent run
  const usageKey = randomUUID();

  const started = await delegation
    .start({
      agentId: id,
      text: task,
      toolCallId,
      continues,
      ...(delegation.waits
        ? {
            signal: abortSignal,
            events: runEventScopeOf(options),
            onProgress: ({ messages, stats }) => {
              run.setDelegateUsage(usageKey, stats);
              const reply = messages.at(-1);
              const entry =
                reply?.role === "assistant"
                  ? activityEntries(reply).at(-1)
                  : undefined;
              if (!entry || JSON.stringify(entry) === lastEntry) return;
              lastEntry = JSON.stringify(entry);
              live.enqueue({ entries: [entry] });
            },
          }
        : {}),
    })
    .catch(rethrowDescribed);
  const { agentSessionId } = started;
  run.setDelegatedSession(toolCallId, agentSessionId);
  if (!delegation.waits && "requestId" in started) {
    const { requestId } = started;
    yield { entries: [], started: true, agentSessionId, requestId };
    return;
  }
  let turn: DelegatedTurn;
  if ("requestId" in started) {
    yield { entries: [], requestId: started.requestId };
    const settled = await started.settled().catch(rethrowDescribed);
    if (!("turnId" in settled)) {
      yield { entries: [], agentSessionId, ...settled };
      return;
    }
    turn = settled;
  } else turn = started;
  if (!delegation.waits) {
    yield {
      entries: [],
      started: true,
      agentSessionId: turn.agentSessionId,
      turnId: turn.turnId,
    };
    return;
  }

  const ended = turn.ended.then((ending) => {
    live.close();
    return ending;
  });
  try {
    yield { entries: [] };
    for await (const entry of activity.values({ preventCancel: true })) {
      yield entry;
    }

    const { status, error, stats, messages, stoppedByShutdown } = await ended;
    const cancelled =
      status === "cancelled" &&
      (abortSignal?.aborted === true || stoppedByShutdown === true);
    const stopReason = cancelled
      ? "the run was cancelled"
      : error instanceof TimeoutError
        ? error.message
        : undefined;
    const { truncatedByTokenLimit, stoppedAtStepLimit } = stats;
    const { outcome, text } = describeTaskEnd({
      status: cancelled ? "failed" : status,
      reply: replyEnding(messages),
      failure: stopReason
        ? `Stopped before finishing: ${stopReason}`
        : error && describeSdkError(error),
      truncatedByTokenLimit,
      stoppedAtStepLimit,
      agentName: name,
    });
    const result = {
      entries: [],
      agentSessionId: turn.agentSessionId,
      ...(text || outcome !== "stopped" ? { text } : {}),
    };
    // why: a failure is returned, not thrown, because a Tool error can't give the model the Session id without showing it to the User
    yield outcome === "succeeded"
      ? {
          ...result,
          ...(truncatedByTokenLimit ? { truncatedByTokenLimit } : {}),
          ...(stoppedAtStepLimit ? { stoppedAtStepLimit } : {}),
        }
      : outcome === "failed"
        ? { ...result, failed: true }
        : { ...result, stoppedByUser: true };
  } finally {
    // why: a parent that abandons its Tool call must not leave the task running; once ended, this does nothing
    turn.cancel();
    await ended;
  }
};

const targetKey = (name: string): string => name.trim().toLowerCase();

const listTargets = (names: string[]): string =>
  names.map((n) => `"${n}"`).join(", ");

const errorWithMessage = (error: unknown, message: string): Error => {
  if (!(error instanceof Error)) return new Error(message, { cause: error });
  const clone = Object.create(Object.getPrototypeOf(error) as object) as Error;
  Object.assign(clone, error);
  Object.defineProperty(clone, "message", {
    value: message,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(clone, "cause", {
    value: error,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (error.stack !== undefined) {
    Object.defineProperty(clone, "stack", {
      value: error.stack,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  return clone;
};

registerToolResultReshaper(DELEGATE_TOOL_NAME, ({ value, capDefault }) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("entries" in value)
  ) {
    return capDefault(value);
  }
  const session =
    "agentSessionId" in value && typeof value.agentSessionId === "string"
      ? { agentSessionId: value.agentSessionId }
      : {};
  if ("started" in value && value.started === true) {
    const added = "requestId" in value ? { addedToRunningTask: true } : {};
    return capDefault(
      { entries: [], started: true, ...session, ...added },
      { preserve: session },
    );
  }
  const joined = joinedRequestNote(value as Partial<SubAgentActivity>);
  if (joined) return capDefault({ text: joined, ...session });
  const stoppedByUser = isStoppedByUser(value);
  const limits = {
    ...session,
    ...("failed" in value && value.failed === true ? { failed: true } : {}),
    ...("truncatedByTokenLimit" in value && value.truncatedByTokenLimit === true
      ? { truncatedByTokenLimit: true }
      : {}),
    ...("stoppedAtStepLimit" in value && value.stoppedAtStepLimit === true
      ? { stoppedAtStepLimit: true }
      : {}),
    ...(stoppedByUser
      ? { stoppedByUser: true, note: SUB_AGENT_STOPPED_NOTE }
      : {}),
  };
  const rawText =
    "text" in value && typeof value.text === "string" ? value.text : undefined;
  const payload = stoppedByUser
    ? { ...(rawText !== undefined ? { text: rawText } : {}), ...limits }
    : { text: rawText ?? "Task completed.", ...limits };
  return capDefault(payload, {
    preserve: limits,
    notice: "[truncated: Sub-Agent result]",
  });
});

export const createDelegateTool = (
  targets: SubAgentTarget[],
  delegation: Delegation,
  run: DelegatingRun,
  refusals: Map<string, { name: string; reason: string }> = new Map(),
  textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
) => {
  const byKey = new Map(targets.map((t) => [targetKey(t.name), t]));
  const names = targets.map((t) => t.name);

  return tool({
    description:
      "Delegate a self-contained task to one of your sub-agents. The sub-agents you can delegate to, and what each one is for, are listed in the Sub-Agents section of your instructions.",
    inputSchema: z.object({
      subAgent: z
        .string()
        .describe(
          "The name of the sub-agent to delegate to, exactly as it is listed in the Sub-Agents section of your instructions.",
        ),
      task: z
        .string()
        .describe(
          "What to do. For a new Session, a fully self-contained task description: include ALL necessary context, constraints, and requirements directly, so it is understandable without any prior conversation context. With `sessionId`, only what is new: the sub-agent still has its earlier work there.",
        ),
      sessionId: z
        .string()
        .optional()
        .describe(
          "Leave out to start a new Session. To follow up on or correct work you gave this sub-agent in this conversation, finished or still running, the Session id you were given with it.",
        ),
    }),
    execute: async function* (
      { subAgent, task, sessionId },
      options,
    ): AsyncGenerator<SubAgentActivity> {
      const key = targetKey(subAgent);
      const target = byKey.get(key);
      // why: some models fill an optional field with an empty string
      const continues =
        sessionId === undefined || sessionId.trim() === ""
          ? undefined
          : sessionId.trim();

      if (!target) {
        const refused = refusals.get(key);
        if (continues && !refused) {
          throw new Error(
            `You can't continue that Session with "${subAgent}": no sub-agent you can delegate to has that name. If it had it before, it is archived, detached or no longer assigned to you. Do not retry it. The sub-agents you can delegate to are: ${listTargets(names)}.`,
          );
        }
        throw new Error(
          refused
            ? `Sub-agent "${refused.name}" is unavailable this turn: ${refused.reason}. Do not retry it.` +
                (names.length
                  ? ` The sub-agents you can delegate to are: ${listTargets(names)}.`
                  : "")
            : `Unknown sub-agent "${subAgent}". The sub-agents you can delegate to are: ${listTargets(names)}.`,
        );
      }

      try {
        yield* delegateTask(
          target,
          { task, continues },
          delegation,
          run,
          options,
        );
      } catch (error) {
        const message = errorMessage(error);
        const capped = capContextText(
          message,
          textBudgetChars,
          "Sub-Agent error",
        );
        if (capped === message) throw error;
        throw errorWithMessage(error, capped);
      }
    },
    toModelOutput: ({ output }) => {
      /* eslint-disable @typescript-eslint/no-unnecessary-condition -- a
         delegate that yields nothing leaves `output` undefined, though the SDK
         types it as present */
      const stoppedByUser = isStoppedByUser(output);
      const value =
        output?.started === true
          ? output.requestId
            ? SUB_AGENT_ADDED_NOTE
            : SUB_AGENT_STARTED_NOTE
          : (joinedRequestNote(output ?? {}) ??
            output?.text ??
            (stoppedByUser ? "" : "Task completed."));
      const endNote = stoppedByUser
        ? SUB_AGENT_STOPPED_NOTE
        : output?.truncatedByTokenLimit
          ? SUB_AGENT_TRUNCATION_NOTE
          : output?.stoppedAtStepLimit
            ? SUB_AGENT_STEP_LIMIT_NOTE
            : undefined;
      // why: the id comes first, so a small budget cuts the note after it
      const note = [
        output?.agentSessionId && delegatedSessionLine(output.agentSessionId),
        endNote,
      ]
        .filter(Boolean)
        .join("\n\n");
      return {
        type: output?.failed ? ("error-text" as const) : ("text" as const),
        value: note
          ? capWithNote(value, note, textBudgetChars, "Sub-Agent result")
          : capContextText(value, textBudgetChars, "Sub-Agent result"),
      };
      /* eslint-enable @typescript-eslint/no-unnecessary-condition */
    },
  });
};

export type DelegateTool = ReturnType<typeof createDelegateTool>;

export type SubAgentFailure = { id: string; name?: string; reason: string };

export type SubAgentCatalogueEntry = {
  name: string;
  description?: string | null;
};

export const COLLIDING_SUB_AGENT_NAME_REASON =
  "another sub-agent assigned to this agent has the same name, so neither can be delegated to unambiguously — rename one of them";

export const createDelegateTools = async <
  T extends { id: string; name: string; description?: string | null },
>(
  subAgents: T[],
  // why: a Sub-Agent whose model can't be resolved is named as unavailable, not offered and then failed
  assertUsable: (subAgent: T) => Promise<unknown>,
  delegation: Delegation,
  run: DelegatingRun,
  alreadyUnavailable: SubAgentFailure[] = [],
  parentTextBudget?: number,
): Promise<{
  tools: Record<string, Tool>;
  catalogue: SubAgentCatalogueEntry[];
  failures: SubAgentFailure[];
}> => {
  const targets: SubAgentTarget[] = [];
  const failures: SubAgentFailure[] = [...alreadyUnavailable];

  const collisions = new Set<string>();
  const seen = new Set<string>();
  for (const subAgent of subAgents) {
    const key = targetKey(subAgent.name);
    if (seen.has(key)) collisions.add(key);
    seen.add(key);
  }

  for (const subAgent of subAgents) {
    if (collisions.has(targetKey(subAgent.name))) {
      logger.warn(
        { subAgentName: subAgent.name, subAgentId: subAgent.id },
        `Sub-agent name "${subAgent.name}" is not unique among this agent's sub-agents`,
      );
      failures.push({
        id: subAgent.id,
        name: subAgent.name,
        reason: COLLIDING_SUB_AGENT_NAME_REASON,
      });
      continue;
    }

    try {
      await assertUsable(subAgent);
      targets.push({
        id: subAgent.id,
        name: subAgent.name,
        // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls back too
        description: subAgent.description || undefined,
      });
    } catch (error) {
      logger.error(
        { error, subAgentName: subAgent.name, subAgentId: subAgent.id },
        `Sub-agent "${subAgent.name}" can't be delegated to`,
      );
      failures.push({
        id: subAgent.id,
        name: subAgent.name,
        reason: describeSdkError(error),
      });
    }
  }

  const refusals = new Map<string, { name: string; reason: string }>();
  for (const failure of failures) {
    const refusal = {
      name: failure.name ?? failure.id,
      reason: failure.reason,
    };
    refusals.set(targetKey(failure.id), refusal);
    if (failure.name) refusals.set(targetKey(failure.name), refusal);
  }

  return {
    tools: targets.length
      ? {
          [DELEGATE_TOOL_NAME]: createDelegateTool(
            targets,
            delegation,
            run,
            refusals,
            parentTextBudget,
          ),
        }
      : {},
    catalogue: targets.map(({ name, description }) => ({
      name,
      description,
    })),
    failures,
  };
};
