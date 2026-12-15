import { afterEach, describe, it, expect, vi } from "vitest";
import { TaskState, type Task } from "@a2a-js/sdk";
import type { UIMessageChunk } from "ai";
import type { TaskRow } from "./a2a-task-state.ts";
import { joinA2aReplyText } from "./a2a-parts.ts";

vi.mock("../index.ts", () => ({ db: {} }));
vi.mock("../runs/notify-listener.ts", () => ({
  notify: vi.fn().mockResolvedValue(undefined),
  onNotification: vi.fn(),
}));
vi.mock("./a2a-task-lifecycle.ts", () => ({
  readTaskAfresh: vi.fn(),
  failStalledTask: vi.fn(),
}));

const { a2aFallbackPollMs, A2aTaskEventBus, produceA2aTaskEvents, progressOf } =
  await import("./a2a-events.ts");
const { readTaskAfresh, failStalledTask } =
  await import("./a2a-task-lifecycle.ts");

const workingAt = "2026-12-02T00:00:00.000Z";
const firstStepAt = "2026-12-02T00:00:01.000Z";
const secondStepAt = "2026-12-02T00:00:02.000Z";

function startProducer(id: string) {
  const task = (state: TaskState): Task => ({
    id,
    contextId: "context",
    status: { state, timestamp: workingAt, message: undefined },
    artifacts: [],
    history: [],
    metadata: undefined,
  });
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const encoder = new TextEncoder();
  const subscription = produceA2aTaskEvents({ id } as TaskRow, readable);
  return {
    task,
    sub: subscription,
    send: (chunk: UIMessageChunk) => {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
    },
    sendRaw: (frame: string) => controller.enqueue(encoder.encode(frame)),
    finish: () => controller.close(),
    fail: (error: Error) => controller.error(error),
    next: () => subscription.next(1_000),
  };
}

describe("produceA2aTaskEvents progress", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(readTaskAfresh).mockReset();
  });

  it("announces a tool when its later chunk arrives after the Task starts working", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(firstStepAt);
    const { task, send, finish, next } = startProducer("late-tool");
    vi.mocked(readTaskAfresh)
      .mockImplementationOnce(() => {
        vi.setSystemTime(secondStepAt);
        return Promise.resolve(task(TaskState.TASK_STATE_SUBMITTED));
      })
      .mockResolvedValueOnce(task(TaskState.TASK_STATE_WORKING))
      .mockResolvedValueOnce(task(TaskState.TASK_STATE_COMPLETED));

    const tool = { toolCallId: "search", toolName: "web_search" };
    send({ type: "start-step" });
    send({ type: "tool-input-start", ...tool });
    send({ type: "tool-input-available", ...tool, input: {} });
    send({
      type: "tool-input-available",
      ...tool,
      input: {},
      title: "Duplicate search",
    });
    finish();

    expect(await next()).toMatchObject({
      kind: "status",
      status: { state: TaskState.TASK_STATE_WORKING },
    });
    expect(await next()).toMatchObject({
      kind: "status",
      status: {
        message: {
          messageId: "late-tool:progress:1",
          parts: [{ content: { value: "Using Web search…" } }],
        },
      },
    });
    expect(await next()).toMatchObject({ kind: "end" });
  });

  it("timestamps each step when it is published", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(firstStepAt);
    const { task, send, finish, next } = startProducer("step-timestamps");
    vi.mocked(readTaskAfresh)
      .mockResolvedValueOnce(task(TaskState.TASK_STATE_WORKING))
      .mockResolvedValueOnce(task(TaskState.TASK_STATE_COMPLETED));

    send({ type: "start-step" });
    send({ type: "reasoning-start", id: "reasoning" });
    const transition = await next();
    const first = await next();
    vi.setSystemTime(secondStepAt);
    send({
      type: "tool-input-start",
      toolCallId: "search",
      toolName: "web_search",
    });
    finish();
    const second = await next();
    const end = await next();

    expect(transition).toMatchObject({ status: { timestamp: workingAt } });
    expect(first).toMatchObject({ status: { timestamp: firstStepAt } });
    expect(second).toMatchObject({ status: { timestamp: secondStepAt } });
    expect(end).toMatchObject({ kind: "end" });
  });
});

