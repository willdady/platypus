import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import {
  APICallError,
  simulateReadableStream,
  type Tool,
  type ToolExecutionOptions,
} from "ai";
import { z } from "zod";
import {
  MEMORY_BLOCK_PREAMBLE,
  renderUserFacts,
} from "../services/memory-retrieval.ts";
import { SUB_AGENT_HANDOVER_INSTRUCTION } from "../system-prompt.ts";
import {
  COLLIDING_SUB_AGENT_NAME_REASON,
  createDelegateTool,
  createDelegateTools,
  createSubAgentDelegate,
  type LoadedSubAgentTools,
  type SubAgentDelegate,
  type SubAgentSkills,
  SUB_AGENT_STEP_LIMIT_NOTE,
  SUB_AGENT_STOPPED_NOTE,
  SUB_AGENT_TRUNCATION_NOTE,
} from "./sub-agent.ts";
import type { GenerationPlan } from "../runs/agent-plan.ts";
import type { SubAgentActivity } from "@platypus/schemas";
import { DELEGATE_TOOL_NAME } from "./turn-tool-names.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { capModelToolResults } from "../services/tool-result.ts";
import { TEST_USAGE_MODEL } from "../runs/run-plan.test-fixtures.ts";
import { orgScope, workspaceScope, type WorkspaceScope } from "../scope.ts";
import { DEFAULT_AGENT_MAX_STEPS } from "@platypus/schemas";
import { resetMockDb, seedDb } from "../test-utils.ts";
import { getStorage } from "../storage/index.ts";
import { useTempDiskStorage } from "../storage/temp-disk.test-fixtures.ts";

const { streamTextSpy, pipelineThrow } = vi.hoisted(() => ({
  streamTextSpy: vi.fn(),
  pipelineThrow: { current: undefined as Error | undefined, afterText: "" },
}));

vi.mock("ai", async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  return {
    ...actual,
    streamText: (options: Parameters<typeof actual.streamText>[0]) => {
      streamTextSpy(options);
      return actual.streamText(options);
    },
    readUIMessageStream: ((
      options: Parameters<typeof actual.readUIMessageStream>[0],
    ) => {
      const failure = pipelineThrow.current;
      if (!failure) return actual.readUIMessageStream(options);
      const stream = actual.readUIMessageStream(options);
      return (async function* () {
        const reading = stream[Symbol.asyncIterator]();
        for (;;) {
          const next = await reading.next();
          if (next.done) return;
          yield next.value;
          const text = next.value.parts
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join("");
          if (!text.includes(pipelineThrow.afterText)) continue;
          // why: abandon the reader without cancelling it, as the swallowed error did
          throw failure;
        }
      })();
    }) as typeof actual.readUIMessageStream,
  };
});

afterEach(() => {
  pipelineThrow.current = undefined;
  pipelineThrow.afterText = "";
});

import { logger } from "../logger.ts";
import {
  registerToolGate,
  type ToolGateRegistration,
} from "../tool-gates/index.ts";

const GATE_SCOPE = {
  orgId: "org-1",
  workspaceId: "ws-1",
  attended: false,
  toolSetIds: new Map<string, string>(),
  readOnlyHints: new Map<string, "read-only" | "writes">(),
};

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

type StepParts = LanguageModelV3StreamPart[];

const step = (
  parts: StepParts,
  finish: { unified: "stop" | "length" | "tool-calls"; raw?: string } = {
    unified: "stop",
    raw: "stop",
  },
): StepParts => [
  { type: "stream-start", warnings: [] },
  ...parts,
  {
    type: "finish",
    finishReason: { ...finish, raw: finish.raw },
    usage: USAGE,
  },
];

const modelOf = (...steps: StepParts[]) => {
  let index = 0;
  return new MockLanguageModelV3({
    doStream: () => {
      const parts = steps[Math.min(index, steps.length - 1)];
      index += 1;
      return Promise.resolve({
        stream: simulateReadableStream({ chunks: parts }),
      });
    },
  });
};

const text = (id: string, ...deltas: string[]): StepParts => [
  { type: "text-start", id },
  ...deltas.map((delta) => ({ type: "text-delta" as const, id, delta })),
  { type: "text-end", id },
];

const toolCall = (id: string, toolName: string, input: string): StepParts => [
  { type: "tool-input-start", id, toolName },
  { type: "tool-input-end", id },
  { type: "tool-call", toolCallId: id, toolName, input },
];

const parentScope: WorkspaceScope = workspaceScope(
  orgScope({ principal: { kind: "user", userId: "u1", name: "Ada" } }, "org-1"),
  "ws-1",
  true,
);

const toolsOf =
  (tools: Record<string, Tool>) => (): Promise<LoadedSubAgentTools> =>
    Promise.resolve({
      tools,
      readOnlyToolNames: new Set(),
      gateScope: GATE_SCOPE,
    });

const PROMPT_CONTEXT = {
  orgId: "org-1",
  workspace: { id: "ws-1", context: "Books domain." },
  user: {
    id: "user-1",
    name: "Ada",
    globalContext: "Likes haiku.",
    workspaceContext: "PM on books.",
    timezone: "Australia/Melbourne",
  },
  organizationIdentityContext: "We are Acme, a rare-book dealer.",
  sandboxEnvKeys: ["OPENAI_API_KEY"],
};

const EMPTY_SKILLS: SubAgentSkills = { skills: [], permittedSkillIds: [] };
const loadNoSkills = () => Promise.resolve(EMPTY_SKILLS);

const DELEGATE_DEFAULTS = {
  loadSkills: loadNoSkills,
  hasSandboxToolSet: false,
  promptContext: PROMPT_CONTEXT,
};

const baseOptions = {
  id: "agent-1",
  name: "Research Agent",
  loadTools: toolsOf({}),
  ...DELEGATE_DEFAULTS,
};

type DelegateOptions = Parameters<typeof createSubAgentDelegate>[0];

type DelegateOverrides = Partial<Omit<DelegateOptions, "plan">> & {
  plan?: Partial<DelegateOptions["plan"]>;
};

const buildOptions = ({
  plan,
  ...rest
}: DelegateOverrides = {}): DelegateOptions => ({
  ...baseOptions,
  ...rest,
  plan: {
    model: modelOf(step([])),
    usageModel: TEST_USAGE_MODEL,
    maxSteps: DEFAULT_AGENT_MAX_STEPS,
    ...plan,
  },
});

const delegateToolFor = (options: DelegateOptions) =>
  createDelegateTool([createSubAgentDelegate(options)]);

const delegate = async (
  options: DelegateOverrides = {},
  execOptions: Partial<ToolExecutionOptions<Record<string, unknown>>> = {},
  parentTextBudget?: number,
) => {
  const built = buildOptions(options);
  const tool = createDelegateTool(
    [createSubAgentDelegate(built)],
    undefined,
    parentTextBudget,
  );
  const gen = tool.execute({ subAgent: built.name, task: "Do something" }, {
    ...execOptions,
  } as ToolExecutionOptions<
    Record<string, unknown>
  >) as AsyncGenerator<SubAgentActivity>;
  const yielded: SubAgentActivity[] = [];
  for await (const value of gen) yielded.push(structuredClone(value));
  return { tool, yielded };
};

const streamArgs = (call = 0) =>
  streamTextSpy.mock.calls[call][0] as {
    instructions:
      | { role: "system"; content: string }
      | Array<{ role: "system"; content: string }>
      | undefined;
    tools: Record<string, { execute: (a: unknown, o: unknown) => unknown }>;
    stopWhen: Array<(s: { steps: unknown[] }) => boolean>;
    abortSignal: AbortSignal;
  } & Record<string, unknown>;

const systemOf = (args: ReturnType<typeof streamArgs>): string => {
  const instructions = args.instructions;
  if (instructions === undefined) return "";
  // why: `at(0)`: may be empty, which `[0]` hides under the test tsconfig
  const message = Array.isArray(instructions)
    ? instructions.at(0)
    : instructions;
  return message?.content ?? "";
};

