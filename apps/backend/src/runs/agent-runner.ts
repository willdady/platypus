import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStreamResponse,
} from "ai";
import type { InferUIMessageChunk, ModelMessage } from "ai";
import {
  drizzleTurnQueries,
  prepareTurn,
  validateTurnAttachments,
  type Turn,
  type TurnContext,
} from "../services/turn-execution.ts";
import type { ToolActivityEvent } from "../services/tool-activity.ts";
import { ConflictError } from "../errors.ts";
import { toError } from "../utils/error-message.ts";
import { logger } from "../logger.ts";
import { convertDataPart } from "../sandbox/upload-note.ts";
import { actorUserId, rootPrincipalOf, type WorkspaceScope } from "../scope.ts";
import type { PlatypusUIMessage } from "../types.ts";
import type { RunTimeouts } from "./run-registry.ts";
import { startRun, type RunLifecycle } from "./run-lifecycle.ts";
import { driveAgentSession, driveOnce } from "./drive.ts";
import { RunEventRecorder, type RunEventScope } from "./run-events.ts";
import { withStreamKeepalive } from "./stream-keepalive.ts";
import { hasOutput, holdFirstOutput } from "./first-output.ts";
import { createInboxSteering } from "../services/agent-session-steering.ts";
import { deliveredInboxEntryIdsFromParts } from "../services/steering-message-parts.ts";
import { withTaskResultsForModel } from "../services/task-result.ts";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import type {
  Delegation,
  ParentRunContext,
  ResolvedRunPlan,
  RunInput,
  RunSink,
  RunStats,
  TurnFacts,
} from "./types.ts";

export type StreamOptions = {
  origin: string;
  frontendUrl: string;
  timeouts?: RunTimeouts;
  // why: only a Session that owns an Inbox passes this; other streams never read one
  steering?: { claimToken: string; delegated: boolean };
  delegation?: Delegation;
  // why: a delegated Turn records its work beneath the Tool call that asked for it
  events?: RunEventScope;
  assertNotCancelled?: () => void;
};

export type GenerateOptions = {
  frontendUrl: string;
  timeouts?: RunTimeouts;
  delegation?: Delegation;
};

export type GenerateResult = {
  text: string;
  stats: RunStats;
};

const userFromScope = (scope: WorkspaceScope): { id: string; name: string } => {
  return {
    id: actorUserId(scope.principal),
    name: rootPrincipalOf(scope.principal).name,
  };
};

type RunState = {
  messages: PlatypusUIMessage[];
  finalText?: string;
};

const foldSnapshot = (
  original: PlatypusUIMessage[],
  message: PlatypusUIMessage,
): PlatypusUIMessage[] =>
  original.at(-1)?.id === message.id
    ? [...original.slice(0, -1), message]
    : [...original, message];

const finishFailedOnThrow = async <T>(
  run: RunLifecycle,
  message: string,
  work: () => T | Promise<T>,
): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    const err = toError(error);
    if (!(err instanceof ConflictError)) {
      logger.error({ error, runId: run.handle.runId }, message);
    }
    if (run.handle.signal.aborted) {
      const { status, error: stopped } = run.statusFromSignal();
      await run.finish(status, stopped);
    } else {
      await run.finish("failed", err);
    }
    throw err;
  }
};

export class AgentRunner {
  private async prepare(
    scope: WorkspaceScope,
    input: RunInput,
    origin: string | undefined,
    frontendUrl: string,
    onActivity: (event: ToolActivityEvent) => void,
    signal: AbortSignal,
    setDelegateUsage: ParentRunContext["setDelegateUsage"],
    setDelegatedSession: ParentRunContext["setDelegatedSession"],
    resolvedContext: TurnContext | undefined,
    delegation: Delegation | undefined,
  ): Promise<Turn> {
    const { runId, ...turnRequest } = input;
    const root = rootPrincipalOf(scope.principal);
    return prepareTurn(
      {
        ...turnRequest,
        orgId: scope.orgId,
        workspaceId: scope.workspaceId,
        user: userFromScope(scope),
        sessionId: runId,
        origin,
        frontendUrl,
        runMode: scope.principal.kind === "user" ? "interactive" : "headless",
        fallbackAllowed: root.kind === "trigger",
        a2aClientName: root.kind === "a2a" ? root.name : undefined,
        principal: scope.principal,
        onActivity,
        run: {
          runId,
          ...(delegation ? { delegation } : {}),
          setDelegateUsage,
          setDelegatedSession,
        },
        signal,
        ...(resolvedContext ? { resolvedContext } : {}),
      },
      drizzleTurnQueries,
    );
  }

