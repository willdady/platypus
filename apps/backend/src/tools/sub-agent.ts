import { randomUUID } from "node:crypto";
import {
  createIdGenerator,
  getToolName,
  isToolUIPart,
  tool,
  type Tool,
} from "ai";
import { z } from "zod";
import { logger } from "../logger.ts";
import { startRun, type RunLifecycle } from "../runs/run-lifecycle.ts";
import { driveDelegate, failBeforeDrive } from "../runs/drive.ts";
import type { RunPlan } from "../runs/run-plan.ts";
import { capContextText } from "../services/context-text.ts";
import { registerToolResultReshaper } from "../services/tool-result.ts";
import {
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  isStoppedByUser,
  SANDBOX_TOOLSET_ID,
  type ConcreteModelId,
  type Skill,
  type SubAgentActivity,
  type SubAgentActivityEntry,
  type UnloadedToolSet,
} from "@platypus/schemas";
import {
  renderSystemPrompt,
  type SystemPromptStableContext,
} from "../system-prompt.ts";
import {
  renderUserFacts,
  type MemoryFact,
} from "../services/memory-retrieval.ts";
import { addSkillTools } from "./skill.ts";
import { errorMessage, toError } from "../utils/error-message.ts";
import type { GenerationPlan } from "../runs/agent-plan.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { describeSdkError } from "../runs/stream-error.ts";
import { runEventScopeOf, type RunEventScope } from "../runs/run-events.ts";
import type { ParentRunContext } from "../runs/types.ts";
import { actorUserId, workspaceScopeForSubAgent } from "../scope.ts";
import { wrapToolsWithActivity } from "../services/tool-activity.ts";
import { hasOutput } from "../runs/first-output.ts";
import { AgentSessionSink } from "../runs/sinks/agent-session-sink.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { DELEGATE_TOOL_NAME } from "./turn-tool-names.ts";
import type { ToolGateScope } from "../tool-gates/index.ts";

export type LoadedSubAgentTools = {
  tools: Record<string, Tool>;
  readOnlyToolNames: ReadonlySet<string>;
  gateScope: ToolGateScope;
  dispose?: () => Promise<void>;
  unloadedToolSets?: readonly UnloadedToolSet[];
};

export const SUB_AGENT_TRUNCATION_NOTE =
  "[Incomplete: the sub-agent stopped at its model's output token limit, so the answer above breaks off part-way. Treat it as partial — do not present it as the sub-agent's complete finding. Delegate the remainder as a narrower task if you need it.]";

export const SUB_AGENT_STEP_LIMIT_NOTE =
  "[Incomplete: the sub-agent's loop was stopped at its step limit while it was still working, so the result above is as far as it got and may contain no answer at all. Treat it as partial — do not present it as the sub-agent's complete finding. Delegate the remainder as a narrower task if you need it.]";

export const SUB_AGENT_STOPPED_NOTE =
  "[Stopped: the user stopped this task before it finished, so anything above is partial. Do not delegate it again unless the user asks. Carry on with the rest of the work.]";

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

const fireAndLog = (
  work: Promise<unknown>,
  message: string,
  fields: Record<string, unknown>,
): void => {
  void work.catch((err) => logger.error({ err, ...fields }, message));
};

type ToolResultSummary = { toolName?: string; output: unknown };