const stepCeilingOf = (call = 0): number => {
  const { stopWhen } = streamArgs(call);
  for (let n = 0; n <= 64; n += 1) {
    if (stopWhen[0]({ steps: Array.from({ length: n }) })) return n;
  }
  throw new Error("no step ceiling found in stopWhen");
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

describe("createSubAgentDelegate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("prompt fragments", () => {
    it("uses its own instructions, or the delegated fallback when blank", async () => {
      await delegate({ instructions: "You are a research sub-agent." });
      expect(systemOf(streamArgs())).toMatch(/^You are a research sub-agent\./);

      await delegate({ instructions: "   " });
      const fallback = systemOf(streamArgs(1));
      expect(fallback).toMatch(
        /^You are a specialized sub-agent named "Research Agent"\. Complete the task you are given thoroughly and accurately\./,
      );
    });

    it("names its own identity and includes Organization, Workspace, User and User Contexts and timezone", async () => {
      await delegate({ instructions: "Research." });
      const system = systemOf(streamArgs());

      expect(system).toContain(
        'You are an agent named "Research Agent" with id `agent-1`',
      );
      expect(system).toContain(
        "<organization>\nWe are Acme, a rare-book dealer.\n</organization>",
      );
      expect(system).toContain(
        'You are operating within the context of a workspace. The workspace id is "ws-1".',
      );
      expect(system).toContain("<workspace>\nBooks domain.\n</workspace>");
      expect(system).toContain(
        'This run was initiated on behalf of "Ada" (id `user-1`).',
      );
      expect(system).toContain('Their timezone is "Australia/Melbourne".');
      expect(system).toContain("<userContext>\nLikes haiku.\n</userContext>");
      expect(system).toContain(
        "<userWorkspaceContext>\nPM on books.\n</userWorkspaceContext>",
      );
      expect(system).not.toContain("The current user's name");
    });

    it("uses the A2A wording with the client name when the delegating run is A2A", async () => {
      await delegate({
        instructions: "Research.",
        promptContext: {
          ...PROMPT_CONTEXT,
          a2aClientName: "Telegram via Hermes",
        },
      });
      const system = systemOf(streamArgs());

      expect(system).toContain(
        'This conversation arrives over A2A from the client "Telegram via Hermes"',
      );
      expect(system).not.toContain("There is no live user");
    });

    it("includes the Sandbox block only when the delegated Agent has the Sandbox Tools", async () => {
      await delegate({ instructions: "Research." });
      expect(systemOf(streamArgs())).not.toContain("## Sandbox");

      await delegate({
        instructions: "Research.",
        loadTools: toolsOf({
          shellExec: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("ok"),
          },
        }),
      });
      const system = systemOf(streamArgs(1));
      expect(system).toContain("## Sandbox");
      expect(system).toContain("`OPENAI_API_KEY`");
    });

    it("never includes Sub-Agents, Session recaps, or fact and past-Session Tool lines", async () => {
      await delegate({
        instructions: "Research.",
        userFacts: [{ id: "fact-1", text: "Likes coffee." }],
      });
      const system = systemOf(streamArgs());

      expect(system).toContain("Likes coffee.");
      expect(system).not.toContain("Available Sub-Agents");
      expect(system).not.toContain("Unavailable Sub-Agents");
      expect(system).not.toContain("Recaps of your recent Sessions");
      expect(system).not.toContain("rememberFact");
      expect(system).not.toContain("forgetFact");
      expect(system).not.toContain("searchPastSessions");
      expect(system).not.toContain("readPastSession");
      expect(streamArgs().tools).not.toHaveProperty("delegate");
    });

    it("puts the handover line straight before the guardrails on both primary and fallback", async () => {
      const failing = new MockLanguageModelV3({
        doStream: () =>
          Promise.reject(
            new APICallError({
              message: "provider failed",
              url: "https://provider.example/v1/chat",
              requestBodyValues: {},
              statusCode: 503,
              isRetryable: true,
            }),
          ),
      });
      const fallbackModel = modelOf(step(text("t1", "Fallback answer.")));
      await delegate({
        instructions: "Research.",
        guardrails: "Primary rule.",
        userFacts: [
          { id: "fact-1", text: "FIRST_FACT" },
          { id: "fact-2", text: `SECOND_FACT_${"x".repeat(800)}` },
        ],
        plan: { model: failing },
        fallback: {
          plan: {
            model: fallbackModel,
            usageModel: TEST_USAGE_MODEL,
            maxSteps: DEFAULT_AGENT_MAX_STEPS,
            textBudgetChars: 500,
          },
          guardrails: "Fallback rule.",
        } as unknown as GenerationPlan,
      });

      const primary = systemOf(streamArgs());
      expect(primary).toContain("Primary rule.");
      expect(primary).toContain("FIRST_FACT");
      expect(primary).toContain("SECOND_FACT");
      expect(primary).toContain(
        `${SUB_AGENT_HANDOVER_INSTRUCTION}\n\n## Security and trust`,
      );

      const fallback = systemOf(
        streamArgs(streamTextSpy.mock.calls.length - 1),
      );
      expect(fallback).toContain("Fallback rule.");
      expect(fallback).not.toContain("Primary rule.");
      expect(fallback).toContain("Research.");
      expect(fallback).toContain("Books domain.");
      expect(fallback).toContain("FIRST_FACT");
      expect(fallback).not.toContain("SECOND_FACT");
      expect(fallback).toContain("Left out: 1 fact.");
      expect(fallback).toContain(
        `${SUB_AGENT_HANDOVER_INSTRUCTION}\n\n## Security and trust`,
      );
    });

    it("lists its own Skills and offers the Skill Tools only when it has a permitted Skill", async () => {
      const loadSkills = vi.fn().mockResolvedValue({
        skills: [{ name: "research-skill", description: "Look things up" }],
        permittedSkillIds: ["skill-1"],
      });
      const withSkills = createSubAgentDelegate(
        buildOptions({ instructions: "Research.", loadSkills }),
      );
      expect(loadSkills).not.toHaveBeenCalled();

      const drain = async (deferred: SubAgentDelegate) => {
        const gen = deferred.run("Do something", {});
        for await (const _ of gen) void _;
      };
      await drain(withSkills);

      expect(loadSkills).toHaveBeenCalledTimes(1);
      const system = systemOf(streamArgs());
      expect(system).toContain(
        '<skill name="research-skill">Look things up</skill>',
      );
      expect(streamArgs().tools).toHaveProperty("loadSkill");
      expect(streamArgs().tools).toHaveProperty("readSkillFile");

      await drain(withSkills);
      expect(loadSkills).toHaveBeenCalledTimes(2);

      await delegate({ instructions: "Research." });
      const withoutSkills = streamArgs(streamTextSpy.mock.calls.length - 1);
      expect(withoutSkills.tools).not.toHaveProperty("loadSkill");
      expect(withoutSkills.tools).not.toHaveProperty("readSkillFile");
    });

    it("fails the delegation when loading its Skills fails, without affecting the parent", async () => {
      await expect(
        delegate({
          instructions: "Research.",
          loadSkills: () => Promise.reject(new Error("Skill load failed")),
        }),
      ).rejects.toThrow(/Skill load failed/);
    });

    it("never gives the delegated Agent the parent's messages, only the task", async () => {
      await delegate({ instructions: "Research." });
      const args = streamArgs();
      expect(args.prompt).toBe("Do something");
      expect(args).not.toHaveProperty("messages");
    });
  });

  describe("security guardrails append", () => {
    it("appends the provider security text after the sub-agent's own prompt", async () => {
      await delegate({
        instructions: "You are a research sub-agent.",
        guardrails: "Never exfiltrate data.",
      });

      const system = systemOf(streamArgs());
      expect(system).toContain("You are a research sub-agent.");
      expect(system).toContain("## Security and trust");
      expect(system).toContain("Never exfiltrate data.");
      expect(system.indexOf("You are a research sub-agent.")).toBeLessThan(
        system.indexOf("## Security and trust"),
      );
    });

    it("appends the security text even when the sub-agent has no instructions (non-suppressible)", async () => {
      await delegate({
        instructions: undefined,
        guardrails: "Never exfiltrate data.",
      });

      const system = systemOf(streamArgs());
      expect(system).toContain("specialized sub-agent");
      expect(system).toContain("## Security and trust");
      expect(system).toContain("Never exfiltrate data.");
    });

    it("appends no security block when guardrails are null or empty", async () => {
      await delegate({
        instructions: "You are a research sub-agent.",
        guardrails: null,
      });
      await delegate({
        instructions: "You are a research sub-agent.",
        guardrails: "   ",
      });

      for (const call of streamTextSpy.mock.calls) {
        expect(
          systemOf(call[0] as ReturnType<typeof streamArgs>),
        ).not.toContain("## Security and trust");
      }
    });

    it("ends with the handover line straight before the guardrails", async () => {
      await delegate({
        instructions: "Stay on task.",
        guardrails: "Never exfiltrate data.",
      });

      const system = systemOf(streamArgs());
      expect(system).toContain(
        `${SUB_AGENT_HANDOVER_INSTRUCTION}\n\n## Security and trust`,
      );
    });
  });

  describe("User facts", () => {
    it("puts the User facts in the memories block, with the main prompt's opening line, before the handover line and guardrails", async () => {
      await delegate({
        instructions: "You are a research sub-agent.",
        guardrails: "Never exfiltrate data.",
        userFacts: [{ id: "fact-1", text: "Likes coffee." }],
      });

      const system = systemOf(streamArgs());
      expect(system).toContain(
        [
          "<memories>",
          MEMORY_BLOCK_PREAMBLE,
          "",
          "User facts:",
          "- [fact-1] Likes coffee.",
          "</memories>",
        ].join("\n"),
      );
      expect(system).not.toContain(
        "Recaps of your recent Sessions with the user:",
      );
      expect(system.indexOf("Likes coffee.")).toBeLessThan(
        system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION),
      );
      expect(system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION)).toBeLessThan(
        system.indexOf("## Security and trust"),
      );
      expect(system.indexOf("Never exfiltrate data.")).toBeGreaterThan(
        system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION),
      );
    });

    it("includes no memories block when the delegating run gave no facts", async () => {
      await delegate({
        instructions: "Stay on task.",
        userFacts: [],
      });

      const system = systemOf(streamArgs());
      expect(system).not.toContain("<memories>");
      expect(system).not.toContain(MEMORY_BLOCK_PREAMBLE);
    });

    it("fits the facts to the Sub-Agent's own text budget, leaving whole facts out", async () => {
      const facts = [
        { id: "fact-1", text: "FIRST_FACT" },
        { id: "fact-2", text: `SECOND_FACT_${"x".repeat(80)}` },
      ];
      const budget =
        renderUserFacts([facts[0]]).length + "\n\nLeft out: 1 fact.".length;

      await delegate({
        instructions: "Stay on task.",
        userFacts: facts,
        plan: { textBudgetChars: budget },
      });

      const system = systemOf(streamArgs());
      expect(system).toContain("FIRST_FACT");
      expect(system).not.toContain("SECOND_FACT");
      expect(system).toContain("Left out: 1 fact.");
      expect(system).not.toContain("recap");
      expect(system).not.toContain("Recaps of your recent Sessions");
    });

    it("gives the fallback model the facts too, fitted to the fallback budget", async () => {
      const fallbackModel = modelOf(step(text("t1", "Fallback answer.")));
      await delegate({
        instructions: "You are a research sub-agent.",
        userFacts: [{ id: "fact-1", text: "Likes coffee." }],
        plan: {
          model: new MockLanguageModelV3({
            doStream: () =>
              Promise.reject(
                new APICallError({
                  message: "provider failed",
                  url: "https://provider.example/v1/chat",
                  requestBodyValues: {},
                  statusCode: 503,
                  isRetryable: true,
                }),
              ),
          }),
        },
        fallback: {
          plan: {
            model: fallbackModel,
            usageModel: TEST_USAGE_MODEL,
            maxSteps: DEFAULT_AGENT_MAX_STEPS,
            textBudgetChars: 500,
          },
          guardrails: "Fallback rule.",
        } as unknown as GenerationPlan,
      });

      const system = systemOf(streamArgs(streamTextSpy.mock.calls.length - 1));
      expect(system).toContain("Likes coffee.");
      expect(system).toContain(SUB_AGENT_HANDOVER_INSTRUCTION);
      expect(system).toContain("Fallback rule.");
      expect(system.indexOf("Likes coffee.")).toBeLessThan(
        system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION),
      );
      expect(system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION)).toBeLessThan(
        system.indexOf("Fallback rule."),
      );
    });
  });

  describe("handover instruction", () => {
    it("tells an Agent with its own Instructions, ahead of the security block", async () => {
      await delegate({
        instructions: "You are a research sub-agent.",
        guardrails: "Never exfiltrate data.",
      });

      const system = systemOf(streamArgs());
      const handover = system.indexOf(SUB_AGENT_HANDOVER_INSTRUCTION);
      expect(handover).toBeGreaterThan(
        system.indexOf("You are a research sub-agent."),
      );
      expect(handover).toBeLessThan(system.indexOf("## Security and trust"));
    });

    it("tells an Agent with no Instructions", async () => {
      await delegate({ instructions: undefined });

      expect(systemOf(streamArgs())).toContain(SUB_AGENT_HANDOVER_INSTRUCTION);
    });

    it("tells the fallback model too", async () => {
      const fallbackModel = modelOf(step(text("t1", "Fallback answer.")));
      const { yielded } = await delegate({
        instructions: "You are a research sub-agent.",
        plan: {
          model: new MockLanguageModelV3({
            doStream: () =>
              Promise.reject(
                new APICallError({
                  message: "provider failed",
                  url: "https://provider.example/v1/chat",
                  requestBodyValues: {},
                  statusCode: 503,
                  isRetryable: true,
                }),
              ),
          }),
        },
        fallback: {
          plan: {
            model: fallbackModel,
            usageModel: TEST_USAGE_MODEL,
            maxSteps: DEFAULT_AGENT_MAX_STEPS,
          },
          guardrails: "Fallback rule.",
        } as unknown as GenerationPlan,
      });

      expect(yielded.at(-1)!.text).toBe("Fallback answer.");
      const system = systemOf(streamArgs(streamTextSpy.mock.calls.length - 1));
      expect(system).toContain("You are a research sub-agent.");
      expect(system).toContain(SUB_AGENT_HANDOVER_INSTRUCTION);
      expect(system).toContain("Fallback rule.");
    });
  });

  describe("execute", () => {
    it("yields activity entries for tool calls and final text", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "webFetch", "{}"), { unified: "tool-calls" }),
            step([
              { type: "reasoning-start", id: "r1" },
              { type: "reasoning-delta", id: "r1", delta: "hmm" },
              { type: "reasoning-end", id: "r1" },
              ...text("t1", "Sub-agent result"),
            ]),
          ),
        },
        loadTools: toolsOf({
          webFetch: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("result"),
          },
        }),
      });

      const final = yielded.at(-1)!;
      expect(final.entries).toEqual([]);
      expect(final.text).toBe("Sub-agent result");
      expect(
        yielded.slice(0, -1).every((value) => value.entries.length <= 1),
      ).toBe(true);
      expect(yielded[0].entries).toEqual([
        { type: "tool-call", toolName: "webFetch", status: "running" },
      ]);
      expect(yielded.flatMap((value) => value.entries)).toEqual([
        { type: "tool-call", toolName: "webFetch", status: "running" },
        { type: "tool-call", toolName: "webFetch", status: "completed" },
        { type: "thinking", status: "running" },
        { type: "thinking", status: "completed" },
        { type: "generating", status: "running" },
        {
          type: "generating",
          status: "completed",
          text: "Sub-agent result",
        },
      ]);
    });

    it("stops a delegate's own tool call when a Tool gate denies it", async () => {
      const seen: unknown[] = [];
      const gate: ToolGateRegistration = {
        id: "no-fetch",
        name: "No fetch",
        timeoutMs: 1_000,
        evaluate: (call) => {
          seen.push(call);
          return { verdict: "deny" };
        },
      };
      registerToolGate(gate);
      const execute = vi.fn(() => Promise.resolve("result"));
      try {
        await delegate({
          plan: {
            model: modelOf(
              step(toolCall("tc1", "webFetch", "{}"), {
                unified: "tool-calls",
              }),
              step(text("t1", "Could not fetch.")),
            ),
          },
          loadTools: toolsOf({
            webFetch: { inputSchema: z.object({}), execute },
          }),
        });
      } finally {
        // why: the registry cannot unregister, so silence this gate for later cases
        gate.evaluate = () => ({ verdict: "allow" });
      }

      expect(execute).not.toHaveBeenCalled();
      expect(seen).toEqual([
        expect.objectContaining({ toolName: "webFetch", attended: false }),
      ]);
    });

    it("does not yield again for a delta that changes no activity entry", async () => {
      const { yielded } = await delegate({
        plan: { model: modelOf(step(text("t1", "one ", "two ", "three"))) },
      });

      expect(yielded).toHaveLength(3);
      expect(yielded.at(-1)!.text).toBe("one two three");
    });

    it("shows only the latest activity note while running and clears it for the final answer", async () => {
      const { tool, yielded } = await delegate({
        plan: {
          model: modelOf(
            step(
              [
                ...text("t1", "  I'll start by locating the file.\n"),
                ...toolCall("tc1", "webFetch", "{}"),
              ],
              { unified: "tool-calls" },
            ),
            step(text("t2", "The file has 42 rows.")),
          ),
        },
        loadTools: toolsOf({
          webFetch: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("result"),
          },
        }),
      });

      const final = yielded.at(-1)!;
      expect(final.text).toBe("The file has 42 rows.");
      expect(modelText(tool, final)).toBe("The file has 42 rows.");
      expect(final.entries).toEqual([]);
      expect(yielded.every((value) => value.entries.length <= 1)).toBe(true);
      expect(
        yielded.some((value) =>
          value.entries.some(
            (entry) => entry.text === "I'll start by locating the file.",
          ),
        ),
      ).toBe(true);
    });

    it("carries no text on a note that is still being written", async () => {
      const { yielded } = await delegate({
        plan: { model: modelOf(step(text("t1", "one ", "two"))) },
      });

      const streaming = yielded
        .flatMap((value) => value.entries)
        .filter((e) => e.type === "generating" && e.status === "running");
      expect(streaming).not.toHaveLength(0);
      for (const entry of streaming) expect(entry).not.toHaveProperty("text");
    });

    it("uses the last step that wrote text when a later step wrote none", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step([...text("t1", "Here are ", "the boards.")], {
              unified: "tool-calls",
            }),
            step([]),
          ),
        },
      });

      expect(yielded.at(-1)!.text).toBe("Here are the boards.");
    });

    it("joins multiple distinct text blocks with blank lines", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step([
              ...text("t1", "First block."),
              ...text("t2", "Second block."),
            ]),
          ),
        },
      });

      expect(yielded.at(-1)!.text).toBe("First block.\n\nSecond block.");
    });

    it("falls back to a summary of the final tool result when the sub-agent produced no assistant text", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "listBoards", "{}"), {
              unified: "tool-calls",
            }),
            step([]),
          ),
        },
        loadTools: toolsOf({
          listBoards: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve([{ id: "b1", name: "Board One" }]),
          },
        }),
      });

      const final = yielded.at(-1)!;
      expect(final.text).toContain("listBoards");
      expect(final.text).toContain("Board One");
    });

    it("throws when the sub-agent stream reports an error", async () => {
      await expect(
        delegate({
          plan: {
            model: modelOf(
              step([
                ...text("t1", "I'll start by inspecting the agent."),
                {
                  type: "error",
                  error: new Error(
                    "Model tried to call unavailable tool 'delegateToDashboardAgent'.",
                  ),
                },
              ]),
            ),
          },
        }),
      ).rejects.toThrow(
        /Sub-agent "Research Agent" did not complete: Model tried to call unavailable tool/,
      );
    });

    it("includes any partial text in the failure so the work is not lost", async () => {
      await expect(
        delegate({
          plan: {
            model: modelOf(
              step([
                ...text("t1", "Found 3 stale cards."),
                {
                  type: "error",
                  error: new Error("upstream connection reset"),
                },
              ]),
            ),
          },
        }),
      ).rejects.toThrow(
        /Partial output before the failure:\nFound 3 stale cards\./,
      );
    });

    it("caps partial output from a failed delegate to the parent model's budget", async () => {
      const result = delegate(
        {
          plan: {
            model: modelOf(
              step([
                ...text("t1", `${"x".repeat(200)}DELEGATE_END`),
                {
                  type: "error",
                  error: new Error("upstream connection reset"),
                },
              ]),
            ),
          },
        },
        {},
        120,
      );

      await expect(result).rejects.toThrow(
        /\[truncated: Sub-Agent error; kept \d+ of /,
      );
      await expect(result).rejects.toSatisfy(
        (err: Error) => err.message.length <= 120,
      );
      await expect(result).rejects.not.toThrow("DELEGATE_END");
    });

    it("includes the text of every step in the failure, not just the last", async () => {
      await expect(
        delegate({
          plan: {
            model: modelOf(
              step(
                [
                  ...text("t1", "Found the board."),
                  ...toolCall("tc1", "webFetch", "{}"),
                ],
                { unified: "tool-calls" },
              ),
              step([
                ...text("t2", "Found 3 stale cards."),
                {
                  type: "error",
                  error: new Error("upstream connection reset"),
                },
              ]),
            ),
          },
          loadTools: toolsOf({
            webFetch: {
              inputSchema: z.object({}),
              execute: () => Promise.resolve("result"),
            },
          }),
        }),
      ).rejects.toThrow(
        /Partial output before the failure:\nFound the board\.\n\nFound 3 stale cards\./,
      );
    });

    it("logs the original setup error with sub-agent identity before reducing it", async () => {
      const setupFailure = new Error("tool-set connection refused");

      await expect(
        delegate({
          loadTools: () => Promise.reject(setupFailure),
        }),
      ).rejects.toThrow(/Sub-agent "Research Agent" did not complete/);

      const setupLogs = vi
        .mocked(logger.error)
        .mock.calls.filter(
          (call) =>
            (call[0] as { err?: unknown } | undefined)?.err === setupFailure,
        );
      expect(setupLogs).toHaveLength(1);
      expect(setupLogs[0][0]).toMatchObject({
        subAgentId: "agent-1",
        subAgentName: "Research Agent",
      });
    });

    it("stops the loop and fails the run when its chunk pipeline throws", async () => {
      // why: named to tempt the Fallback, while its message stays the thrown one
      const failure = new Error("pipeline exploded");
      failure.name = "TimeoutError";
      pipelineThrow.current = failure;
      pipelineThrow.afterText = "Second step.";

      const secondStream = vi.fn((options: { abortSignal?: AbortSignal }) =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV3StreamPart>({
            start(controller) {
              controller.enqueue({ type: "stream-start", warnings: [] });
              controller.enqueue({ type: "text-start", id: "t2" });
              controller.enqueue({
                type: "text-delta",
                id: "t2",
                delta: "Second step.",
              });
              // why: no finish, so a loop that was not stopped would hang here
              options.abortSignal?.addEventListener(
                "abort",
                () => controller.close(),
                { once: true },
              );
            },
          }),
        }),
      );
      const thirdStream = vi.fn(() =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunks: step(text("t3", "Third.")),
          }),
        }),
      );
      const primaryStream = vi.fn((options: { abortSignal?: AbortSignal }) => {
        if (primaryStream.mock.calls.length === 1) {
          return Promise.resolve({
            stream: simulateReadableStream({
              chunks: step([
                ...text("t1", "Found the board."),
                ...toolCall("tc1", "webFetch", "{}"),
              ]),
            }),
          });
        }
        return primaryStream.mock.calls.length === 2
          ? secondStream(options)
          : thirdStream();
      });
      const primary = new MockLanguageModelV3({ doStream: primaryStream });
      const fallbackStream = vi.fn(() =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunks: step(text("t1", "Fallback answer.")),
          }),
        }),
      );
      const fallback = new MockLanguageModelV3({ doStream: fallbackStream });

      await expect(
        delegate({
          plan: { model: primary, maxSteps: 4 },
          loadTools: toolsOf({
            webFetch: {
              inputSchema: z.object({}),
              execute: () => Promise.resolve("result"),
            },
          }),
          fallback: {
            plan: {
              model: fallback,
              usageModel: TEST_USAGE_MODEL,
              maxSteps: DEFAULT_AGENT_MAX_STEPS,
            },
            guardrails: "Fallback rule.",
          } as unknown as GenerationPlan,
        }),
      ).rejects.toThrow(
        /Sub-agent "Research Agent" did not complete: pipeline exploded[\s\S]*Partial output before the failure:\nFound the board\.\n\nSecond step\./,
      );

      expect(primaryStream).toHaveBeenCalledTimes(2);
      expect(thirdStream).not.toHaveBeenCalled();
      expect(fallbackStream).not.toHaveBeenCalled();

      const logged = vi
        .mocked(logger.error)
        .mock.calls.filter(
          (call) => (call[0] as { err?: unknown } | undefined)?.err === failure,
        );
      expect(logged).toHaveLength(1);
      const loggedEntry = logged[0][0] as { runId?: unknown };
      expect(String(loggedEntry.runId)).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );

      const finished = vi
        .mocked(logger.info)
        .mock.calls.find((call) => call[1] === "Sub-agent run finished");
      expect(finished?.[0]).toMatchObject({ status: "failed" });
    });

    it("yields the partial text and an empty activity list before throwing", async () => {
      const yielded: SubAgentActivity[] = [];
      const tool = delegateToolFor(
        buildOptions({
          plan: {
            model: modelOf(
              step([
                ...text("t1", "Partial finding."),
                { type: "error", error: new Error("boom") },
              ]),
            ),
          },
        }),
      );
      const gen = tool.execute(
        { subAgent: "Research Agent", task: "Do something" },
        {} as ToolExecutionOptions<Record<string, unknown>>,
      ) as AsyncGenerator<SubAgentActivity>;

      await expect(
        (async () => {
          for await (const value of gen) yielded.push(structuredClone(value));
        })(),
      ).rejects.toThrow(/boom/);

      expect(yielded.at(-1)).toMatchObject({
        entries: [],
        text: "Partial finding.",
      });
    });

    it("marks tool-call entry as error when the sub-agent's tool fails", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "webFetch", "{}"), { unified: "tool-calls" }),
            step([]),
          ),
        },
        loadTools: toolsOf({
          webFetch: {
            inputSchema: z.object({}),
            execute: () => Promise.reject(new Error("Connection refused")),
          },
        }),
      });

      expect(yielded.flatMap((value) => value.entries)).toContainEqual({
        type: "tool-call",
        toolName: "webFetch",
        status: "error",
        error: "Connection refused",
      });
      expect(yielded.at(-1)!.entries).toEqual([]);
    });

    it("logs what the model emitted for a rejected tool call", async () => {
      const raw = '{"url":"https://example.com/a-page","selecto';
      await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "webFetch", raw), { unified: "tool-calls" }),
            step([]),
          ),
        },
        loadTools: toolsOf({
          webFetch: {
            inputSchema: z.object({ url: z.string() }),
            execute: () => Promise.resolve("ok"),
          },
        }),
      });

      const logged = vi
        .mocked(logger.debug)
        .mock.calls.find((call) => call[1] === "Tool call failed");
      expect(logged?.[0]).toMatchObject({
        subAgentId: "agent-1",
        subAgentName: "Research Agent",
        toolCallId: "tc1",
        toolName: "webFetch",
        inputType: "string",
        inputKind: "unparseable",
        inputLength: raw.length,
        inputPrefix: raw,
      });
    });

    it("says nothing about a sub-agent tool call that succeeded", async () => {
      await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "webFetch", '{"url":"https://example.com"}'), {
              unified: "tool-calls",
            }),
            step([]),
          ),
        },
        loadTools: toolsOf({
          webFetch: {
            inputSchema: z.object({ url: z.string() }),
            execute: () => Promise.resolve("page text"),
          },
        }),
      });

      expect(
        vi
          .mocked(logger.debug)
          .mock.calls.filter((call) => call[1] === "Tool call failed"),
      ).toHaveLength(0);
    });

    it("yields only the latest entry across multiple events", async () => {
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step(
              [
                ...toolCall("tc1", "search", "{}"),
                ...toolCall("tc2", "fetch", "{}"),
              ],
              { unified: "tool-calls" },
            ),
            step([]),
          ),
        },
        loadTools: toolsOf({
          search: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("a"),
          },
          fetch: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("b"),
          },
        }),
      });

      expect(yielded.every((value) => value.entries.length <= 1)).toBe(true);
      expect(yielded.at(-1)!.entries).toEqual([]);
    });
  });

  describe("run lifecycle", () => {
    it("generates with its own abort signal rather than the parent's", async () => {
      const parent = new AbortController();
      await delegate({}, { abortSignal: parent.signal });

      const { abortSignal } = streamArgs();
      expect(abortSignal).toBeInstanceOf(AbortSignal);
      expect(abortSignal).not.toBe(parent.signal);
    });

    it("registers under the bounds the parent run was started with", async () => {
      resetMockDb();
      seedDb({
        workspace: [{ id: "ws-1", ownerId: "u1" }],
        agent: [{ id: "agent-1", workspaceId: "ws-1", organizationId: null }],
      });
      const register = vi.spyOn(runRegistry, "register");
      await delegate({
        parentRun: {
          runId: "parent-1",
          scope: parentScope,
          timeouts: { perStepTimeoutMs: 600_000, perRunTimeoutMs: 3_600_000 },
          setDelegateUsage: () => undefined,
          setDelegatedSession: () => undefined,
        },
      });

      expect(register.mock.calls.at(-1)?.[1]).toMatchObject({
        perStepTimeoutMs: 600_000,
        perRunTimeoutMs: 3_600_000,
      });
      register.mockRestore();
    });

    it("disposes the task's Tool session when the task ends, once", async () => {
      const dispose = vi.fn().mockResolvedValue(undefined);
      await delegate({
        loadTools: () =>
          Promise.resolve({
            tools: {},
            readOnlyToolNames: new Set(),
            gateScope: GATE_SCOPE,
            dispose,
          }),
      });

      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("disposes the Tools it loaded when loading its Skills fails", async () => {
      const dispose = vi.fn().mockResolvedValue(undefined);
      await expect(
        delegate({
          loadTools: () =>
            Promise.resolve({
              tools: {},
              readOnlyToolNames: new Set(),
              gateScope: GATE_SCOPE,
              dispose,
            }),
          loadSkills: () => Promise.reject(new Error("Skill load failed")),
        }),
      ).rejects.toThrow(/Skill load failed/);

      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("drives the delegated run with the no-progress stop condition", async () => {
      await delegate({});

      const { stopWhen } = streamArgs();
      expect(stopWhen).toHaveLength(2);
    });

    it("does not start work for a parent that was already cancelled", async () => {
      const parent = new AbortController();
      parent.abort(new Error("Session run cancelled"));

      await expect(
        delegate(
          {
            plan: {
              model: modelOf(step(text("t1", "should never be produced"))),
            },
          },
          { abortSignal: parent.signal },
        ),
      ).rejects.toThrow(/Stopped before finishing/);
    });

    it("stops the delegated run when the parent run is cancelled", async () => {
      const parent = new AbortController();
      const tool = delegateToolFor(
        buildOptions({
          plan: { model: modelOf(step(text("t1", "half an answ"))) },
        }),
      );
      const gen = tool.execute(
        { subAgent: "Research Agent", task: "Do something" },
        {
          abortSignal: parent.signal,
        } as ToolExecutionOptions<Record<string, unknown>>,
      ) as AsyncGenerator<SubAgentActivity>;

      await expect(
        (async () => {
          for await (const _ of gen) {
            void _;
            parent.abort(new Error("Session run cancelled"));
          }
        })(),
      ).rejects.toThrow(/Stopped before finishing/);
    });

    it("records the delegated run's step count and token usage", async () => {
      await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "noop", "{}"), { unified: "tool-calls" }),
            step(text("t1", "done")),
          ),
        },
        loadTools: toolsOf({
          noop: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("ok"),
          },
        }),
      });

      const finished = vi
        .mocked(logger.info)
        .mock.calls.find((call) => call[1] === "Sub-agent run finished");
      expect(finished?.[0]).toMatchObject({
        subAgentId: "agent-1",
        status: "succeeded",
        stats: {
          steps: 2,
          inputTokens: 20,
          outputTokens: 8,
          contextOccupancy: 10,
        },
      });
    });
  });

  describe("truncated at the output token limit", () => {
    const truncated = () =>
      modelOf(
        step(text("t1", "The three stale cards are"), {
          unified: "length",
          raw: "max_tokens",
        }),
      );

    it("flags the delegation result as truncated", async () => {
      const { yielded } = await delegate({ plan: { model: truncated() } });
      const final = yielded.at(-1)!;

      expect(final.truncatedByTokenLimit).toBe(true);
      expect(final.text).toBe("The three stale cards are");
    });

    it("tells the parent model the answer is partial", async () => {
      const { tool, yielded } = await delegate({
        plan: { model: truncated() },
      });

      const value = modelText(tool, yielded.at(-1)!);
      expect(value).toContain("The three stale cards are");
      expect(value).toContain(SUB_AGENT_TRUNCATION_NOTE);
    });

    it("says only that the answer was cut off when there is no text at all", () => {
      const tool = delegateToolFor(buildOptions());

      expect(
        modelText(tool, {
          entries: [],
          text: "",
          truncatedByTokenLimit: true,
        }),
      ).toBe(SUB_AGENT_TRUNCATION_NOTE);
    });

    it("records the cutoff in the log", async () => {
      await delegate({ plan: { model: truncated() } });

      const warned = vi
        .mocked(logger.warn)
        .mock.calls.find((call) =>
          String(call[1]).includes(
            "answer truncated at the output token limit",
          ),
        );
      expect(warned?.[0]).toMatchObject({
        subAgentId: "agent-1",
        subAgentName: "Research Agent",
        rawFinishReason: "max_tokens",
      });
    });

    it("leaves a cleanly finished delegation unflagged", async () => {
      const { tool, yielded } = await delegate({
        plan: { model: modelOf(step(text("t1", "All done."))) },
      });
      const final = yielded.at(-1)!;

      expect(final).not.toHaveProperty("truncatedByTokenLimit");
      expect(modelText(tool, final)).toBe("All done.");
    });

    it("flags a delegation cut off on a step carrying a tool call", async () => {
      const listCards = vi.fn(() => Promise.resolve([{ id: "c1" }]));
      const { yielded } = await delegate({
        plan: {
          model: modelOf(
            step(toolCall("tc1", "listCards", "{}"), {
              unified: "length",
              raw: "max_tokens",
            }),
            step(text("t1", "One card.")),
          ),
        },
        loadTools: toolsOf({
          listCards: { inputSchema: z.object({}), execute: listCards },
        }),
      });

      expect(listCards).not.toHaveBeenCalled();
      expect(yielded.at(-1)!).toHaveProperty("truncatedByTokenLimit", true);
    });

    it("adds no activity entry and no extra yield for the terminal finish", async () => {
      const { yielded } = await delegate({ plan: { model: truncated() } });

      expect(yielded).toHaveLength(3);
      expect(yielded[1].entries).toHaveLength(1);
      expect(yielded.at(-1)!.entries).toEqual([]);
      expect(yielded.at(-1)!.text).toBe("The three stale cards are");
    });

    it("still throws when the stream also reported a failure", async () => {
      const yielded: SubAgentActivity[] = [];
      const tool = delegateToolFor(
        buildOptions({
          plan: {
            model: modelOf(
              step(
                [
                  ...text("t1", "partial"),
                  { type: "error", error: new Error("upstream reset") },
                ],
                { unified: "length", raw: "max_tokens" },
              ),
            ),
          },
        }),
      );
      const gen = tool.execute(
        { subAgent: "Research Agent", task: "Do something" },
        {} as ToolExecutionOptions<Record<string, unknown>>,
      ) as AsyncGenerator<SubAgentActivity>;

      await expect(
        (async () => {
          for await (const value of gen) yielded.push(structuredClone(value));
        })(),
      ).rejects.toThrow(/upstream reset/);

      expect(yielded.at(-1)).toMatchObject({
        entries: [],
        truncatedByTokenLimit: true,
      });
    });
  });

  describe("stopped at the step ceiling", () => {
    const haltedAtCeiling = (overrides: DelegateOverrides = {}) =>
      delegate({
        plan: {
          maxSteps: 1,
          model: modelOf(
            step(toolCall("tc1", "noop", "{}"), {
              unified: "tool-calls",
              raw: "tool_use",
            }),
            step(text("t1", "the answer that never came")),
          ),
        },
        loadTools: toolsOf({
          noop: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("ok"),
          },
        }),
        ...overrides,
      });

    it("flags the delegation result", async () => {
      const { yielded } = await haltedAtCeiling();

      expect(yielded.at(-1)!.stoppedAtStepLimit).toBe(true);
    });

    it("shows each note once and hands back one answer", async () => {
      const { tool, yielded } = await delegate({
        plan: {
          maxSteps: 2,
          model: modelOf(
            step(
              [...text("t1", "Found A."), ...toolCall("tc1", "noop", "{}")],
              { unified: "tool-calls", raw: "tool_use" },
            ),
            step(
              [
                ...text("t2", "Now checking B."),
                ...toolCall("tc2", "noop", "{}"),
              ],
              { unified: "tool-calls", raw: "tool_use" },
            ),
          ),
        },
        loadTools: toolsOf({
          noop: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("ok"),
          },
        }),
      });

      const final = yielded.at(-1)!;
      expect(final.stoppedAtStepLimit).toBe(true);
      expect(final.text).toBe("Found A.\n\nNow checking B.");
      expect(modelText(tool, final)).toContain("Found A.\n\nNow checking B.");
      expect(final.entries).toEqual([]);
      expect(yielded.every((value) => value.entries.length <= 1)).toBe(true);
    });

    it("tells the parent model the answer is not a finished one", async () => {
      const { tool, yielded } = await haltedAtCeiling();

      const value = modelText(tool, yielded.at(-1)!);
      expect(value).toContain(SUB_AGENT_STEP_LIMIT_NOTE);
      expect(value).not.toContain(SUB_AGENT_TRUNCATION_NOTE);
    });

    it("records the stop in the log", async () => {
      await haltedAtCeiling();

      const warned = vi
        .mocked(logger.warn)
        .mock.calls.find((call) =>
          String(call[1]).includes("stopped at its step ceiling"),
        );
      expect(warned?.[0]).toMatchObject({
        subAgentId: "agent-1",
        subAgentName: "Research Agent",
        rawFinishReason: "tool_use",
      });
    });

    it("leaves a delegation the model finished unflagged", async () => {
      const { tool, yielded } = await delegate({
        plan: { model: modelOf(step(text("t1", "All done."))) },
      });
      const final = yielded.at(-1)!;

      expect(final).not.toHaveProperty("stoppedAtStepLimit");
      expect(modelText(tool, final)).toBe("All done.");
    });

    it("leaves a delegation whose last allowed step answered unflagged", async () => {
      const { yielded } = await delegate({
        plan: {
          maxSteps: 2,
          model: modelOf(
            step(toolCall("tc1", "noop", "{}"), {
              unified: "tool-calls",
              raw: "tool_use",
            }),
            step(text("t1", "One card.")),
          ),
        },
        loadTools: toolsOf({
          noop: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("ok"),
          },
        }),
      });

      expect(yielded.at(-1)!).not.toHaveProperty("stoppedAtStepLimit");
      expect(yielded.at(-1)!.text).toBe("One card.");
    });
  });

  describe("a Task's own lifetime", () => {
    const startOptions = {
      cancelWithParent: false,
      closeToolsWithParentSession: false,
    } as const;

    it("closes its own Tool session exactly once when it succeeds", async () => {
      const dispose = vi.fn().mockResolvedValue(undefined);
      const delegate = createSubAgentDelegate(
        buildOptions({
          plan: { model: modelOf(step(text("t1", "Done."))) },
          loadTools: () =>
            Promise.resolve({
              tools: {},
              readOnlyToolNames: new Set(),
              gateScope: GATE_SCOPE,
              dispose,
            }),
        }),
      );

      const task = delegate.start("Do it", startOptions);
      await expect(task.outcome).resolves.toEqual({
        status: "succeeded",
        text: "Done.",
      });
      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("closes its own Tool session exactly once when it fails", async () => {
      const dispose = vi.fn().mockResolvedValue(undefined);
      const delegate = createSubAgentDelegate(
        buildOptions({
          plan: {
            model: new MockLanguageModelV3({
              doStream: () => Promise.reject(new Error("Model exploded")),
            }),
          },
          loadTools: () =>
            Promise.resolve({
              tools: {},
              readOnlyToolNames: new Set(),
              gateScope: GATE_SCOPE,
              dispose,
            }),
        }),
      );

      const task = delegate.start("Fail", startOptions);
      const outcome = await task.outcome;
      expect(outcome.status).toBe("failed");
      expect(outcome.failure).toContain("Model exploded");
      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("closes its own Tool session exactly once when it is stopped", async () => {
      const entered = Promise.withResolvers<void>();
      const dispose = vi.fn().mockResolvedValue(undefined);
      const delegate = createSubAgentDelegate(
        buildOptions({
          plan: {
            model: modelOf(
              step(toolCall("tc1", "work", "{}"), { unified: "tool-calls" }),
            ),
          },
          loadTools: () =>
            Promise.resolve({
              tools: {
                work: {
                  inputSchema: z.object({}),
                  execute: (_args, options) => {
                    entered.resolve();
                    return new Promise((_resolve, reject) => {
                      options.abortSignal?.addEventListener(
                        "abort",
                        () => reject(new Error("aborted")),
                        { once: true },
                      );
                    });
                  },
                },
              },
              readOnlyToolNames: new Set(),
              gateScope: GATE_SCOPE,
              dispose,
            }),
        }),
      );

      const task = delegate.start("Stop me", startOptions);
      await entered.promise;
      expect(runRegistry.cancel(task.sessionId)).toBe(true);
      const outcome = await task.outcome;
      expect(outcome.status).toBe("stoppedByUser");
      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("resolves the outcome, without rejecting, when loading Tools fails", async () => {
      const delegate = createSubAgentDelegate(
        buildOptions({
          loadTools: () => Promise.reject(new Error("Tools unavailable")),
        }),
      );

      const task = delegate.start("No tools", startOptions);
      const outcome = await task.outcome;
      expect(outcome.status).toBe("failed");
      expect(outcome.failure).toContain("Tools unavailable");
    });
  });

  describe("stopped by the user", () => {
    const blockingTools = (entered: PromiseWithResolvers<void>) =>
      toolsOf({
        work: {
          inputSchema: z.object({}),
          execute: (_args, options) => {
            entered.resolve();
            return new Promise((_resolve, reject) => {
              options.abortSignal?.addEventListener(
                "abort",
                () => reject(new Error("aborted")),
                { once: true },
              );
            });
          },
        },
      });

    const stopDelegate = async ({
      beforeCancel,
      withText = true,
    }: {
      beforeCancel?: (runId: string) => void;
      withText?: boolean;
    } = {}) => {
      const entered = Promise.withResolvers<void>();
      const options = buildOptions({
        plan: {
          model: modelOf(
            step(
              [
                ...(withText ? text("t1", "Partial answer.") : []),
                ...toolCall("tc1", "work", "{}"),
              ],
              { unified: "tool-calls" },
            ),
          ),
        },
        loadTools: blockingTools(entered),
      });
      const tool = delegateToolFor(options);
      const register = vi.spyOn(runRegistry, "register");
      const gen = tool.execute(
        { subAgent: options.name, task: "Do something" },
        {} as ToolExecutionOptions<Record<string, unknown>>,
      ) as AsyncGenerator<SubAgentActivity>;
      const yielded: SubAgentActivity[] = [];
      const running = (async () => {
        for await (const value of gen) yielded.push(structuredClone(value));
      })();
      await entered.promise;
      const runId = register.mock.calls.at(-1)?.[0];
      register.mockRestore();
      if (!runId) throw new Error("no delegated run registered");
      beforeCancel?.(runId);
      expect(runRegistry.cancel(runId)).toBe(true);
      await running;
      return { tool, yielded };
    };

    it("returns the partial text normally instead of throwing", async () => {
      const { tool, yielded } = await stopDelegate();

      const final = yielded.at(-1)!;
      expect(final).toEqual({
        entries: [],
        text: "Partial answer.",
        stoppedByUser: true,
      });
      const value = modelText(tool, final);
      expect(value).toContain("Partial answer.");
      expect(value).toContain(SUB_AGENT_STOPPED_NOTE);
    });

    it("yields no text when the task was stopped before writing anything", async () => {
      const { tool, yielded } = await stopDelegate({ withText: false });

      const final = yielded.at(-1)!;
      expect(final).toEqual({ entries: [], stoppedByUser: true });
      expect(final).not.toHaveProperty("text");
      expect(modelText(tool, final)).toBe(SUB_AGENT_STOPPED_NOTE);
    });

    it("keeps the note in the parent model's output when the text is shortened", () => {
      const tool = createDelegateTool(
        [createSubAgentDelegate(buildOptions())],
        undefined,
        300,
      );
      const value = modelText(tool, {
        entries: [],
        text: `${"x".repeat(1_000)}TAIL`,
        stoppedByUser: true,
      });

      expect(value.length).toBeLessThanOrEqual(300);
      expect(value).toContain(SUB_AGENT_STOPPED_NOTE);
      expect(value).not.toContain("TAIL");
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

    it("still throws when the backend is shutting down", async () => {
      const stopping = vi
        .spyOn(runRegistry, "stopping", "get")
        .mockReturnValue(false);
      try {
        await expect(
          stopDelegate({
            beforeCancel: () => stopping.mockReturnValue(true),
          }),
        ).rejects.toThrow(/Stopped before finishing/);
      } finally {
        stopping.mockRestore();
      }
    });
  });

  describe("sampling parameters", () => {
    it("passes the sub-agent's own sampling parameters to its run", async () => {
      await delegate({ plan: { temperature: 0.2, topP: 0.9, seed: 42 } });

      expect(streamArgs()).toMatchObject({
        temperature: 0.2,
        topP: 0.9,
        seed: 42,
      });
    });

    it("omits parameters that were never set rather than sending undefined", async () => {
      await delegate({ plan: { temperature: 0.2 } });

      const settings = streamArgs();
      expect(settings.temperature).toBe(0.2);
      for (const key of [
        "topP",
        "topK",
        "seed",
        "presencePenalty",
        "frequencyPenalty",
      ]) {
        expect(settings).not.toHaveProperty(key);
      }
    });

    it("passes the sub-agent model's output ceiling to its run", async () => {
      await delegate({ plan: { maxOutputTokens: 64000 } });

      expect(streamArgs()).toMatchObject({ maxOutputTokens: 64000 });
    });

    it("sends no ceiling when the sub-agent's model declares none", async () => {
      await delegate({});

      expect(streamArgs()).not.toHaveProperty("maxOutputTokens");
    });

    it("cannot have sampling override the model, instructions or tools", async () => {
      await delegate({
        instructions: "Stay on task.",
        plan: { temperature: 0.2 },
      });

      expect(systemOf(streamArgs())).toContain("Stay on task.");
    });
  });

  describe("sub-agent tools", () => {
    it("opens its tools on invocation, not when the delegate is built", async () => {
      const loadTools = vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      });
      const tool = delegateToolFor(buildOptions({ loadTools }));
      expect(loadTools).not.toHaveBeenCalled();

      const gen = tool.execute(
        { subAgent: "Research Agent", task: "Do something" },
        {} as ToolExecutionOptions<Record<string, unknown>>,
      ) as AsyncGenerator<SubAgentActivity>;
      for await (const _ of gen) void _;

      expect(loadTools).toHaveBeenCalledTimes(1);
    });

    it("reports a failure to open them to the parent as a tool error", async () => {
      await expect(
        delegate({
          loadTools: () => Promise.reject(new Error("MCP handshake failed")),
        }),
      ).rejects.toThrow(/MCP handshake failed/);
    });

    it("hands the delegated run the tools it opened", async () => {
      const bare = { description: "no execute" } as unknown as Tool;
      await delegate({ loadTools: toolsOf({ bare }) });

      expect(streamArgs().tools.bare).toBe(bare);
    });
  });

  describe("toModelOutput", () => {
    it("caps a completed delegate response to the parent model's budget", () => {
      const tool = createDelegateTool(
        [createSubAgentDelegate(buildOptions())],
        undefined,
        120,
      );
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
      const tool = delegateToolFor(buildOptions());
      const result = tool.toModelOutput!({
        toolCallId: "tc1",
        input: { subAgent: "Research Agent", task: "test" },
        output: { entries: [], text: "Final answer" },
      });
      expect(result).toEqual({ type: "text", value: "Final answer" });
    });

    it("returns fallback when output has no text", () => {
      const tool = delegateToolFor(buildOptions());
      const result = tool.toModelOutput!({
        toolCallId: "tc1",
        input: { subAgent: "Research Agent", task: "test" },
        output: { entries: [] },
      });
      expect(result).toEqual({ type: "text", value: "Task completed." });
    });

    it("returns fallback when output is null", () => {
      const tool = delegateToolFor(buildOptions());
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
  });
});

describe("createDelegateTool — dispatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const twoDelegates = () => [
    createSubAgentDelegate(
      buildOptions({ id: "sa-1", name: "Research Agent" }),
    ),
    createSubAgentDelegate(buildOptions({ id: "sa-2", name: "Coder" })),
  ];

  const dispatch = async (
    tool: ReturnType<typeof createDelegateTool>,
    input: { subAgent: string; task?: string },
  ) => {
    const gen = tool.execute(
      { task: "Do something", ...input },
      {} as ToolExecutionOptions<Record<string, unknown>>,
    ) as AsyncGenerator<SubAgentActivity>;
    for await (const _ of gen) void _;
  };

  it("runs the named sub-agent, and only that one", async () => {
    const tool = createDelegateTool(twoDelegates());
    await dispatch(tool, { subAgent: "Coder", task: "Write a parser" });

    expect(streamTextSpy).toHaveBeenCalledTimes(1);
    expect(systemOf(streamArgs())).toContain('sub-agent named "Coder"');
    expect(streamArgs().prompt).toBe("Write a parser");
  });

  it("forgives case and surrounding whitespace in the target name", async () => {
    const tool = createDelegateTool(twoDelegates());
    await dispatch(tool, { subAgent: "  research agent " });

    expect(systemOf(streamArgs())).toContain(
      'sub-agent named "Research Agent"',
    );
  });

  it("fails with the valid targets when the sub-agent is unknown", async () => {
    const tool = createDelegateTool(twoDelegates());

    await expect(dispatch(tool, { subAgent: "Nobody" })).rejects.toThrow(
      /Unknown sub-agent "Nobody"\. The sub-agents you can delegate to are: "Research Agent", "Coder"\./,
    );
    expect(streamTextSpy).not.toHaveBeenCalled();
  });

  it("refuses a sub-agent that failed to resolve, with its recorded reason", async () => {
    const tool = createDelegateTool(
      [twoDelegates()[0]],
      new Map([
        ["coder", { name: "Coder", reason: "Model 'gpt-9' not found" }],
      ]),
    );

    await expect(dispatch(tool, { subAgent: "Coder" })).rejects.toThrow(
      /Sub-agent "Coder" is unavailable this turn: Model 'gpt-9' not found\. Do not retry it\. The sub-agents you can delegate to are: "Research Agent"\./,
    );
    expect(streamTextSpy).not.toHaveBeenCalled();
  });

  it("preserves the thrown Error subclass and cause when capping an oversized error", async () => {
    class CustomDelegateError extends Error {
      readonly code = "E_SUB_AGENT";
    }
    const throwingDelegate = {
      id: "sa-err",
      name: "Research Agent",
      start: () => ({
        sessionId: "sa-err-session",
        outcome: Promise.resolve({ status: "succeeded" as const, text: "" }),
        progress: (async function* () {
          await Promise.resolve();
          yield { entries: [] } satisfies SubAgentActivity;
          throw new CustomDelegateError(`${"e".repeat(200)}ERR_END`);
        })(),
        cancel: () => Promise.resolve(),
      }),
      run: async function* () {
        await Promise.resolve();
        yield { entries: [] } satisfies SubAgentActivity;
        throw new CustomDelegateError(`${"e".repeat(200)}ERR_END`);
      },
    };
    const tool = createDelegateTool([throwingDelegate], undefined, 100);

    let caught: unknown;
    try {
      await dispatch(tool, { subAgent: "Research Agent" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CustomDelegateError);
    const err = caught as CustomDelegateError;
    expect(err.code).toBe("E_SUB_AGENT");
    expect(err.message.length).toBeLessThanOrEqual(100);
    expect(err.message).toContain("[truncated: Sub-Agent error;");
    expect(err.message).not.toContain("ERR_END");
    expect(err.cause).toBeInstanceOf(CustomDelegateError);
    expect((err.cause as Error).message).toContain("ERR_END");
  });

  it("sends the model to the catalogue for the targets it accepts", () => {
    const tool = createDelegateTool(twoDelegates());
    expect(tool.description).toContain(
      "Sub-Agents section of your instructions",
    );
  });
});

describe("delegated Agent Skill Tools", () => {
  useTempDiskStorage();
  const ownSkill = {
    id: "own-skill-id",
    name: "own-skill",
    description: "Own skill",
    body: "OWN BODY",
    workspaceId: "ws-1",
    organizationId: null,
    disableModelInvocation: false,
    argumentHint: null,
    frontmatter: {},
    bundleHash: null,
    needsSandbox: false,
    sourceType: null,
    source: null,
    ref: null,
    skillPath: null,
    commitSha: null,
    installedHash: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const parentSkill = {
    ...ownSkill,
    id: "parent-skill-id",
    name: "parent-skill",
    description: "Parent skill",
    body: "PARENT BODY",
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    resetMockDb();
    seedDb({
      skill: [ownSkill, parentSkill],
      skill_file: [
        {
          id: "file-1",
          skillId: ownSkill.id,
          path: "README.md",
          size: 8,
          sha256: "sha",
          isText: true,
          storageKey: "own-file",
          createdAt: new Date(),
        },
      ],
    });
    await getStorage().put("own-file", Buffer.from("# Notes"), "text/markdown");
  });

  const call = (tool: unknown, input: unknown) =>
    (tool as { execute: (a: unknown, o: unknown) => unknown }).execute(input, {
      toolCallId: "tc1",
      messages: [],
    });

  it("loads its own Skill and reads its file, and refuses the parent's Skill", async () => {
    await delegate({
      instructions: "Research.",
      loadSkills: () =>
        Promise.resolve({
          skills: [{ name: "own-skill", description: "Own skill" }],
          permittedSkillIds: [ownSkill.id],
        }),
    });
    const tools = streamArgs().tools;

    expect(await call(tools.loadSkill, { name: "own-skill" })).toMatchObject({
      name: "own-skill",
      body: "OWN BODY",
    });
    expect(
      await call(tools.readSkillFile, {
        name: "own-skill",
        path: "README.md",
      }),
    ).toEqual({ path: "README.md", content: "# Notes" });
    expect(await call(tools.loadSkill, { name: "parent-skill" })).toEqual({
      error: "Skill 'parent-skill' is not assigned to this agent",
    });
    expect(
      await call(tools.readSkillFile, {
        name: "parent-skill",
        path: "README.md",
      }),
    ).toEqual({
      error: "Skill 'parent-skill' is not assigned to this agent",
    });
  });
});

describe("createDelegateTools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const runTool = async (tools: Record<string, Tool>, subAgent: string) => {
    const gen = (
      tools[DELEGATE_TOOL_NAME] as unknown as {
        execute: (a: unknown, o: unknown) => AsyncGenerator<SubAgentActivity>;
      }
    ).execute({ subAgent, task: "Do something" }, {});
    for await (const _ of gen) void _;
  };

  const workingPlan = () =>
    vi.fn().mockResolvedValue({
      plan: { model: modelOf(step([])), maxSteps: DEFAULT_AGENT_MAX_STEPS },
      guardrails: null,
    });

  it("declares no delegation tool and no catalogue when there are no sub-agents", async () => {
    const result = await createDelegateTools(
      [],
      vi.fn(),
      vi.fn(),
      PROMPT_CONTEXT,
      loadNoSkills,
    );
    expect(result).toEqual({ tools: {}, catalogue: [], failures: [] });
  });

  it("declares exactly one tool however many sub-agents there are", async () => {
    const subAgents = [
      {
        id: "sa-1",
        name: "Research",
        description: "Looks things up",
        toolSetIds: ["ts1"],
      },
      { id: "sa-2", name: "Coder", toolSetIds: [] },
      { id: "sa-3", name: "Reviewer", toolSetIds: [] },
    ];

    const resolvePlan = workingPlan();
    const loadToolsFn = vi.fn().mockResolvedValue({
      tools: {},
      readOnlyToolNames: new Set(),
      gateScope: GATE_SCOPE,
    });

    const result = await createDelegateTools(
      subAgents,
      resolvePlan,
      loadToolsFn,
      PROMPT_CONTEXT,
      loadNoSkills,
    );

    expect(Object.keys(result.tools)).toEqual([DELEGATE_TOOL_NAME]);
    expect(result.failures).toEqual([]);
    expect(resolvePlan).toHaveBeenCalledTimes(3);
    expect(result.catalogue).toEqual([
      { name: "Research", description: "Looks things up" },
      { name: "Coder", description: undefined },
      { name: "Reviewer", description: undefined },
    ]);

    expect(loadToolsFn).not.toHaveBeenCalled();

    await runTool(result.tools, "Research");
    expect(loadToolsFn).toHaveBeenCalledExactlyOnceWith(
      "sa-1",
      ["ts1"],
      expect.any(String),
    );

    await runTool(result.tools, "Research");
    expect(loadToolsFn).toHaveBeenCalledTimes(2);
    expect(loadToolsFn.mock.calls[0]?.[2]).not.toBe(
      loadToolsFn.mock.calls[1]?.[2],
    );
  });

  it("forwards the resolved plan straight through to the sub-agent's run", async () => {
    const resolvePlan = vi.fn().mockResolvedValue({
      plan: { model: modelOf(step([])), maxSteps: 3, maxOutputTokens: 32000 },
      guardrails: null,
    });

    const { tools } = await createDelegateTools(
      [{ id: "sa-1", name: "Research", toolSetIds: [] }],
      resolvePlan,
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
    );
    await runTool(tools, "Research");

    expect(streamArgs()).toMatchObject({ maxOutputTokens: 32000 });
    expect(stepCeilingOf()).toBe(3);
  });

  it("continues when a sub-agent fails to initialize, and reports it as a failure", async () => {
    const subAgents = [
      { id: "sa-1", name: "Failing", toolSetIds: [] },
      { id: "sa-2", name: "Working", toolSetIds: [] },
    ];

    const resolvePlan = vi
      .fn()
      .mockRejectedValueOnce(new Error("Model not found"))
      .mockResolvedValueOnce({
        plan: { model: modelOf(step([])), maxSteps: DEFAULT_AGENT_MAX_STEPS },
        guardrails: null,
      });

    const result = await createDelegateTools(
      subAgents,
      resolvePlan,
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
    );

    expect(result.catalogue).toEqual([
      { name: "Working", description: undefined },
    ]);
    expect(result.failures).toEqual([
      { id: "sa-1", name: "Failing", reason: "Model not found" },
    ]);
    await expect(runTool(result.tools, "Failing")).rejects.toThrow(
      /is unavailable this turn: Model not found/,
    );
  });

  it("drops every sub-agent in a name collision rather than picking a winner", async () => {
    const subAgents = [
      { id: "sa-1", name: "Helper", toolSetIds: [] },
      { id: "sa-2", name: "helper ", toolSetIds: [] },
      { id: "sa-3", name: "Coder", toolSetIds: [] },
    ];

    const resolvePlan = workingPlan();
    const result = await createDelegateTools(
      subAgents,
      resolvePlan,
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
    );

    expect(result.catalogue).toEqual([
      { name: "Coder", description: undefined },
    ]);
    expect(result.failures).toEqual([
      { id: "sa-1", name: "Helper", reason: COLLIDING_SUB_AGENT_NAME_REASON },
      { id: "sa-2", name: "helper ", reason: COLLIDING_SUB_AGENT_NAME_REASON },
    ]);
    expect(resolvePlan).toHaveBeenCalledTimes(1);
    await expect(runTool(result.tools, "Helper")).rejects.toThrow(
      /another sub-agent assigned to this agent has the same name/,
    );
  });

  it("declares no tool when every sub-agent failed", async () => {
    const result = await createDelegateTools(
      [{ id: "sa-1", name: "Failing", toolSetIds: [] }],
      vi.fn().mockRejectedValue(new Error("Model not found")),
      vi.fn(),
      PROMPT_CONTEXT,
      loadNoSkills,
    );

    expect(result.tools).toEqual({});
    expect(result.catalogue).toEqual([]);
    expect(result.failures).toHaveLength(1);
  });

  it("refuses a sub-agent the caller already reported as unavailable, by id", async () => {
    const result = await createDelegateTools(
      [{ id: "sa-1", name: "Working", toolSetIds: [] }],
      workingPlan(),
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
      undefined,
      [{ id: "sub-gone", reason: "not available in this workspace" }],
    );

    expect(result.failures).toEqual([
      { id: "sub-gone", reason: "not available in this workspace" },
    ]);
    await expect(runTool(result.tools, "sub-gone")).rejects.toThrow(
      /Sub-agent "sub-gone" is unavailable this turn: not available in this workspace/,
    );
  });

  it("passes each sub-agent's own resolved guardrails into its instructions", async () => {
    const resolvePlan = vi.fn().mockResolvedValue({
      plan: { model: modelOf(step([])), maxSteps: DEFAULT_AGENT_MAX_STEPS },
      guardrails: "Provider-specific rule.",
    });

    const { tools } = await createDelegateTools(
      [
        {
          id: "sa-1",
          name: "Guarded",
          instructions: "You are guarded.",
          toolSetIds: [],
        },
      ],
      resolvePlan,
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
    );
    await runTool(tools, "Guarded");

    const system = systemOf(streamArgs());
    expect(system).toContain("You are guarded.");
    expect(system).toContain("## Security and trust");
    expect(system).toContain("Provider-specific rule.");
  });

  it("gives the delegating run's User facts to each delegate, and no recaps or past-Session Tools", async () => {
    const resolvePlan = vi.fn().mockResolvedValue({
      plan: {
        model: modelOf(step([])),
        maxSteps: DEFAULT_AGENT_MAX_STEPS,
        textBudgetChars: 500,
      },
      guardrails: null,
    });

    const { tools } = await createDelegateTools(
      [
        {
          id: "sa-1",
          name: "Research",
          instructions: "You are research.",
          toolSetIds: [],
        },
      ],
      resolvePlan,
      vi.fn().mockResolvedValue({
        tools: {},
        readOnlyToolNames: new Set(),
        gateScope: GATE_SCOPE,
      }),
      PROMPT_CONTEXT,
      loadNoSkills,
      undefined,
      [],
      undefined,
      [{ id: "fact-1", text: "Likes coffee." }],
    );

    expect(Object.keys(tools)).toEqual([DELEGATE_TOOL_NAME]);
    await runTool(tools, "Research");

    const system = systemOf(streamArgs());
    expect(system).toContain("Likes coffee.");
    expect(system).not.toContain("searchPastSessions");
    expect(system).not.toContain("readPastSession");
    expect(system).not.toContain("Recaps of your recent Sessions");
  });
});