describe("produceA2aTaskEvents reply stream", () => {
  afterEach(() => {
    vi.mocked(readTaskAfresh).mockReset();
  });

  const finished = (id: string): Task => ({
    id,
    contextId: "context",
    status: {
      state: TaskState.TASK_STATE_COMPLETED,
      timestamp: workingAt,
      message: undefined,
    },
    artifacts: [],
    history: [],
    metadata: undefined,
  });

  const drain = async (sub: ReturnType<typeof startProducer>["sub"]) => {
    const events = [];
    for (;;) {
      const event = await sub.next(1_000);
      if (!event) break;
      events.push(event);
      if (event.kind === "end") break;
    }
    return events;
  };

  it("skips an empty text part and joins the rest with blank lines", async () => {
    vi.mocked(readTaskAfresh).mockResolvedValue(finished("reply-join"));
    const { send, finish, sub } = startProducer("reply-join");

    send({ type: "text-start", id: "t1" });
    send({ type: "text-delta", id: "t1", delta: "First" });
    send({ type: "text-end", id: "t1" });
    send({ type: "text-start", id: "t2" });
    send({ type: "text-end", id: "t2" });
    send({ type: "text-start", id: "t3" });
    send({ type: "text-delta", id: "t3", delta: "Second" });
    send({ type: "text-end", id: "t3" });
    finish();

    const events = await drain(sub);
    expect(
      events.flatMap((e) => (e.kind === "delta" ? [e.text] : [])).join(""),
    ).toBe("First\n\nSecond");
  });

  it("streams the same reply text a snapshot read joins from the same parts", async () => {
    vi.mocked(readTaskAfresh).mockResolvedValue(finished("reply-parity"));
    const { send, finish, sub } = startProducer("reply-parity");
    const parts = [
      { type: "text", text: "" },
      { type: "text", text: "First" },
      { type: "text", text: "" },
      { type: "text", text: "Second" },
      { type: "text", text: "" },
    ];

    parts.forEach((part, i) => {
      send({ type: "text-start", id: `t${i}` });
      if (part.text)
        send({ type: "text-delta", id: `t${i}`, delta: part.text });
      send({ type: "text-end", id: `t${i}` });
    });
    finish();

    const events = await drain(sub);
    expect(
      events.flatMap((e) => (e.kind === "delta" ? [e.text] : [])).join(""),
    ).toBe(joinA2aReplyText(parts));
    expect(joinA2aReplyText(parts)).toBe("First\n\nSecond");
  });

  it("names every delta with the task id, whatever the start chunk says", async () => {
    vi.mocked(readTaskAfresh).mockResolvedValue(finished("task-artifact"));
    const { send, finish, sub } = startProducer("task-artifact");

    send({ type: "start", messageId: "msg-1" });
    send({ type: "start-step" });
    send({ type: "text-start", id: "t1" });
    send({ type: "text-delta", id: "t1", delta: "Hello" });
    send({ type: "text-end", id: "t1" });
    finish();

    const events = await drain(sub);
    const deltas = events.filter((e) => e.kind === "delta");
    expect(deltas).not.toHaveLength(0);
    for (const event of deltas) {
      expect(event.artifactId).toBe("task-artifact");
    }
  });
});