const summarizeToolResult = (
  toolResult: ToolResultSummary | undefined,
): string => {
  if (!toolResult) return "";
  const { toolName, output } = toolResult;
  const rendered = typeof output === "string" ? output : JSON.stringify(output);
  const label = toolName ? `${toolName} result` : "Tool result";
  return `${label}: ${rendered}`;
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

type StepText = { step: number; text: string };

// why: one text entry per step; the last step that wrote text is the answer
const stepTexts = (message: PlatypusUIMessage | undefined): string[] => {
  const steps: StepText[] = [];
  let step = 0;
  for (const part of message?.parts ?? []) {
    if (part.type === "step-start") step += 1;
    if (part.type !== "text") continue;
    const text = part.text.trim();
    if (!text) continue;
    const last = steps.at(-1);
    if (last?.step === step) last.text += `\n\n${text}`;
    else steps.push({ step, text });
  }
  return steps.map((entry) => entry.text);
};

const finalToolResult = (
  message: PlatypusUIMessage | undefined,
): ToolResultSummary | undefined => {
  const parts = message?.parts ?? [];
  for (const part of [...parts].reverse()) {
    if (isToolUIPart(part) && part.state === "output-available") {
      return {
        toolName: getToolName(part),
        output: part.output,
      };
    }
  }
  return undefined;
};

export type DelegatedPromptContext = {
  orgId: string;
} & Pick<
  SystemPromptStableContext,
  | "workspace"
  | "user"
  | "organizationIdentityContext"
  | "sandboxEnvKeys"
  | "a2aClientName"
>;

export type SubAgentSkills = {
  skills: Array<Pick<Skill, "name" | "description">>;
  permittedSkillIds: string[];
};

export type SubAgentToolLoad = {
  // why: nested Tools close with the parent's Tool session instead of the Task opening its own
  closeWithParentSession: boolean;
  // why: the Task's own run signal, used when it opens a Tool session of its own
  signal?: AbortSignal;
};

export type SubAgentTaskStatus =
  "succeeded" | "failed" | "stoppedByUser" | "cancelledWithParent";

export type SubAgentTaskOutcome = {
  status: SubAgentTaskStatus;
  text: string;
  failure?: string;
  // why: the failure message includes every step's text, while the tool activity carries the final answer
  partialText?: string;
  // why: a failure before the Session starts throws its own message and yields no final activity
  beforeStart?: true;
  truncatedByTokenLimit?: true;
  stoppedAtStepLimit?: true;
};

export type StartSubAgentTaskOptions = {
  abortSignal?: AbortSignal;
  events?: RunEventScope;
  toolCallId?: string;
  // why: the caller chooses whether the parent's abort cancels this Task with its parent
  cancelWithParent: boolean;
  // why: the caller chooses whether these Tools close with the parent's Tool session
  closeToolsWithParentSession: boolean;
};

export type SubAgentTask = {
  sessionId: string;
  outcome: Promise<SubAgentTaskOutcome>;
  progress: AsyncIterable<SubAgentActivity>;
  cancel: () => Promise<void>;
};

interface SubAgentDelegateOptions {
  id: string;
  name: string;
  description?: string;
  instructions?: string;
  loadTools: (
    sessionId: string,
    load: SubAgentToolLoad,
  ) => Promise<LoadedSubAgentTools>;
  loadSkills: () => Promise<SubAgentSkills>;
  hasSandboxToolSet: boolean;
  promptContext: DelegatedPromptContext;
  plan: Omit<RunPlan, "system" | "tools">;
  guardrails?: string | null;
  parentRun?: ParentRunContext;
  fallback?: GenerationPlan;
  userFacts?: MemoryFact[];
}

export type SubAgentDelegate = {
  id: string;
  name: string;
  description?: string;
  start: (task: string, options: StartSubAgentTaskOptions) => SubAgentTask;
  run: (
    task: string,
    options: {
      abortSignal?: AbortSignal;
      events?: RunEventScope;
      toolCallId?: string;
    },
  ) => AsyncGenerator<SubAgentActivity>;
};

type ProgressSubscriber = {
  queue: SubAgentActivity[];
  wake?: () => void;
};

const createProgressChannel = (): {
  progress: AsyncIterable<SubAgentActivity>;
  publish: (activity: SubAgentActivity) => void;
  close: () => void;
} => {
  const subscribers = new Set<ProgressSubscriber>();
  const buffered: SubAgentActivity[] = [];
  let subscribed = false;
  let closed = false;

  const notify = (subscriber: ProgressSubscriber): void => {
    const wake = subscriber.wake;
    subscriber.wake = undefined;
    wake?.();
  };

  const publish = (activity: SubAgentActivity): void => {
    if (closed) return;
    if (subscribers.size === 0) {
      if (!subscribed) buffered.push(activity);
      return;
    }
    for (const subscriber of subscribers) {
      subscriber.queue.push(activity);
      notify(subscriber);
    }
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const subscriber of subscribers) notify(subscriber);
  };

  const progress: AsyncIterable<SubAgentActivity> = {
    async *[Symbol.asyncIterator]() {
      const subscriber: ProgressSubscriber = { queue: [] };
      if (!subscribed) {
        subscriber.queue.push(...buffered);
        buffered.length = 0;
        subscribed = true;
      }
      subscribers.add(subscriber);
      try {
        for (;;) {
          const next = subscriber.queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (closed) return;
          await new Promise<void>((resolve) => {
            subscriber.wake = resolve;
          });
        }
      } finally {
        subscribers.delete(subscriber);
      }
    },
  };

  return { progress, publish, close };
};

