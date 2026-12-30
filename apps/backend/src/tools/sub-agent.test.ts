import { describe, expect, it, vi } from "vitest";
import type { ToolExecutionOptions } from "ai";
import type { JSONObject } from "@ai-sdk/provider";
import type { SubAgentActivity } from "@platypus/schemas";
import {
  delegatingRun,
  waitingDelegation,
} from "../runs/delegation.test-fixtures.ts";
import type { Delegation } from "../runs/types.ts";
import { SUB_AGENT_ADDED_NOTE } from "../services/task-result.ts";
import { capModelToolResults } from "../services/tool-result.ts";
import {
  COLLIDING_SUB_AGENT_NAME_REASON,
  createDelegateTool,
  createDelegateTools,
  SUB_AGENT_STOPPED_NOTE,
  SUB_AGENT_TRUNCATION_NOTE,
} from "./sub-agent.ts";
import { DELEGATE_TOOL_NAME } from "./turn-tool-names.ts";

const RESEARCH = { id: "sa-1", name: "Research Agent" };
const CODER = { id: "sa-2", name: "Coder" };

const toolFor = (budget?: number) =>
  createDelegateTool(
    [RESEARCH],
    waitingDelegation().delegation,
    delegatingRun,
    undefined,
    budget,
  );

const run = async (
  tool: unknown,
  subAgent: string,
  task = "Do something",
  sessionId?: string,
) => {
  const { execute } = tool as {
    execute: (
      input: { subAgent: string; task: string; sessionId?: string },
      options: ToolExecutionOptions<unknown>,
    ) => AsyncGenerator<SubAgentActivity>;
  };
  for await (const _ of execute(
    { subAgent, task, sessionId },
    { toolCallId: "tc1", messages: [], context: {} },
  ))
    void _;
};

const modelText = (
  tool: ReturnType<typeof createDelegateTool>,
  output: SubAgentActivity,
): string =>
  (
    tool.toModelOutput!({
      toolCallId: "tc1",
      input: { subAgent: "Research Agent", task: "Audit the board" },
      output,
    }) as { value: string }
  ).value;

describe("the delegation Tool's target", () => {
  const twoTargets = (
    refusals?: Map<string, { name: string; reason: string }>,
  ) => {
    const { asked, delegation } = waitingDelegation();
    return {
      asked,
      tool: createDelegateTool(
        refusals ? [RESEARCH] : [RESEARCH, CODER],
        delegation,
        delegatingRun,
        refusals,
      ),
    };
  };

  it.each(["Coder", "  coder "])("is the Sub-Agent named %j", async (name) => {
    const { asked, tool } = twoTargets();
    await run(tool, name, "Write a parser");
    expect(asked).toEqual([{ agentId: "sa-2", text: "Write a parser" }]);
  });

  it.each([
    [" s-1 ", { continues: "s-1" }],
    ["  ", {}],
  ])("is asked to continue the Session given as %j", async (given, asks) => {
    const { asked, tool } = twoTargets();
    await run(tool, "Coder", "More", given);
    expect(asked).toEqual([{ agentId: "sa-2", text: "More", ...asks }]);
  });

  it("must be known, and the refusal lists those that are", async () => {
    const { asked, tool } = twoTargets();
    await expect(run(tool, "Nobody")).rejects.toThrow(
      /Unknown sub-agent "Nobody"\. The sub-agents you can delegate to are: "Research Agent", "Coder"\./,
    );
    expect(asked).toEqual([]);
  });

  it("is refused with its recorded reason when it is unavailable", async () => {
    const { asked, tool } = twoTargets(
      new Map([
        ["coder", { name: "Coder", reason: "Model 'gpt-9' not found" }],
      ]),
    );
    await expect(run(tool, "Coder")).rejects.toThrow(
      /Sub-agent "Coder" is unavailable this turn: Model 'gpt-9' not found\. Do not retry it\. The sub-agents you can delegate to are: "Research Agent"\./,
    );
    expect(asked).toEqual([]);
  });

  it("is listed where the description sends the model", () => {
    expect(twoTargets().tool.description).toContain(
      "Sub-Agents section of your instructions",
    );
  });
});

