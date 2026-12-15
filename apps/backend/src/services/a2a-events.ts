import { randomUUID } from "node:crypto";
import {
  parseJsonEventStream,
  uiMessageChunkSchema,
  type UIMessageChunk,
} from "ai";
import { TaskState, type Task } from "@a2a-js/sdk";
import { humanizeToolName } from "@platypus/schemas";
import { logger } from "../logger.ts";
import { notify, onNotification } from "../runs/notify-listener.ts";
import { firstOutputLatch } from "../runs/first-output.ts";
import {
  isTerminal,
  requireStatus,
  TERMINAL_TASK_STATES,
  type TaskRow,
} from "./a2a-task-state.ts";
import { failStalledTask, readTaskAfresh } from "./a2a-task-lifecycle.ts";
import { a2aReplyTextSeparator, taskAgentTextMessage } from "./a2a-parts.ts";

export type A2aTaskEvent =
  | { kind: "status"; status: NonNullable<Task["status"]> }
  | { kind: "delta"; artifactId: string; offset: number; text: string }
  | { kind: "end"; task?: Task };

export type SequencedA2aTaskEvent = A2aTaskEvent & { seq: number };

const CHANNEL = "a2a_task_event";

// why: a NOTIFY payload must stay under 8000 bytes, at up to 4 bytes a character
const MAX_DELTA_CHARS = 1_500;

const LOG_TTL_MS = 10 * 60_000;

const FALLBACK_POLL_MS = 15_000;

export const a2aFallbackPollMs = (): number => FALLBACK_POLL_MS;

type TaskLog = {
  subscriptions: Set<A2aTaskSubscription>;
  producing: boolean;
  nextSeq?: number;
  complete: boolean;
  artifactId?: string;
  replyText: string;
  touchedAt: number;
};

export class A2aTaskSubscription {
  readonly catchUp: { artifactId: string; text: string } | undefined;
  readonly replyFrom: number | null;
  private readonly log: TaskLog;
  private readonly onClose: () => void;
  private readonly queue: SequencedA2aTaskEvent[] = [];
  private wake: (() => void) | undefined;

  constructor(log: TaskLog, onClose: () => void) {
    this.log = log;
    this.onClose = onClose;
    if (log.complete && log.replyText && log.artifactId) {
      this.catchUp = { artifactId: log.artifactId, text: log.replyText };
    }
    this.replyFrom =
      log.complete || log.nextSeq === undefined ? log.replyText.length : null;
  }

  get produced(): boolean {
    return this.log.producing;
  }

  push(event: SequencedA2aTaskEvent): void {
    this.queue.push(event);
    this.wake?.();
  }

  poke(): void {
    this.wake?.();
  }

  next(
    timeoutMs: number | undefined,
    signal?: AbortSignal,
  ): Promise<SequencedA2aTaskEvent | undefined> {
    const queued = this.queue.shift();
    if (queued || signal?.aborted) return Promise.resolve(queued);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        this.wake = undefined;
        resolve(this.queue.shift());
      };
      const timer =
        timeoutMs === undefined ? undefined : setTimeout(done, timeoutMs);
      signal?.addEventListener("abort", done, { once: true });
      this.wake = done;
    });
  }

  close(): void {
    this.onClose();
  }
}

export type A2aTaskPublisher = {
  publish(event: A2aTaskEvent): void;
  stop(): void;
};

export class A2aTaskEventBus {
  private readonly logs = new Map<string, TaskLog>();
  private readonly instanceId: string;
  private readonly send: (payload: string) => Promise<void>;
  // why: one NOTIFY at a time, so they commit in the order published
  private sending: Promise<void> = Promise.resolve();
  private sweptAt = Date.now();

  constructor(options: {
    instanceId: string;
    send: (payload: string) => Promise<void>;
  }) {
    this.instanceId = options.instanceId;
    this.send = options.send;
  }

  private logOf(taskId: string): TaskLog {
    let log = this.logs.get(taskId);
    if (!log) {
      log = {
        subscriptions: new Set(),
        producing: false,
        complete: false,
        replyText: "",
        touchedAt: Date.now(),
      };
      this.logs.set(taskId, log);
    }
    return log;
  }