describe("produceA2aTaskEvents stream end", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(readTaskAfresh).mockReset();
    vi.mocked(failStalledTask).mockReset();
  });

  const failedTask = (id: string): Task => ({
    id,
    contextId: "context",
    status: {
      state: TaskState.TASK_STATE_FAILED,
      timestamp: workingAt,
      message: undefined,
    },
    artifacts: [],
    history: [],
    metadata: undefined,
  });

  const workingTask = (id: string): Task => ({
    id,
    contextId: "context",
    status: {
      state: TaskState.TASK_STATE_WORKING,
      timestamp: workingAt,
      message: undefined,
    },
    artifacts: [],
    history: [],
    metadata: undefined,
  });

  it("publishes the run's completed Task when a clean stream ends before a slow terminal write", async () => {
    vi.useFakeTimers();
    const { task, finish, sub } = startProducer("slow-end");
    const read = vi.mocked(readTaskAfresh);
    read.mockResolvedValue(task(TaskState.TASK_STATE_WORKING));
    vi.mocked(failStalledTask).mockResolvedValue(failedTask("slow-end"));
    finish();

    const terminal = sub.next(30_100 + a2aFallbackPollMs());
    await vi.advanceTimersByTimeAsync(30_100);
    expect(failStalledTask).not.toHaveBeenCalled();

    const completed = task(TaskState.TASK_STATE_COMPLETED);
    read.mockResolvedValue(completed);
    await vi.advanceTimersByTimeAsync(a2aFallbackPollMs());

    await expect(terminal).resolves.toMatchObject({
      kind: "end",
      task: completed,
    });
  });

  it("persists a failed Task when a read fault leaves it non-terminal through the poll", async () => {
    vi.useFakeTimers();
    const { fail, sub } = startProducer("stalled");
    vi.mocked(readTaskAfresh).mockResolvedValue(workingTask("stalled"));
    vi.mocked(failStalledTask).mockResolvedValue(failedTask("stalled"));
    fail(new Error("read reset"));

    const terminal = sub.next(undefined);
    await vi.advanceTimersByTimeAsync(30_100);

    await expect(terminal).resolves.toMatchObject({
      kind: "end",
      task: { status: { state: TaskState.TASK_STATE_FAILED } },
    });
    expect(failStalledTask).toHaveBeenCalledTimes(1);
    // why: the persisted Task carries no internal cause; the raw error must not leak to the client
    const wire = JSON.stringify(await terminal);
    expect(wire).not.toContain("read reset");
  });

  it("keeps reading after one malformed chunk and still delivers the later reply", async () => {
    const { sendRaw, send, finish, next } = startProducer("bad-then-good");
    vi.mocked(readTaskAfresh).mockResolvedValue(failedTask("bad-then-good"));
    sendRaw("data: {not valid json\n\n");
    send({ type: "text-delta", id: "t1", delta: "kept" });
    finish();

    await expect(next()).resolves.toMatchObject({
      kind: "delta",
      text: "kept",
    });
    await expect(next()).resolves.toMatchObject({ kind: "end" });
  });

  it("publishes the authoritative failed Task end after a read failure without leaking the raw error", async () => {
    const { fail, next } = startProducer("read-failed");
    vi.mocked(readTaskAfresh).mockResolvedValue(failedTask("read-failed"));
    fail(new Error("Zod parse detail: internal schema mismatch"));

    const event = await next();
    expect(event).toMatchObject({
      kind: "end",
      task: { status: { state: TaskState.TASK_STATE_FAILED } },
    });
    expect(JSON.stringify(event)).not.toContain("Zod parse detail");
  });

  it("publishes the authoritative Task end after a malformed chunk", async () => {
    const { sendRaw, finish, next } = startProducer("bad-chunk");
    vi.mocked(readTaskAfresh).mockResolvedValue(failedTask("bad-chunk"));
    sendRaw("data: {not valid json\n\n");
    finish();

    await expect(next()).resolves.toMatchObject({
      kind: "end",
      task: { status: { state: TaskState.TASK_STATE_FAILED } },
    });
  });

  it("uses the authoritative task end when it becomes terminal on a re-read", async () => {
    const { fail, next } = startProducer("read-race");
    const working: Task = {
      id: "read-race",
      contextId: "context",
      status: {
        state: TaskState.TASK_STATE_WORKING,
        timestamp: workingAt,
        message: undefined,
      },
      artifacts: [],
      history: [],
      metadata: undefined,
    };
    const cancelled: Task = {
      id: "read-race",
      contextId: "context",
      status: {
        state: TaskState.TASK_STATE_CANCELED,
        timestamp: workingAt,
        message: undefined,
      },
      artifacts: [],
      history: [],
      metadata: undefined,
    };
    vi.mocked(readTaskAfresh)
      .mockResolvedValueOnce(working)
      .mockResolvedValueOnce(cancelled);
    fail(new Error("read reset"));

    await expect(next()).resolves.toMatchObject({
      kind: "end",
      task: { status: { state: TaskState.TASK_STATE_CANCELED } },
    });
  });

  it("does not label an abort-driven read rejection as a synthetic failure", async () => {
    const { fail, next } = startProducer("read-aborted");
    const cancelled: Task = {
      id: "read-aborted",
      contextId: "context",
      status: {
        state: TaskState.TASK_STATE_CANCELED,
        timestamp: workingAt,
        message: undefined,
      },
      artifacts: [],
      history: [],
      metadata: undefined,
    };
    vi.mocked(readTaskAfresh).mockResolvedValue(cancelled);
    const abort = new Error("The operation was aborted");
    abort.name = "AbortError";
    fail(abort);

    await expect(next()).resolves.toMatchObject({
      kind: "end",
      task: { status: { state: TaskState.TASK_STATE_CANCELED } },
    });
  });
});