describe("what the delegation Tool tells the parent model", () => {
  it("keeps the original error as the cause of a shortened one", async () => {
    const delegation: Delegation = {
      waits: true,
      start: () => Promise.reject(new Error(`${"e".repeat(200)}ERR_END`)),
    };
    const tool = createDelegateTool(
      [RESEARCH],
      delegation,
      delegatingRun,
      undefined,
      100,
    );
    const error = await run(tool, "Research Agent").then(
      () => undefined,
      (thrown: unknown) => thrown as Error,
    );
    expect(error?.message.length).toBeLessThanOrEqual(100);
    expect(error?.message).toContain("[truncated: Sub-Agent error;");
    expect((error?.cause as Error).message).toContain("ERR_END");
  });

  it("is only the cutoff note when a cut-short answer has no text", () => {
    expect(
      modelText(toolFor(), {
        entries: [],
        text: "",
        truncatedByTokenLimit: true,
      }),
    ).toBe(SUB_AGENT_TRUNCATION_NOTE);
  });

  it("keeps the stopped note when the text is shortened", () => {
    const value = modelText(toolFor(300), {
      entries: [],
      text: `${"x".repeat(1_000)}TAIL`,
      stoppedByUser: true,
    });
    expect(value.length).toBeLessThanOrEqual(300);
    expect(value).toContain(SUB_AGENT_STOPPED_NOTE);
    expect(value).not.toContain("TAIL");
  });

  it("caps a completed delegate response to the parent model's budget", () => {
    const tool = toolFor(120);
    const result = modelText(tool, {
      entries: [],
      text: `${"x".repeat(200)}DELEGATE_END`,
    });

    expect(result.length).toBeLessThanOrEqual(120);
    expect(result).toMatch(
      /\[truncated: Sub-Agent result; kept \d+ of 212 characters\]/,
    );
    expect(result).not.toContain("DELEGATE_END");
  });
  it("extracts text from activity output", () => {
    const tool = toolFor();
    const result = tool.toModelOutput!({
      toolCallId: "tc1",
      input: { subAgent: "Research Agent", task: "test" },
      output: { entries: [], text: "Final answer" },
    });
    expect(result).toEqual({ type: "text", value: "Final answer" });
  });

  it("returns fallback when output has no text", () => {
    const tool = toolFor();
    const result = tool.toModelOutput!({
      toolCallId: "tc1",
      input: { subAgent: "Research Agent", task: "test" },
      output: { entries: [] },
    });
    expect(result).toEqual({ type: "text", value: "Task completed." });
  });

  it("returns fallback when output is null", () => {
    const tool = toolFor();
    const result = tool.toModelOutput!({
      toolCallId: "tc1",
      input: { subAgent: "Research Agent", task: "test" },
      output: null as unknown as SubAgentActivity,
    });
    expect(result).toEqual({ type: "text", value: "Task completed." });
  });

  it("reshapes a replayed delegate SubAgentActivity JSON output via capModelToolResults", async () => {
    const [capped] = await capModelToolResults(
      [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "tc-replay",
              toolName: DELEGATE_TOOL_NAME,
              output: {
                type: "json",
                value: {
                  entries: [{ type: "generating", status: "completed" }],
                  text: `${"a".repeat(200)}REPLAY_END`,
                  truncatedByTokenLimit: true,
                },
              },
            },
          ],
        },
      ],
      120,
    );
    if (capped.role !== "tool") throw new Error("expected tool message");
    const part = capped.content[0];
    if (part.type !== "tool-result" || part.output.type !== "json")
      throw new Error("expected json tool result");
    const value = part.output.value as {
      text: string;
      entries?: unknown;
      truncatedByTokenLimit?: boolean;
      _truncation?: string;
    };
    expect(value.entries).toBeUndefined();
    expect(value.truncatedByTokenLimit).toBe(true);
    expect(JSON.stringify(value).length).toBeLessThanOrEqual(120);
    expect(value._truncation).toBe("[truncated: Sub-Agent result]");
    expect(value.text).toMatch(/^```\na+\n```$/);
    expect(value.text).not.toContain("REPLAY_END");
  });
  it("reshapes a replayed stopped result so later Turns still tell the model", async () => {
    const [capped] = await capModelToolResults(
      [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "tc-replay",
              toolName: DELEGATE_TOOL_NAME,
              output: {
                type: "json",
                value: {
                  entries: [],
                  text: `${"a".repeat(1_000)}REPLAY_END`,
                  stoppedByUser: true,
                },
              },
            },
          ],
        },
      ],
      500,
    );
    if (capped.role !== "tool") throw new Error("expected tool message");
    const part = capped.content[0];
    if (part.type !== "tool-result" || part.output.type !== "json")
      throw new Error("expected json tool result");
    const value = part.output.value as {
      text: string;
      note?: string;
      entries?: unknown;
      stoppedByUser?: boolean;
    };
    expect(value.entries).toBeUndefined();
    expect(value.stoppedByUser).toBe(true);
    expect(value.note).toBe(SUB_AGENT_STOPPED_NOTE);
    expect(value.text).not.toContain("REPLAY_END");
    expect(JSON.stringify(capped).length).toBeLessThan(900);
  });

  it("keeps the stopped note when nothing was written and omits text", async () => {
    const [capped] = await capModelToolResults(
      [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "tc-replay-empty",
              toolName: DELEGATE_TOOL_NAME,
              output: {
                type: "json",
                value: { entries: [], stoppedByUser: true },
              },
            },
          ],
        },
      ],
      500,
    );
    if (capped.role !== "tool") throw new Error("expected tool message");
    const part = capped.content[0];
    if (part.type !== "tool-result" || part.output.type !== "json")
      throw new Error("expected json tool result");
    const value = part.output.value as {
      text?: string;
      note?: string;
      stoppedByUser?: boolean;
    };
    expect(value.stoppedByUser).toBe(true);
    expect(value.note).toBe(SUB_AGENT_STOPPED_NOTE);
    expect(value).not.toHaveProperty("text");
  });

  const replayed = async (value: Record<string, unknown>) => {
    const [capped] = await capModelToolResults(
      [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "tc-replay",
              toolName: DELEGATE_TOOL_NAME,
              output: { type: "json", value: value as JSONObject },
            },
          ],
        },
      ],
      500,
    );
    const part = capped.role === "tool" ? capped.content[0] : undefined;
    if (part?.type !== "tool-result" || part.output.type !== "json")
      throw new Error("expected json tool result");
    return part.output.value;
  };

  const LONG = `${"x".repeat(1_000)}TAIL`;

  it.each([
    { started: true },
    { text: LONG },
    { text: LONG, failed: true },
    { text: LONG, stoppedByUser: true },
    { text: LONG, stoppedAtStepLimit: true },
  ])(
    "gives the Session id at once and on later Turns, however short the text is cut: %#",
    async (end) => {
      const output = {
        entries: [],
        agentSessionId: "session-of-task",
        ...end,
      } as SubAgentActivity;
      const now = modelText(toolFor(500), output);
      expect(now).toContain("session-of-task");
      expect(now.length).toBeLessThanOrEqual(500);

      const later = await replayed(output);
      expect(later).toMatchObject({ agentSessionId: "session-of-task" });
      expect(JSON.stringify(now) + JSON.stringify(later)).not.toContain("TAIL");
      if ("failed" in end) expect(later).toMatchObject({ failed: true });
    },
  );

  it.each([
    [
      { started: true, requestId: "msg-secret" },
      SUB_AGENT_ADDED_NOTE,
      { started: true, addedToRunningTask: true },
    ],
    [
      { covered: true },
      "covers this one too",
      { text: expect.stringContaining("covers this one too") as string },
    ],
    [
      { notDone: true },
      "Not done",
      { text: expect.stringContaining("Not done") as string },
    ],
  ])(
    "says what a request to a working Sub-Agent came to, at once and on later Turns: %#",
    async (end, now, later) => {
      const output = {
        entries: [],
        agentSessionId: "session-of-task",
        ...end,
      } as SubAgentActivity;
      const said = modelText(toolFor(1_000), output);
      expect(said).toContain(now);
      expect(said).toContain("session-of-task");
      const replay = await replayed(output);
      expect(replay).toMatchObject({
        agentSessionId: "session-of-task",
        ...later,
      });
      expect(said + JSON.stringify(replay)).not.toContain("msg-secret");
    },
  );

  it("keeps the note in a replayed stopped result whose text escapes heavily", async () => {
    const [capped] = await capModelToolResults(
      [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "tc-escaped",
              toolName: DELEGATE_TOOL_NAME,
              output: {
                type: "json",
                value: {
                  entries: [],
                  text: `"\\${"\n"}`.repeat(400) + "ESCAPED_END",
                  stoppedByUser: true,
                },
              },
            },
          ],
        },
      ],
      320,
    );
    if (capped.role !== "tool") throw new Error("expected tool message");
    const part = capped.content[0];
    if (part.type !== "tool-result" || part.output.type !== "json")
      throw new Error("expected json tool result");
    const value = part.output.value as {
      text: string;
      note?: string;
      stoppedByUser?: boolean;
    };
    expect(value.stoppedByUser).toBe(true);
    expect(value.note).toBe(SUB_AGENT_STOPPED_NOTE);
    expect(value.text).not.toContain("ESCAPED_END");
    expect(JSON.stringify(value).length).toBeLessThanOrEqual(320);
  });
});