  private deliver(taskId: string, log: TaskLog, event: SequencedA2aTaskEvent) {
    log.touchedAt = Date.now();
    if (event.kind === "delta") {
      if (event.offset === log.replyText.length) {
        log.artifactId = event.artifactId;
        log.replyText += event.text;
      } else {
        log.complete = false;
      }
    }
    for (const subscription of log.subscriptions) subscription.push(event);
    if (event.kind === "end" && this.logs.get(taskId) === log) {
      log.producing = false;
      this.logs.delete(taskId);
    }
  }

  produce(taskId: string): A2aTaskPublisher {
    const log = this.logOf(taskId);
    log.producing = true;
    if (log.nextSeq === undefined) {
      log.nextSeq = 1;
      log.complete = true;
    }
    return {
      publish: (event) => {
        if (!log.producing) return;
        if (log.nextSeq === undefined) {
          throw new Error(`Task '${taskId}' log lost its sequence`);
        }
        const sequenced = { ...event, seq: log.nextSeq++ };
        this.deliver(taskId, log, sequenced);
        const wire = event.kind === "end" ? { kind: "end" } : event;
        const payload = JSON.stringify({
          instanceId: this.instanceId,
          taskId,
          event: { ...wire, seq: sequenced.seq },
        });
        this.sending = this.sending
          .then(() => this.send(payload))
          .catch((error: unknown) =>
            logger.warn({ error, taskId }, "Could not publish an A2A event"),
          );
      },
      stop: () => {
        if (!log.producing) return;
        log.producing = false;
        for (const subscription of log.subscriptions) subscription.poke();
      },
    };
  }

  subscribe(taskId: string): A2aTaskSubscription {
    const log = this.logOf(taskId);
    const subscription = new A2aTaskSubscription(log, () => {
      log.subscriptions.delete(subscription);
      if (
        !log.subscriptions.size &&
        !log.producing &&
        log.nextSeq === undefined &&
        this.logs.get(taskId) === log
      ) {
        this.logs.delete(taskId);
      }
    });
    log.subscriptions.add(subscription);
    return subscription;
  }

  receive(payload: string): void {
    let message: {
      instanceId: string;
      taskId: string;
      event: SequencedA2aTaskEvent;
    };
    try {
      message = JSON.parse(payload) as typeof message;
    } catch {
      return;
    }
    if (message.instanceId === this.instanceId) return;
    this.sweep();
    const log = this.logOf(message.taskId);
    const { seq } = message.event;
    if (log.nextSeq === undefined) log.complete = seq === 1;
    else if (seq !== log.nextSeq) log.complete = false;
    log.nextSeq = seq + 1;
    this.deliver(message.taskId, log, message.event);
  }

  private sweep(): void {
    const now = Date.now();
    if (now - this.sweptAt < 60_000) return;
    this.sweptAt = now;
    for (const [taskId, log] of this.logs) {
      if (
        !log.producing &&
        !log.subscriptions.size &&
        now - log.touchedAt > LOG_TTL_MS
      ) {
        this.logs.delete(taskId);
      }
    }
  }
}

export const a2aTaskEvents = new A2aTaskEventBus({
  instanceId: randomUUID(),
  send: (payload) => notify(CHANNEL, payload),
});

onNotification(CHANNEL, (payload) => a2aTaskEvents.receive(payload));

const STATUS_READ_MS = 1_000;
const END_READ_MS = 250;
const END_READS = 120;

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const pieces = (text: string): string[] => {
  const out: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(at + MAX_DELTA_CHARS, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
};

export const progressOf = (
  chunk: UIMessageChunk,
  announced: ReadonlySet<string>,
): { text: string; toolCallId?: string } | undefined => {
  if (chunk.type === "reasoning-start") return { text: "Thinking…" };
  if (
    (chunk.type !== "tool-input-start" &&
      chunk.type !== "tool-input-available") ||
    !chunk.toolCallId ||
    announced.has(chunk.toolCallId)
  ) {
    return undefined;
  }
  // why: built-in Tool names use the same humanizing rule as Chat
  return {
    text: `Using ${chunk.title ?? humanizeToolName(chunk.toolName)}…`,
    toolCallId: chunk.toolCallId,
  };
};

export const produceA2aTaskEvents = (
  task: TaskRow,
  run: ReadableStream<Uint8Array>,
): A2aTaskSubscription => {
  const publisher = a2aTaskEvents.produce(task.id);
  const starter = a2aTaskEvents.subscribe(task.id);
  void produce(task, run, publisher);
  return starter;
};

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { name?: unknown }).name === "AbortError";

