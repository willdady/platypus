import { describe, it, expect } from "vitest";
import type { Agent, Provider } from "@platypus/schemas";
import { resolveModel } from "./resolve-model";
import type { Serialized } from "./api-write";

function provider(
  over: Partial<Serialized<Provider>> = {},
): Serialized<Provider> {
  return {
    id: "p1",
    name: "Test",
    providerType: "Anthropic",
    apiMode: "chat",
    searchSource: "native",
    modelIds: [
      {
        id: "gpt-4",
        alias: "flagship",
        passthroughFileTypes: ["image/*"],
        contextWindow: 128_000,
        maxOutputTokens: 8_192,
        maxExtractedTextChars: 20_000,
      },
    ],
    ...over,
  } as unknown as Serialized<Provider>;
}

function agent(over: Partial<Serialized<Agent>> = {}): Serialized<Agent> {
  return {
    id: "a1",
    providerId: "p1",
    modelId: "alias:flagship",
    ...over,
  } as unknown as Serialized<Agent>;
}

describe("resolveModel", () => {
  it("resolves a direct provider/model selection", () => {
    const p = provider();
    const resolved = resolveModel({
      providers: [p],
      agents: [],
      selection: { agentId: "", modelId: "alias:flagship", providerId: "p1" },
    });
    expect(resolved).toEqual({
      label: "flagship",
      concreteId: "gpt-4",
      contextWindow: 128_000,
      maxOutputTokens: 8_192,
      maxExtractedTextChars: 20_000,
      passthroughFileTypes: ["image/*"],
      canSearch: true,
      reasoning: {
        thinking: { on: {}, off: {} },
        effort: {
          minimal: {},
          low: {},
          medium: {},
          high: {},
          xhigh: {},
          max: {},
        },
      },
      providerScope: "organization",
    });
  });

  it("reports a Workspace Provider's scope", () => {
    const resolved = resolveModel({
      providers: [{ ...provider(), workspaceId: "ws1" }],
      agents: [],
      selection: { agentId: "", modelId: "alias:flagship", providerId: "p1" },
    });
    expect(resolved?.providerScope).toBe("workspace");
  });

  it("resolves through an Agent's own provider and model", () => {
    const p = provider();
    const resolved = resolveModel({
      providers: [p],
      agents: [agent()],
      selection: { agentId: "a1", modelId: "", providerId: "" },
    });
    expect(resolved?.concreteId).toBe("gpt-4");
    expect(resolved?.label).toBe("flagship");
  });

  it("returns null when nothing is selected yet", () => {
    expect(
      resolveModel({
        providers: [provider()],
        agents: [],
        selection: { agentId: "", modelId: "", providerId: "" },
      }),
    ).toBeNull();
  });

  it("returns null when the selected Agent no longer exists", () => {
    expect(
      resolveModel({
        providers: [provider()],
        agents: [],
        selection: { agentId: "ghost", modelId: "", providerId: "" },
      }),
    ).toBeNull();
  });

  it("returns null when the selected Provider no longer exists", () => {
    expect(
      resolveModel({
        providers: [],
        agents: [],
        selection: { agentId: "", modelId: "gpt-4", providerId: "ghost" },
      }),
    ).toBeNull();
  });

  it("returns null when the model reference resolves to nothing (dangling id)", () => {
    expect(
      resolveModel({
        providers: [provider()],
        agents: [],
        selection: { agentId: "", modelId: "removed-model", providerId: "p1" },
      }),
    ).toBeNull();
  });

  it("falls back to the concrete id as the label when the model has no alias", () => {
    const p = provider({
      modelIds: [{ id: "gpt-4o-mini", passthroughFileTypes: [] }],
    });
    const resolved = resolveModel({
      providers: [p],
      agents: [],
      selection: { agentId: "", modelId: "gpt-4o-mini", providerId: "p1" },
    });
    expect(resolved?.label).toBe("gpt-4o-mini");
  });

  it("leaves contextWindow, maxOutputTokens and maxExtractedTextChars undefined when undeclared", () => {
    const p = provider({
      modelIds: [{ id: "gpt-4o-mini", passthroughFileTypes: [] }],
    });
    const resolved = resolveModel({
      providers: [p],
      agents: [],
      selection: { agentId: "", modelId: "gpt-4o-mini", providerId: "p1" },
    });
    expect(resolved?.contextWindow).toBeUndefined();
    expect(resolved?.maxOutputTokens).toBeUndefined();
    expect(resolved?.maxExtractedTextChars).toBeUndefined();
  });

  it("resolves canSearch false when the Provider's searchSource is none", () => {
    const p = provider({ searchSource: "none" });
    const resolved = resolveModel({
      providers: [p],
      agents: [],
      selection: { agentId: "", modelId: "alias:flagship", providerId: "p1" },
    });
    expect(resolved?.canSearch).toBe(false);
  });

  it("gives a model that declares no passthrough types none, even on Anthropic", () => {
    const p = provider({
      providerType: "Anthropic" as Provider["providerType"],
      modelIds: [{ id: "claude", passthroughFileTypes: [] }],
    });
    const resolved = resolveModel({
      providers: [p],
      agents: [],
      selection: { agentId: "", modelId: "claude", providerId: "p1" },
    });
    expect(resolved?.passthroughFileTypes).toEqual([]);
  });

  it("gives a native model Thinking and every Effort step, but no budget", () => {
    const resolved = resolveModel({
      providers: [
        provider({
          modelIds: [
            {
              id: "claude",
              passthroughFileTypes: [],
              reasoning: { budget: { field: "budget" } },
            },
          ],
        }),
      ],
      selection: { modelId: "claude", providerId: "p1" },
    });
    expect(resolved?.reasoning?.thinking).toBeDefined();
    expect(Object.keys(resolved?.reasoning?.effort ?? {})).toEqual([
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(resolved?.reasoning?.budget).toBeUndefined();
  });

  it("gives an OpenAI agent-session-mode model with no map no Reasoning controls", () => {
    const resolved = resolveModel({
      providers: [
        provider({ providerType: "OpenAI" as Provider["providerType"] }),
      ],
      selection: { modelId: "gpt-4", providerId: "p1" },
    });
    expect(resolved?.reasoning).toBeUndefined();
  });

  it("normalises the provider's model list once per invocation", () => {
    let reads = 0;
    const counting = {
      id: "p1",
      name: "Test",
      providerType: "Anthropic",
      apiMode: "chat",
      searchSource: "native",
      get modelIds() {
        reads += 1;
        return [
          {
            id: "gpt-4",
            alias: "flagship",
            passthroughFileTypes: ["image/*"],
            contextWindow: 128_000,
            maxOutputTokens: 8_192,
          },
        ];
      },
    } as unknown as Serialized<Provider>;

    const resolved = resolveModel({
      providers: [counting],
      agents: [],
      selection: { agentId: "", modelId: "alias:flagship", providerId: "p1" },
    });

    expect(resolved?.concreteId).toBe("gpt-4");
    expect(reads).toBe(1);
  });
});