  private async setup(params: {
    scope: WorkspaceScope;
    input: RunInput;
    sink: RunSink;
    origin?: string;
    frontendUrl: string;
    timeouts?: RunTimeouts;
    events?: RunEventRecorder;
    delegation?: Delegation;
    assertNotCancelled?: () => void;
  }): Promise<{
    state: RunState;
    run: ReturnType<typeof startRun>;
    turn: Turn;
    modelMessages: ModelMessage[];
    progressStats: { current: RunStats };
    facts: TurnFacts;
  }> {
    const { scope, input, sink } = params;
    const prepStartMs = Date.now();

    const resolvedContext = await validateTurnAttachments(
      {
        request: input.request,
        messages: input.messages,
        orgId: scope.orgId,
        workspaceId: scope.workspaceId,
        sessionId: input.runId,
      },
      drizzleTurnQueries,
    );

    const state: RunState = {
      messages: input.messages,
    };
    // why: the snapshot loop drives onProgress between step ends; carry the latest step stats.
    const progressStats: { current: RunStats } = { current: {} };

    // why: no await between the pending-cancel check and registering the run
    params.assertNotCancelled?.();

    const run = startRun({
      runId: input.runId,
      turnId: input.turnId,
      timeouts: params.timeouts,
      onTerminate: async ({ status, error, stats, stoppedByShutdown }) => {
        try {
          await sink.onFinish({
            runId: input.runId,
            status,
            messages: state.messages,
            stats,
            error,
            finalText: state.finalText,
            stoppedByShutdown,
          });
        } catch (err) {
          logger.error({ err, runId: input.runId }, "Error in onFinish");
        }
      },
      onStepProgress: (stats) => {
        progressStats.current = stats;
        void sink
          .onProgress({ runId: input.runId, messages: state.messages, stats })
          .catch((err) =>
            logger.error({ err, runId: input.runId }, "Error in onProgress"),
          );
      },
    });

    const started = run.trackStart(
      sink.onStart({
        runId: input.runId,
        messages: input.messages,
        memorySnapshot: input.memorySnapshot,
        events: params.events,
      }),
    );

    await finishFailedOnThrow(run, "Run sink onStart failed", () => started);

    const turn = await finishFailedOnThrow(
      run,
      "Run prepare failed before model invocation",
      () =>
        this.prepare(
          scope,
          input,
          params.origin,
          params.frontendUrl,
          run.onActivity,
          run.handle.signal,
          run.setDelegateUsage,
          run.setDelegatedSession,
          resolvedContext,
          params.delegation,
        ),
    );

    if (!(await run.adoptOrDispose(turn.dispose))) {
      const { error } = run.statusFromSignal();
      const err =
        error ?? new Error(`Run '${input.runId}' ended before it could start`);
      logger.error(
        { err, runId: input.runId },
        "Run terminated while its turn was still resolving; not invoking the model",
      );
      throw err;
    }

    const modelMessages = await finishFailedOnThrow(
      run,
      "Run setup failed after adopting its turn",
      async () => {
        const plan: ResolvedRunPlan = {
          resolved: turn.resolved,
          resolvedModelId: turn.resolvedModelId,
          unloadedToolSets: turn.unloadedToolSets,
          contextWindow: turn.stream.contextWindow,
          textBudgetChars: turn.stream.textBudgetChars,
          readOnlyToolNames: turn.stream.readOnlyToolNames,
        };
        await sink.onResolved({ runId: input.runId, plan });

        return convertToModelMessages(
          withTaskResultsForModel(
            turn.stream.messages,
            turn.stream.textBudgetChars ?? DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
          ),
          {
            ignoreIncompleteToolCalls: true,
            convertDataPart,
          },
        );
      },
    );

    return {
      state,
      run,
      turn,
      modelMessages,
      progressStats,
      facts: {
        agentId: turn.resolved.agentId,
        ...(input.request.automatic ? { automatic: true as const } : {}),
        searchUnavailable: turn.searchUnavailable,
        prepDurationMs: Date.now() - prepStartMs,
        summaryId: turn.stream.summaryId,
        cappedFileParts: turn.cappedFileParts,
      },
    };
  }