const produce = async (
  task: TaskRow,
  run: ReadableStream<Uint8Array>,
  publisher: A2aTaskPublisher,
): Promise<void> => {
  const chunks = parseJsonEventStream({
    stream: run,
    schema: uiMessageChunkSchema,
  }).getReader();
  let ended = false;
  let readFault: { error: unknown } | undefined;
  try {
    let state: TaskState = TaskState.TASK_STATE_SUBMITTED;
    let readAt = Date.now();
    let offset = 0;
    // why: the shared rule joins non-empty text parts with "\n\n", so offsets match a read
    let opensTextPart = false;
    const isFirstOutput = firstOutputLatch();
    let working: Task | undefined;
    let progress = "";
    let progressCount = 0;
    const announced = new Set<string>();
    for (;;) {
      // why: a fault ends the chunk stream; log the full cause and fall through to the authoritative Task poll so the client never sees a state the Task row contradicts
      let next;
      try {
        next = await chunks.read();
      } catch (error) {
        readFault = { error };
        if (isAbortError(error)) {
          logger.info({ taskId: task.id }, "A2A Task event stream aborted");
        } else {
          logger.error(
            { err: error, taskId: task.id },
            "A2A Task event stream read failed",
          );
        }
        break;
      }
      if (next.done) break;
      if (!next.value.success) {
        // why: one malformed frame must not drop the rest of a still-working reply; skip it and keep reading
        logger.error(
          { err: next.value.error, taskId: task.id },
          "A2A Task event chunk failed schema parsing",
        );
        continue;
      }
      const chunk = next.value.value;
      const firstOutput = isFirstOutput(chunk);
      if (
        state === TaskState.TASK_STATE_SUBMITTED &&
        (firstOutput || Date.now() - readAt >= STATUS_READ_MS)
      ) {
        readAt = Date.now();
        const read = await readTaskAfresh(task);
        const status = requireStatus(read);
        if (status.state !== state) {
          state = status.state;
          if (!TERMINAL_TASK_STATES.has(state)) {
            publisher.publish({ kind: "status", status });
          }
        }
        if (state === TaskState.TASK_STATE_WORKING) working = read;
      }
      const step = progressOf(chunk, announced);
      if (step && working && step.text !== progress) {
        publisher.publish({
          kind: "status",
          status: {
            ...requireStatus(working),
            timestamp: new Date().toISOString(),
            message: taskAgentTextMessage(
              working,
              `${working.id}:progress:${++progressCount}`,
              step.text,
            ),
          },
        });
        progress = step.text;
        if (step.toolCallId) announced.add(step.toolCallId);
      }
      if (chunk.type === "text-start") opensTextPart = true;
      if (chunk.type === "text-delta" && chunk.delta) {
        const prefix = opensTextPart
          ? a2aReplyTextSeparator(offset > 0, chunk.delta)
          : "";
        opensTextPart = false;
        for (const piece of pieces(prefix + chunk.delta)) {
          publisher.publish({
            kind: "delta",
            artifactId: task.id,
            offset,
            text: piece,
          });
          offset += piece.length;
        }
      }
    }
    for (let reads = 0; ; reads++) {
      const read = await readTaskAfresh(task);
      if (isTerminal(read)) {
        publisher.publish({ kind: "end", task: read });
        ended = true;
        return;
      }
      if (reads >= END_READS && readFault) break;
      // why: after a clean end, the run's write or Chat recovery can still settle the Task
      await wait(reads < END_READS ? END_READ_MS : FALLBACK_POLL_MS);
    }
    // why: a fault can leave the run going after the producer has lost its stream
    const settledTask = await failStalledTask(task);
    logger.error(
      {
        err: readFault.error,
        taskId: task.id,
        taskState: requireStatus(settledTask).state,
      },
      "A2A Task did not reach a terminal state during the poll; settled from the Task row",
    );
    publisher.publish({ kind: "end", task: settledTask });
    ended = true;
  } catch (error) {
    logger.error({ err: error, taskId: task.id }, "A2A Task events stopped");
  } finally {
    if (!ended) publisher.stop();
    await chunks.cancel().catch(() => undefined);
  }
};