const taskFinalActivity = (outcome: SubAgentTaskOutcome): SubAgentActivity => {
  if (outcome.status === "stoppedByUser") {
    return {
      entries: [],
      ...(outcome.text ? { text: outcome.text } : {}),
      stoppedByUser: true,
    };
  }
  return {
    entries: [],
    text: outcome.text,
    ...(outcome.truncatedByTokenLimit ? { truncatedByTokenLimit: true } : {}),
    ...(outcome.stoppedAtStepLimit ? { stoppedAtStepLimit: true } : {}),
  };
};

const taskFailureError = (
  name: string,
  outcome: SubAgentTaskOutcome,
): Error | undefined => {
  if (outcome.status !== "failed" && outcome.status !== "cancelledWithParent") {
    return undefined;
  }
  const reason = outcome.failure ?? "Stopped before finishing.";
  if (outcome.beforeStart) return new Error(reason);
  return new Error(
    `Sub-agent "${name}" did not complete: ${reason}` +
      (outcome.partialText
        ? `\n\nPartial output before the failure:\n${outcome.partialText}`
        : ""),
  );
};

const watchSubAgentTask = async function* (
  name: string,
  task: SubAgentTask,
): AsyncGenerator<SubAgentActivity> {
  let settled = false;
  try {
    for await (const activity of task.progress) yield activity;
    const outcome = await task.outcome;
    settled = true;
    if (!outcome.beforeStart) yield taskFinalActivity(outcome);
    const failure = taskFailureError(name, outcome);
    if (failure) throw failure;
  } finally {
    if (!settled) await task.cancel();
  }
};