describe("createDelegateTools", () => {
  const usable = () => Promise.resolve();
  const build = (
    subAgents: Parameters<typeof createDelegateTools>[0],
    assertUsable: () => Promise<unknown> = usable,
    unavailable: Parameters<typeof createDelegateTools>[4] = [],
  ) =>
    createDelegateTools(
      subAgents,
      assertUsable,
      waitingDelegation().delegation,
      delegatingRun,
      unavailable,
    );

  it("declares no Tool and no catalogue when there are no Sub-Agents", async () => {
    expect(await build([])).toEqual({ tools: {}, catalogue: [], failures: [] });
  });

  it("declares exactly one Tool however many Sub-Agents there are", async () => {
    const result = await build([
      { id: "sa-1", name: "Research", description: "Looks things up" },
      { id: "sa-2", name: "Coder", description: "" },
      { id: "sa-3", name: "Reviewer" },
    ]);
    expect(Object.keys(result.tools)).toEqual([DELEGATE_TOOL_NAME]);
    expect(result.catalogue).toEqual([
      { name: "Research", description: "Looks things up" },
      { name: "Coder", description: undefined },
      { name: "Reviewer", description: undefined },
    ]);
  });

  it("reports a Sub-Agent that can't be used, and keeps the others", async () => {
    const result = await build(
      [
        { id: "sa-1", name: "Failing" },
        { id: "sa-2", name: "Working" },
      ],
      vi
        .fn()
        .mockRejectedValueOnce(new Error("Model not found"))
        .mockResolvedValueOnce(undefined),
    );
    expect(result.catalogue).toEqual([
      { name: "Working", description: undefined },
    ]);
    expect(result.failures).toEqual([
      { id: "sa-1", name: "Failing", reason: "Model not found" },
    ]);
    await expect(run(result.tools.delegate, "Failing")).rejects.toThrow(
      /is unavailable this turn: Model not found/,
    );
  });

  it("drops every Sub-Agent in a name collision rather than picking a winner", async () => {
    const result = await build([
      { id: "sa-1", name: "Helper" },
      { id: "sa-2", name: "helper " },
      { id: "sa-3", name: "Coder" },
    ]);
    expect(result.catalogue).toEqual([
      { name: "Coder", description: undefined },
    ]);
    expect(result.failures).toEqual([
      { id: "sa-1", name: "Helper", reason: COLLIDING_SUB_AGENT_NAME_REASON },
      { id: "sa-2", name: "helper ", reason: COLLIDING_SUB_AGENT_NAME_REASON },
    ]);
    await expect(run(result.tools.delegate, "Helper")).rejects.toThrow(
      /another sub-agent assigned to this agent has the same name/,
    );
  });

  it("declares no Tool when every Sub-Agent failed", async () => {
    const result = await build([{ id: "sa-1", name: "Failing" }], () =>
      Promise.reject(new Error("Model not found")),
    );
    expect(result.tools).toEqual({});
    expect(result.catalogue).toEqual([]);
    expect(result.failures).toHaveLength(1);
  });

  it("refuses a Sub-Agent the caller already reported as unavailable, by id", async () => {
    const gone = { id: "sub-gone", reason: "not available in this workspace" };
    const result = await build([{ id: "sa-1", name: "Working" }], usable, [
      gone,
    ]);
    expect(result.failures).toEqual([gone]);
    await expect(run(result.tools.delegate, "sub-gone")).rejects.toThrow(
      /Sub-agent "sub-gone" is unavailable this turn: not available in this workspace/,
    );
  });
});