describe("progressOf", () => {
  it("names an unannounced tool call and omits its input", () => {
    const announced = new Set<string>();
    const available = {
      type: "tool-input-available",
      toolCallId: "call-1",
      toolName: "acme__createIssue",
      input: { secret: "x" },
    } as const;

    expect(progressOf(available, announced)).toEqual({
      text: "Using Acme create issue…",
      toolCallId: "call-1",
    });
    expect(announced.size).toBe(0);
    announced.add("call-1");
    expect(progressOf(available, announced)).toBeUndefined();
    expect(
      progressOf(
        {
          type: "tool-input-available",
          toolCallId: "call-2",
          toolName: "web_search",
          input: {},
        },
        announced,
      ),
    ).toEqual({ text: "Using Web search…", toolCallId: "call-2" });
  });

  it("prefers a tool's title, says thinking for reasoning, and nothing for text", () => {
    const announced = new Set<string>();
    expect(
      progressOf(
        {
          type: "tool-input-start",
          toolCallId: "c",
          toolName: "x",
          title: "Look up order",
        },
        announced,
      ),
    ).toEqual({ text: "Using Look up order…", toolCallId: "c" });
    expect(
      progressOf({ type: "reasoning-start", id: "reasoning" }, announced),
    ).toEqual({ text: "Thinking…" });
    expect(
      progressOf({ type: "text-delta", id: "text", delta: "Hi" }, announced),
    ).toBeUndefined();
  });
});

const twoInstances = (drop: (payload: string) => boolean = () => false) => {
  const sent: string[] = [];
  const elsewhere = new A2aTaskEventBus({
    instanceId: "b",
    send: () => Promise.resolve(),
  });
  const here = new A2aTaskEventBus({
    instanceId: "a",
    send: (payload) => {
      sent.push(payload);
      if (!drop(payload)) elsewhere.receive(payload);
      // why: Postgres delivers a NOTIFY to its sender's own listener too
      here.receive(payload);
      return Promise.resolve();
    },
  });
  return { here, elsewhere, sent };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const delta = (offset: number, text: string) => ({
  kind: "delta" as const,
  artifactId: "reply-1",
  offset,
  text,
});

describe("A2aTaskEventBus", () => {
  it("hands every stream on the Task, on either instance, the same events in order", async () => {
    const { here, elsewhere } = twoInstances();
    const local = here.subscribe("task-1");
    const remote = elsewhere.subscribe("task-1");
    const publisher = here.produce("task-1");

    publisher.publish(delta(0, "Hello "));
    publisher.publish(delta(6, "there"));
    publisher.publish({ kind: "end" });
    await settle();

    const drain = async (sub: typeof local) => {
      const events = [];
      for (let e = await sub.next(0); e; e = await sub.next(0)) events.push(e);
      return events;
    };
    const heardHere = await drain(local);
    expect(heardHere.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(await drain(remote)).toEqual(heardHere);
  });

  it("sends a stream joining mid-reply on another instance the reply so far", async () => {
    const { here, elsewhere } = twoInstances();
    const publisher = here.produce("task-1");
    publisher.publish(delta(0, "Hello "));
    publisher.publish(delta(6, "there"));
    await settle();

    const late = elsewhere.subscribe("task-1");

    expect(late.catchUp).toEqual({
      artifactId: "reply-1",
      text: "Hello there",
    });
    expect(late.replyFrom).toBe(11);
  });

  it("follows no more of the reply on an instance that missed a piece of it", async () => {
    const { here, elsewhere } = twoInstances((payload) =>
      payload.includes('"seq":2'),
    );
    const publisher = here.produce("task-1");
    publisher.publish(delta(0, "Hello "));
    publisher.publish(delta(6, "there"));
    publisher.publish(delta(11, "!"));
    await settle();

    const late = elsewhere.subscribe("task-1");

    expect(late.catchUp).toBeUndefined();
    expect(late.replyFrom).toBeNull();
  });

  it("says nothing of the reply's start to a stream joining after it was missed", () => {
    const { elsewhere } = twoInstances();
    elsewhere.receive(
      JSON.stringify({
        instanceId: "a",
        taskId: "task-1",
        event: { ...delta(6, "there"), seq: 2 },
      }),
    );

    expect(elsewhere.subscribe("task-1").replyFrom).toBeNull();
  });

  it("lets a stream know when its producer stops without an end", async () => {
    const { here } = twoInstances();
    const publisher = here.produce("task-1");
    const sub = here.subscribe("task-1");
    expect(sub.produced).toBe(true);

    const waiting = sub.next(undefined);
    publisher.stop();

    expect(await waiting).toBeUndefined();
    expect(sub.produced).toBe(false);
  });

  it("stops waiting when the client hangs up", async () => {
    const { here } = twoInstances();
    here.produce("task-1");
    const sub = here.subscribe("task-1");
    const hangUp = new AbortController();

    const waiting = sub.next(undefined, hangUp.signal);
    hangUp.abort();

    expect(await waiting).toBeUndefined();
  });
});