export const createSubAgentDelegate = (
  options: SubAgentDelegateOptions,
): SubAgentDelegate => {
  const {
    id,
    name,
    description,
    instructions,
    loadTools,
    loadSkills,
    hasSandboxToolSet,
    promptContext: context,
    plan,
    guardrails,
    parentRun,
    fallback,
    userFacts,
  } = options;
  const delegatedAgent = {
    id,
    name,
    instructions: instructions ?? null,
  };

  const load = async (sessionId: string, loadOptions: SubAgentToolLoad) => {
    const skillsPromise = loadSkills();
    void skillsPromise.catch(() => undefined);
    let loadedTools: LoadedSubAgentTools | undefined;
    try {
      loadedTools = await loadTools(sessionId, loadOptions);
      const skillSet = await skillsPromise;
      const tools = { ...loadedTools.tools };
      addSkillTools(tools, {
        orgId: context.orgId,
        workspaceId: context.workspace.id,
        permittedSkillIds: skillSet.permittedSkillIds,
        hasSandboxToolSet,
      });
      const buildSystem = (
        providerGuardrails: string | null | undefined,
        textBudgetChars: number | undefined,
      ): string =>
        renderSystemPrompt({
          workspace: context.workspace,
          agent: delegatedAgent,
          user: context.user,
          memoriesBlock: userFacts?.length
            ? renderUserFacts(userFacts, textBudgetChars)
            : "",
          fsDownloadAvailable: Object.hasOwn(tools, "fsDownload"),
          sandboxToolsAvailable: Object.hasOwn(tools, "shellExec"),
          skills: skillSet.skills,
          subAgents: [],
          sandboxEnvKeys: context.sandboxEnvKeys,
          runMode: "headless",
          a2aClientName: context.a2aClientName,
          securityGuardrails: providerGuardrails,
          organizationIdentityContext: context.organizationIdentityContext,
          delegatedTask: true,
        });
      return {
        tools,
        readOnlyToolNames: loadedTools.readOnlyToolNames,
        gateScope: loadedTools.gateScope,
        ...(loadedTools.dispose ? { dispose: loadedTools.dispose } : {}),
        ...(loadedTools.unloadedToolSets
          ? { unloadedToolSets: loadedTools.unloadedToolSets }
          : {}),
        system: buildSystem(guardrails, plan.textBudgetChars),
        fallback: fallback
          ? {
              plan: fallback.plan,
              system: buildSystem(
                fallback.guardrails,
                fallback.plan.textBudgetChars,
              ),
            }
          : undefined,
      };
    } catch (error) {
      await loadedTools?.dispose?.();
      throw error;
    }
  };

  const start = (
    task: string,
    {
      abortSignal: parentSignal,
      events,
      toolCallId,
      cancelWithParent,
      closeToolsWithParentSession,
    }: StartSubAgentTaskOptions,
  ): SubAgentTask => {
    const runId = randomUUID();
    const scope = parentRun
      ? workspaceScopeForSubAgent(parentRun.scope, parentRun.runId)
      : undefined;
    const nextMessageId = createIdGenerator({ prefix: "msg", size: 16 });
    const taskMessage: PlatypusUIMessage = {
      id: nextMessageId(),
      role: "user",
      parts: [{ type: "text", text: task }],
    };
    const replyMessageId = nextMessageId();
    const sink = parentRun
      ? new AgentSessionSink({
          orgId: parentRun.scope.orgId,
          workspaceId: parentRun.scope.workspaceId,
          ownerId: actorUserId(parentRun.scope.principal),
          message: taskMessage,
          parentId: null,
          newAgentSession: {
            agentId: id,
            parentAgentSessionId: parentRun.runId,
          },
        })
      : undefined;

    let rawFinishReason: string | undefined;
    let lastSnapshot: PlatypusUIMessage | undefined;
    let finalSnapshot: PlatypusUIMessage | undefined;
    const messagesForFinish = (): PlatypusUIMessage[] => {
      const reply = finalSnapshot ?? lastSnapshot;
      return reply ? [taskMessage, reply] : [taskMessage];
    };
    const channel = createProgressChannel();
    const abandonment = { done: false };

    let run: RunLifecycle;
    try {
      run = startRun({
        runId,
        timeouts: parentRun?.timeouts,
        log: {
          subAgentId: id,
          subAgentName: name,
          parentRunId: parentRun?.runId,
          orgId: scope?.orgId,
          workspaceId: scope?.workspaceId,
          actorUserId: scope ? actorUserId(scope.principal) : undefined,
        },
        onStepProgress: (stats) => parentRun?.setDelegateUsage(runId, stats),
        onTerminate: async ({ status, error, stats }) => {
          parentRun?.setDelegateUsage(runId, stats);
          if (sink) {
            try {
              await sink.onFinish({
                runId,
                status,
                messages: messagesForFinish(),
                stats,
                ...(error ? { error } : {}),
              });
            } catch (err) {
              logger.error(
                { err, runId, subAgentId: id, subAgentName: name },
                "Error finishing a delegated Session",
              );
            }
          }
          logger.info(
            {
              runId,
              subAgentId: id,
              subAgentName: name,
              parentRunId: parentRun?.runId,
              status,
              error: error?.message,
              stats,
            },
            "Sub-agent run finished",
          );
        },
      });
    } catch (error) {
      channel.close();
      return {
        sessionId: runId,
        outcome: Promise.resolve({
          status: "failed",
          text: "",
          failure: describeSdkError(error),
          beforeStart: true,
        }),
        progress: channel.progress,
        cancel: () => Promise.resolve(),
      };
    }

    const cancelWithParentRun = () => runRegistry.cancel(runId);
    if (cancelWithParent && parentSignal) {
      parentSignal.addEventListener("abort", cancelWithParentRun, {
        once: true,
      });
      if (parentSignal.aborted) cancelWithParentRun();
    }

    const work = (async (): Promise<SubAgentTaskOutcome> => {
      try {
        if (sink) {
          try {
            await run.trackStart(
              sink.onStart({
                runId,
                messages: [taskMessage],
              }),
            );
          } catch (error) {
            if (run.handle.signal.aborted) {
              const { status, error: stopped } = run.statusFromSignal();
              await run.finish(status, stopped);
            } else {
              await run.finish("failed", toError(error));
            }
            return {
              status: "failed",
              text: "",
              failure: describeSdkError(error),
              beforeStart: true,
            };
          }
          if (toolCallId !== undefined) {
            parentRun?.setDelegatedSession(toolCallId, runId);
            channel.publish({ entries: [] });
          }
        }

        let latest: PlatypusUIMessage | undefined;
        let started:
          { drive: ReturnType<typeof driveDelegate> } | { setupError: string };

        try {
          const {
            tools,
            readOnlyToolNames,
            gateScope,
            system,
            fallback: fallbackTurn,
            dispose,
            unloadedToolSets,
          } = await load(runId, {
            closeWithParentSession: closeToolsWithParentSession,
            signal: run.handle.signal,
          });
          if (dispose && !(await run.adoptOrDispose(dispose))) {
            const { error } = run.statusFromSignal();
            throw (
              error ?? new Error(`Run '${runId}' ended before it could start`)
            );
          }
          if (sink) {
            const resolvedModelId = plan.usageModel.model as ConcreteModelId;
            await sink.onResolved({
              runId,
              plan: {
                resolved: {
                  agentId: id,
                  providerId: plan.usageModel.providerId,
                  modelId: plan.usageModel.model,
                },
                resolvedModelId,
                ...(plan.contextWindow !== undefined
                  ? { contextWindow: plan.contextWindow }
                  : {}),
                ...(plan.textBudgetChars !== undefined
                  ? { textBudgetChars: plan.textBudgetChars }
                  : {}),
                readOnlyToolNames,
                ...(unloadedToolSets ? { unloadedToolSets } : {}),
              },
            });
          }
          const toolDurations = new Map<string, number>();
          const drive = driveDelegate({
            agentId: id,
            plan: {
              ...plan,
              system,
              tools: wrapToolsWithActivity(tools, run.onActivity),
              readOnlyToolNames,
              gateScope,
            },
            prompt: task,
            run,
            generateMessageId: () => replyMessageId,
            toolDurations,
            onToolExecutionEnd: ({ toolCall, toolExecutionMs }) => {
              toolDurations.set(toolCall.toolCallId, toolExecutionMs);
            },
            onFinal: (messages) => {
              const reply = [...messages]
                .reverse()
                .find((message) => message.role === "assistant");
              if (reply) finalSnapshot = reply;
            },
            ...(fallbackTurn ? { fallback: fallbackTurn } : {}),
            onStepFinish: (step) => {
              rawFinishReason = step.rawFinishReason;
            },
            events,
          });
          started = { drive };
        } catch (error) {
          logger.error(
            {
              err: error,
              runId,
              parentRunId: parentRun?.runId,
              subAgentId: id,
              subAgentName: name,
            },
            `Sub-agent "${name}" setup failed`,
          );
          started = { setupError: describeSdkError(error) };
        }

        if ("drive" in started) {
          let lastPublished = JSON.stringify([]);
          let outputSeen = false;
          for await (const message of started.drive.snapshots) {
            latest = message;
            lastSnapshot = message;
            if (
              finalSnapshot &&
              message.parts.length > finalSnapshot.parts.length
            ) {
              finalSnapshot = undefined;
            }
            const messages = [taskMessage, message];
            if (sink && hasOutput(message)) {
              fireAndLog(
                sink.onProgress({
                  runId,
                  messages,
                  stats: run.stats,
                }),
                "Error in delegated Session onProgress",
                { runId },
              );
              if (!outputSeen) {
                outputSeen = true;
                fireAndLog(
                  Promise.resolve().then(() =>
                    sink.onOutput({
                      runId,
                      messages,
                    }),
                  ),
                  "Error in delegated Session onOutput",
                  { runId },
                );
              }
            }
            const latestEntry = activityEntries(message).at(-1);
            const entries = latestEntry ? [latestEntry] : [];
            const rendered = JSON.stringify(entries);
            if (rendered === lastPublished) continue;
            lastPublished = rendered;
            channel.publish({ entries });
          }
        }

        const outcome =
          "drive" in started
            ? await started.drive.done
            : await failBeforeDrive(run, started.setupError);

        // why: a cut-short run never wrote its final message, so every note goes back as the partial answer
        const written = stepTexts(latest);
        const allText = written.join("\n\n");
        const truncatedByTokenLimit = outcome.truncated;
        const stoppedAtStepLimit = outcome.stoppedAtStepLimit;
        const cutShort = truncatedByTokenLimit || stoppedAtStepLimit;
        const answer = cutShort ? undefined : written.at(-1);
        const text =
          (answer ?? allText) || summarizeToolResult(finalToolResult(latest));

        const parentCancelled =
          cancelWithParent && parentSignal?.aborted === true;
        const stoppedByUser =
          outcome.status === "cancelled" &&
          !parentCancelled &&
          !abandonment.done &&
          !runRegistry.stopping;
        if (!abandonment.done && stoppedByUser) {
          logger.info(
            {
              runId,
              subAgentId: id,
              subAgentName: name,
              parentRunId: parentRun?.runId,
              writtenChars: allText.length,
            },
            "Sub-agent stopped by the user",
          );
          return {
            status: "stoppedByUser",
            text: allText,
          };
        }

        const cancelledWithParent =
          abandonment.done ||
          (outcome.status === "cancelled" && parentCancelled);
        if (outcome.failure || cancelledWithParent) {
          if (!abandonment.done) {
            const cancelled = outcome.status === "cancelled";
            logger[cancelled ? "warn" : "error"](
              { runId, subAgentName: name, error: outcome.failure },
              `Sub-agent "${name}" did not finish`,
            );
          }
          const failure =
            outcome.failure ??
            (cancelledWithParent ? "Stopped before finishing." : undefined);
          return {
            status: cancelledWithParent ? "cancelledWithParent" : "failed",
            text,
            ...(failure ? { failure } : {}),
            ...(allText ? { partialText: allText } : {}),
            ...(truncatedByTokenLimit ? { truncatedByTokenLimit: true } : {}),
            ...(stoppedAtStepLimit ? { stoppedAtStepLimit: true } : {}),
          };
        }

        if (outcome.status === "cancelled") {
          return {
            status: "failed",
            text,
            failure: "Stopped before finishing.",
            ...(allText ? { partialText: allText } : {}),
          };
        }

        if (truncatedByTokenLimit) {
          logger.warn(
            { runId, subAgentId: id, subAgentName: name, rawFinishReason },
            `Sub-agent "${name}" answer truncated at the output token limit`,
          );
        }

        if (stoppedAtStepLimit) {
          logger.warn(
            { runId, subAgentId: id, subAgentName: name, rawFinishReason },
            `Sub-agent "${name}" stopped at its step ceiling with work outstanding`,
          );
        }

        return {
          status: "succeeded",
          text,
          ...(truncatedByTokenLimit ? { truncatedByTokenLimit: true } : {}),
          ...(stoppedAtStepLimit ? { stoppedAtStepLimit: true } : {}),
        };
      } finally {
        if (cancelWithParent) {
          parentSignal?.removeEventListener("abort", cancelWithParentRun);
        }
        channel.close();
      }
    })().catch(async (error): Promise<SubAgentTaskOutcome> => {
      logger.error(
        { err: error, runId, subAgentId: id, subAgentName: name },
        `Sub-agent "${name}" ended unexpectedly`,
      );
      await run.finish("failed", toError(error));
      return {
        status: "failed",
        text: "",
        failure: describeSdkError(error),
      };
    });

    const cancel = async (): Promise<void> => {
      abandonment.done = true;
      run.handle.abort(new Error(`Run '${runId}' cancelled`));
      await run.finish("cancelled");
      channel.close();
    };

    return {
      sessionId: runId,
      outcome: work,
      progress: channel.progress,
      cancel,
    };
  };

  const run: SubAgentDelegate["run"] = async function* (
    task,
    { abortSignal: parentSignal, events, toolCallId },
  ) {
    yield* watchSubAgentTask(
      name,
      start(task, {
        abortSignal: parentSignal,
        events,
        toolCallId,
        cancelWithParent: true,
        closeToolsWithParentSession: true,
      }),
    );
  };

  return {
    id,
    name,
    description,
    start,
    run,
  };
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
  const stoppedByUser = isStoppedByUser(value);
  const limits = {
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
  delegates: SubAgentDelegate[],
  refusals: Map<string, { name: string; reason: string }> = new Map(),
  textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
) => {
  const byKey = new Map(delegates.map((d) => [targetKey(d.name), d]));
  const names = delegates.map((d) => d.name);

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
          "A fully self-contained task description. Include ALL necessary context, constraints, and requirements directly. The task must be understandable without any prior conversation context.",
        ),
    }),
    execute: async function* (
      { subAgent, task },
      options,
    ): AsyncGenerator<SubAgentActivity> {
      const { abortSignal } = options;
      const key = targetKey(subAgent);
      const delegate = byKey.get(key);

      if (!delegate) {
        const refused = refusals.get(key);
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
        const started = delegate.start(task, {
          abortSignal,
          events: runEventScopeOf(options),
          toolCallId: options.toolCallId,
          cancelWithParent: true,
          closeToolsWithParentSession: true,
        });
        yield* watchSubAgentTask(delegate.name, started);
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
      const value = stoppedByUser
        ? (output?.text ?? "")
        : (output?.text ?? "Task completed.");
      const note = stoppedByUser
        ? SUB_AGENT_STOPPED_NOTE
        : output?.truncatedByTokenLimit
          ? SUB_AGENT_TRUNCATION_NOTE
          : output?.stoppedAtStepLimit
            ? SUB_AGENT_STEP_LIMIT_NOTE
            : undefined;
      /* eslint-enable @typescript-eslint/no-unnecessary-condition */
      return {
        type: "text" as const,
        value: note
          ? capWithNote(value, note, textBudgetChars, "Sub-Agent result")
          : capContextText(value, textBudgetChars, "Sub-Agent result"),
      };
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

export type SubAgentPlan = {
  plan: Omit<RunPlan, "system" | "tools">;
  guardrails: string | null;
  fallback?: GenerationPlan;
};

export const createDelegateTools = async <
  T extends {
    id: string;
    name: string;
    description?: string | null;
    instructions?: string | null;
    toolSetIds: string[];
  },
>(
  subAgents: T[],
  resolvePlan: (subAgent: T) => Promise<SubAgentPlan>,
  loadToolsFn: (
    subAgentId: string,
    toolSetIds: string[],
    sessionId: string,
    textBudgetChars?: number,
    toolLoad?: SubAgentToolLoad,
  ) => Promise<LoadedSubAgentTools>,
  promptContext: DelegatedPromptContext,
  loadSkillsFn: (subAgent: T) => Promise<SubAgentSkills>,
  parentRun?: ParentRunContext,
  alreadyUnavailable: SubAgentFailure[] = [],
  parentTextBudget?: number,
  userFacts: MemoryFact[] = [],
): Promise<{
  tools: Record<string, Tool>;
  catalogue: SubAgentCatalogueEntry[];
  failures: SubAgentFailure[];
}> => {
  const delegates: SubAgentDelegate[] = [];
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
      const { plan, guardrails, fallback } = await resolvePlan(subAgent);

      const textBudgetChars =
        plan.textBudgetChars === undefined
          ? fallback?.plan.textBudgetChars
          : Math.min(
              plan.textBudgetChars,
              fallback?.plan.textBudgetChars ?? plan.textBudgetChars,
            );
      const toolSetIds = subAgent.toolSetIds;
      const loadTools = (sessionId: string, toolLoad: SubAgentToolLoad) => {
        const args: Parameters<typeof loadToolsFn> =
          toolLoad.closeWithParentSession
            ? textBudgetChars === undefined
              ? [subAgent.id, toolSetIds, sessionId]
              : [subAgent.id, toolSetIds, sessionId, textBudgetChars]
            : textBudgetChars === undefined
              ? [subAgent.id, toolSetIds, sessionId, undefined, toolLoad]
              : [subAgent.id, toolSetIds, sessionId, textBudgetChars, toolLoad];
        return loadToolsFn(...args);
      };

      delegates.push(
        createSubAgentDelegate({
          id: subAgent.id,
          name: subAgent.name,
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls back too
          description: subAgent.description || undefined,
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls back too
          instructions: subAgent.instructions || undefined,
          loadTools,
          loadSkills: () => loadSkillsFn(subAgent),
          hasSandboxToolSet: toolSetIds.includes(SANDBOX_TOOLSET_ID),
          promptContext,
          plan,
          guardrails,
          parentRun,
          userFacts,
          ...(fallback ? { fallback } : {}),
        }),
      );
    } catch (error) {
      logger.error(
        { error, subAgentName: subAgent.name, subAgentId: subAgent.id },
        `Failed to create sub-agent delegate for "${subAgent.name}"`,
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
    tools: delegates.length
      ? {
          [DELEGATE_TOOL_NAME]: createDelegateTool(
            delegates,
            refusals,
            parentTextBudget,
          ),
        }
      : {},
    catalogue: delegates.map(({ name, description }) => ({
      name,
      description,
    })),
    failures,
  };
};