  async stream(params: {
    scope: WorkspaceScope;
    input: RunInput;
    sink: RunSink;
    options: StreamOptions;
  }): Promise<Response> {
    const { input, options } = params;
    const { state, run, turn, modelMessages, progressStats, facts } =
      await this.setup({
        scope: params.scope,
        input,
        sink: params.sink,
        origin: options.origin,
        frontendUrl: options.frontendUrl,
        timeouts: options.timeouts,
        delegation: options.delegation,
        assertNotCancelled: options.assertNotCancelled,
      });

    logger.debug(
      { systemPrompt: turn.stream.system },
      "System prompt for Session",
    );

    const delegated = params.scope.principal.kind === "subAgent";
    const toolDurations = new Map<string, number>();
    const steering = options.steering
      ? createInboxSteering({
          orgId: params.scope.orgId,
          workspaceId: params.scope.workspaceId,
          agentSessionId: input.runId,
          claimToken: options.steering.claimToken,
          delegated: options.steering.delegated,
          origin: options.origin,
          passthroughFileTypes: turn.passthroughFileTypes,
          textBudgetChars:
            turn.stream.textBudgetChars ?? DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
          activePathMessages: input.messages,
          liveDelegatedCalls: () => run.delegatedSessions(),
        })
      : undefined;

    const drive = await finishFailedOnThrow(
      run,
      "Run failed before its drive took over",
      () =>
        driveAgentSession({
          plan: turn.stream,
          modelMessages,
          run,
          originalMessages: input.messages,
          // why: a delegated reply shows no preparation time or search warning
          facts: delegated
            ? { agentId: facts.agentId, summaryId: facts.summaryId }
            : facts,
          delegated,
          events: options.events,
          fallback: turn.fallback,
          generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
          toolDurations,
          ...(steering ? { steering } : {}),
          ...(input.request.automatic ? { startNewMessage: true } : {}),
          onToolExecutionEnd: ({ toolCall, toolExecutionMs }) => {
            toolDurations.set(toolCall.toolCallId, toolExecutionMs);
          },
          onFinal: (messages) => {
            state.messages = messages;
          },
        }),
    );

    // why: must settle, never reject; the client stream's first output waits on it
    const { promise: saved, resolve: outputSaved } =
      Promise.withResolvers<void>();
    let outputSeen = false;
    const savedSteeringIds = new Set<string>();

    // why: drained server-side so a disconnected client can't stop the run (ADR-0053)
    void (async () => {
      try {
        for await (const message of drive.snapshots) {
          state.messages = foldSnapshot(input.messages, message);
          for (const id of deliveredInboxEntryIdsFromParts(message.parts)) {
            if (savedSteeringIds.has(id)) continue;
            savedSteeringIds.add(id);
            if (params.sink.onSteeringDelivered) {
              void params.sink
                .onSteeringDelivered({
                  runId: input.runId,
                  messages: state.messages,
                })
                .catch((err) =>
                  logger.error(
                    { err, runId: input.runId },
                    "Error saving a steering reply",
                  ),
                );
            }
          }
          // why: hand growing output to the throttled sink so a mid-step flush keeps the newest text.
          if (hasOutput(message)) {
            void params.sink
              .onProgress({
                runId: input.runId,
                messages: state.messages,
                stats: progressStats.current,
              })
              .catch((err) =>
                logger.error(
                  { err, runId: input.runId },
                  "Error in onProgress",
                ),
              );
          }
          if (!outputSeen && hasOutput(message)) {
            outputSeen = true;
            const messages = state.messages;
            void Promise.resolve()
              .then(() =>
                params.sink.onOutput?.({ runId: input.runId, messages }),
              )
              .catch((err) =>
                logger.error({ err, runId: input.runId }, "Error in onOutput"),
              )
              .finally(outputSaved);
          }
        }
      } catch (err) {
        logger.error(
          { err, runId: input.runId },
          "Server-side UI stream consumer error",
        );
      } finally {
        outputSaved();
        await drive.done;
      }
    })().catch((err) =>
      logger.error(
        { err, runId: input.runId },
        "Session drive background error",
      ),
    );

    // why: client branch only; the persisted reply must never carry the wait's status row
    const clientStream = turn.summaryBackstop
      ? drive.response.pipeThrough(withSummarisingStatus())
      : drive.response;

    // why: wrapped past the tee, so the heartbeat reaches the client, not the drain
    return withStreamKeepalive(
      createUIMessageStreamResponse({
        stream: clientStream.pipeThrough(holdFirstOutput(saved)),
      }),
    );
  }

  async generate(params: {
    scope: WorkspaceScope;
    input: RunInput;
    sink: RunSink;
    options: GenerateOptions;
  }): Promise<GenerateResult> {
    const { input } = params;
    const options = params.options;
    const events = new RunEventRecorder({ runId: input.runId });
    const { state, run, turn, modelMessages, facts } = await this.setup({
      scope: params.scope,
      input,
      sink: params.sink,
      frontendUrl: options.frontendUrl,
      timeouts: options.timeouts,
      events,
      delegation: options.delegation,
    });

    const { text, stats } = await driveOnce({
      plan: turn.stream,
      modelMessages,
      run,
      agentId: facts.agentId,
      events,
      ...(turn.fallback ? { fallback: turn.fallback } : {}),
      onFinal: (finalText) => {
        state.finalText = finalText;
      },
      onSnapshot: (message) => {
        state.messages = foldSnapshot(input.messages, message);
      },
    });

    return { text, stats };
  }
}

export const TRANSCRIPT_SUMMARY_STATUS_TEXT = "Summarising earlier messages…";

const withSummarisingStatus = (): TransformStream<
  InferUIMessageChunk<PlatypusUIMessage>,
  InferUIMessageChunk<PlatypusUIMessage>
> =>
  new TransformStream({
    start(controller) {
      controller.enqueue({
        type: "data-transcript-summary-status",
        data: { text: TRANSCRIPT_SUMMARY_STATUS_TEXT },
      });
    },
    transform(chunk, controller) {
      controller.enqueue(chunk);
    },
  });

export const agentRunner = new AgentRunner();
