import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Mock } from "vitest";
import type { ConcreteModelId } from "@platypus/schemas";
import type { ProviderRow } from "./provider-write.ts";
import { makeProviderRow } from "./provider-row.test-fixtures.ts";

const concrete = (id: string) => id as ConcreteModelId;

type Sentinel = Mock<(arg: unknown) => { sentinel: string; arg: unknown }>;

type ProviderInstance = Mock<
  (modelId: string) => { modelId: string; _sentinel: boolean }
> & {
  chat: Mock<
    (modelId: string) => { modelId: string; _sentinel: boolean; _mode: string }
  >;
  embeddingModel: Sentinel;
  textEmbeddingModel: Sentinel;
  tools: {
    webSearch: Sentinel;
    webSearch_20250305: Sentinel;
    googleSearch: Sentinel;
  };
};

const {
  mockCreateOpenAI,
  mockCreateOpenAICompatible,
  mockCreateOpenRouter,
  mockCreateAmazonBedrock,
  mockCreateGoogleGenerativeAI,
  mockCreateAnthropic,
} = vi.hoisted(() => {
  const makeMock = () => {
    const instance = vi.fn((modelId: string) => ({
      modelId,
      _sentinel: true,
    })) as ProviderInstance;
    instance.chat = vi.fn((modelId: string) => ({
      modelId,
      _sentinel: true,
      _mode: "chat",
    }));
    const sentinel = (name: string): Sentinel =>
      vi.fn((arg: unknown) => ({ sentinel: name, arg }));
    instance.embeddingModel = sentinel("embeddingModel");
    instance.textEmbeddingModel = sentinel("textEmbeddingModel");
    instance.tools = {
      webSearch: sentinel("webSearch"),
      webSearch_20250305: sentinel("webSearch_20250305"),
      googleSearch: sentinel("googleSearch"),
    };
    const creator = vi.fn(() => instance);
    return { creator, instance };
  };
  const compatChatModel = vi.fn((modelId: string) => ({
    modelId,
    _compat: true,
  }));
  const mockCreateOpenAICompatible = {
    creator: vi.fn(() => ({ chatModel: compatChatModel })),
    chatModel: compatChatModel,
  };
  return {
    mockCreateOpenAI: makeMock(),
    mockCreateOpenAICompatible,
    mockCreateOpenRouter: makeMock(),
    mockCreateAmazonBedrock: makeMock(),
    mockCreateGoogleGenerativeAI: makeMock(),
    mockCreateAnthropic: makeMock(),
  };
});

vi.mock("@ai-sdk/openai", () => ({ createOpenAI: mockCreateOpenAI.creator }));
vi.mock("@ai-sdk/openai-compatible", () => ({
  createOpenAICompatible: mockCreateOpenAICompatible.creator,
}));
vi.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: mockCreateOpenRouter.creator,
}));
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: mockCreateAmazonBedrock.creator,
}));
vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: mockCreateGoogleGenerativeAI.creator,
}));
vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: mockCreateAnthropic.creator,
}));

import { ValidationError } from "../errors.ts";
import { compatProviderOptionsName, openProvider } from "./provider.ts";

const baseProvider = makeProviderRow({
  id: "p1",
  name: "Test",
  organizationId: "org-1",
  workspaceId: "ws-1",
  providerType: "OpenAI",
  modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
  apiKey: "sk-test",
  apiMode: "chat",
  searchSource: "native",
  taskModelId: "gpt-4",
  memoryExtractionModelId: "gpt-4",
});

const open = (provider: ProviderRow) =>
  openProvider(provider, { sessionId: "session-1" });

describe("openProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("opens an OpenAI SDK client with provider config", () => {
    open(baseProvider).languageModel(concrete("gpt-4"));
    expect(mockCreateOpenAI.creator).toHaveBeenCalledWith({
      baseURL: undefined,
      apiKey: "sk-test",
      headers: undefined,
      organization: undefined,
      project: undefined,
    });
  });

  it("routes chat-completions language model through openai-compatible", () => {
    open({
      ...baseProvider,
      apiMode: "chat",
      name: "vLLM Local",
      baseUrl: "http://localhost:8000/v1",
    }).languageModel(concrete("qwen3"));
    expect(mockCreateOpenAICompatible.creator).toHaveBeenCalledWith({
      name: "vLLM Local",
      baseURL: "http://localhost:8000/v1",
      apiKey: "sk-test",
      headers: undefined,
      includeUsage: true,
      supportsStructuredOutputs: true,
    });
    expect(mockCreateOpenAICompatible.chatModel).toHaveBeenCalledWith("qwen3");
    expect(mockCreateOpenAI.creator).toHaveBeenCalled();
  });

  it("falls back to OpenAI's endpoint for chat mode without a baseUrl", () => {
    open({
      ...baseProvider,
      apiMode: "chat",
      baseUrl: null,
    }).languageModel(concrete("gpt-4"));
    expect(mockCreateOpenAICompatible.creator).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: "https://api.openai.com/v1" }),
    );
  });

  it("uses the OpenAI Responses model when apiMode is responses", () => {
    open({
      ...baseProvider,
      apiMode: "responses",
    }).languageModel(concrete("gpt-4"));
    expect(mockCreateOpenAICompatible.creator).not.toHaveBeenCalled();
    expect(mockCreateOpenAI.instance).toHaveBeenCalledWith("gpt-4");
  });

  it("forwards OpenAI organization and project settings in both API modes", () => {
    const provider = {
      ...baseProvider,
      organization: "org-123",
      project: "proj-123",
      headers: { "X-Session": "${SESSION_ID}" },
    };

    open({ ...provider, apiMode: "responses" }).languageModel(
      concrete("gpt-4"),
    );
    expect(mockCreateOpenAI.creator).toHaveBeenLastCalledWith(
      expect.objectContaining({
        organization: "org-123",
        project: "proj-123",
        headers: { "X-Session": "session-1" },
      }),
    );

    open({ ...provider, apiMode: "chat" }).languageModel(concrete("gpt-4"));
    expect(mockCreateOpenAICompatible.creator).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: {
          "OpenAI-Organization": "org-123",
          "OpenAI-Project": "proj-123",
          "X-Session": "session-1",
        },
      }),
    );
  });

  it("gives the Bedrock SDK the ambient credential chain when enabled and the API key is blank", () => {
    vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
    open({
      ...baseProvider,
      providerType: "Bedrock",
      region: "us-gov-west-1",
      apiKey: "",
    });
    expect(mockCreateAmazonBedrock.creator).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apiKey: undefined,
        region: "us-gov-west-1",
        credentialProvider: expect.any(Function) as unknown,
      }),
    );
  });

  it("reuses one ambient credential chain across Providers so resolved credentials stay cached", () => {
    vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
    const bedrock = {
      ...baseProvider,
      providerType: "Bedrock" as const,
      region: "us-east-1",
      apiKey: "",
    };
    open(bedrock);
    open(bedrock);
    const [[first], [second]] = mockCreateAmazonBedrock.creator.mock
      .calls as unknown as [{ credentialProvider: unknown }][];
    expect(first.credentialProvider).toBeTypeOf("function");
    expect(second.credentialProvider).toBe(first.credentialProvider);
  });

  it("refuses a blank-key Bedrock Provider when ambient credentials are off", () => {
    expect(() =>
      open({
        ...baseProvider,
        providerType: "Bedrock",
        region: "us-east-1",
        apiKey: "",
      }),
    ).toThrow(ValidationError);
    expect(mockCreateAmazonBedrock.creator).not.toHaveBeenCalled();
  });

  it("does not pass the ambient credential chain when the API key is set", () => {
    vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
    open({
      ...baseProvider,
      providerType: "Bedrock",
      region: "us-east-1",
      apiKey: "sk-bedrock",
    });
    expect(mockCreateAmazonBedrock.creator).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apiKey: "sk-bedrock",
        credentialProvider: undefined,
      }),
    );
  });

  it("requires an explicit key before opening an existing Bedrock custom endpoint", () => {
    const provider = {
      ...baseProvider,
      providerType: "Bedrock" as const,
      region: "us-east-1",
      baseUrl: "https://proxy.example",
    };

    expect(() => open({ ...provider, apiKey: "" })).toThrow(
      "A custom Bedrock Base URL requires an API key",
    );
    expect(mockCreateAmazonBedrock.creator).not.toHaveBeenCalled();

    open(provider);
    expect(mockCreateAmazonBedrock.creator).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apiKey: provider.apiKey,
        baseURL: provider.baseUrl,
        credentialProvider: undefined,
      }),
    );
  });

  describe("OpenRouter app attribution", () => {
    const openRouter = (headers?: Record<string, string>) => {
      open({
        ...baseProvider,
        providerType: "OpenRouter" as const,
        headers: headers ?? null,
      }).languageModel(concrete("openai/gpt-4"));
      const [config] = mockCreateOpenRouter.creator.mock
        .calls[0] as unknown as [{ headers: Record<string, string> }];
      return config;
    };

    it("sends the Platypus attribution headers by default", () => {
      expect(openRouter().headers).toEqual({
        "HTTP-Referer": "https://github.com/willdady/platypus",
        "X-OpenRouter-Title": "Platypus",
        "X-OpenRouter-Categories": "personal-agent,general-chat",
      });
    });

    it("drops every default once a provider sets any attribution header", () => {
      expect(
        openRouter({
          "X-OpenRouter-Title": "Acme Corp",
          "HTTP-Referer": "https://acme.example",
        }).headers,
      ).toEqual({
        "X-OpenRouter-Title": "Acme Corp",
        "HTTP-Referer": "https://acme.example",
      });
    });

    it("sends no Platypus referer when a provider sets only a title", () => {
      expect(openRouter({ "X-OpenRouter-Title": "Acme Corp" }).headers).toEqual(
        {
          "X-OpenRouter-Title": "Acme Corp",
        },
      );
    });

    it("matches overrides case-insensitively, leaving one entry per header", () => {
      const headers = openRouter({
        "http-referer": "https://acme.example",
      }).headers;
      expect(headers).toEqual({ "http-referer": "https://acme.example" });
      expect(
        Object.keys(headers).filter((k) => k.toLowerCase() === "http-referer"),
      ).toHaveLength(1);
    });

    it("sends unrelated provider headers alongside the defaults", () => {
      expect(openRouter({ "X-Acme-Trace": "abc123" }).headers).toEqual({
        "HTTP-Referer": "https://github.com/willdady/platypus",
        "X-OpenRouter-Title": "Platypus",
        "X-OpenRouter-Categories": "personal-agent,general-chat",
        "X-Acme-Trace": "abc123",
      });
    });

    it("treats an empty HTTP-Referer as opting out of attribution entirely", () => {
      expect(
        openRouter({
          "HTTP-Referer": "",
          "X-OpenRouter-Title": "Ignored",
          "X-Acme-Trace": "abc123",
        }).headers,
      ).toEqual({ "X-Acme-Trace": "abc123" });
    });

    it("opts out on a differently-cased empty referer", () => {
      expect(openRouter({ "http-referer": "" }).headers).toEqual({});
    });

    it("treats a whitespace-only referer as blank", () => {
      expect(openRouter({ "HTTP-Referer": "   " }).headers).toEqual({});
    });

    it("opts out when any casing of the referer is blank", () => {
      expect(
        openRouter({
          "http-referer": "",
          "HTTP-Referer": "https://acme.example",
        }).headers,
      ).toEqual({});
    });

    it("passes a non-string header value through without crashing", () => {
      const headers = { "HTTP-Referer": null } as unknown as Record<
        string,
        string
      >;
      expect(openRouter(headers).headers).toEqual({ "HTTP-Referer": null });
    });
  });

  it.each([
    ["OpenAI", () => mockCreateOpenAI.creator],
    ["Bedrock", () => mockCreateAmazonBedrock.creator],
    ["Google", () => mockCreateGoogleGenerativeAI.creator],
    ["Anthropic", () => mockCreateAnthropic.creator],
  ])("does not add attribution headers for %s", (providerType, creator) => {
    open({
      ...baseProvider,
      providerType: providerType as ProviderRow["providerType"],
      apiMode: "responses",
    }).languageModel(concrete("some-model"));
    expect(creator()).toHaveBeenCalledWith(
      expect.objectContaining({ headers: undefined }),
    );
  });

  it("throws for unknown provider type", () => {
    expect(() =>
      open({
        ...baseProvider,
        providerType: "Unknown" as ProviderRow["providerType"],
      }),
    ).toThrow("Unrecognized provider type 'Unknown'");
  });

  const sentinelOf = (name: string, arg: unknown) => ({ sentinel: name, arg });

  it.each([
    {
      providerType: "OpenRouter",
      sdk: mockCreateOpenRouter,
      config: {},
      embedding: sentinelOf("textEmbeddingModel", "embed-1"),
      search: { web_search: sentinelOf("webSearch", {}) },
    },
    {
      providerType: "Bedrock",
      sdk: mockCreateAmazonBedrock,
      config: { region: "us-east-1" },
      embedding: sentinelOf("embeddingModel", "embed-1"),
      search: undefined,
    },
    {
      providerType: "Google",
      sdk: mockCreateGoogleGenerativeAI,
      config: {},
      embedding: sentinelOf("embeddingModel", "embed-1"),
      search: { google_search: sentinelOf("googleSearch", {}) },
    },
    {
      providerType: "Anthropic",
      sdk: mockCreateAnthropic,
      config: {},
      embedding: undefined,
      search: {
        web_search: sentinelOf("webSearch_20250305", { maxUses: 5 }),
      },
    },
    {
      providerType: "OpenAI",
      sdk: mockCreateOpenAI,
      config: {},
      embedding: sentinelOf("embeddingModel", "embed-1"),
      search: {
        web_search: sentinelOf("webSearch", {
          externalWebAccess: true,
          searchContextSize: "high",
        }),
      },
    },
  ] as const)(
    "wires every $providerType slot to its own SDK",
    ({ providerType, sdk, config, embedding, search }) => {
      const opened = open({
        ...baseProvider,
        providerType,
        apiMode: "responses",
        baseUrl: "https://llm.example.com",
        region: "us-east-1",
      });

      expect(sdk.creator).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: "https://llm.example.com",
          apiKey: "sk-test",
          ...config,
        }),
      );
      opened.languageModel(concrete("model-1"));
      expect(sdk.instance).toHaveBeenCalledWith("model-1");
      expect(opened.embeddingModel?.(concrete("embed-1"))).toEqual(embedding);
      expect(Object.hasOwn(opened, "embeddingModel")).toBe(!!embedding);
      expect(opened.searchTools?.()).toEqual(search);
      expect(Object.hasOwn(opened, "searchTools")).toBe(!!search);
    },
  );

  describe("Header placeholders", () => {
    const sessionHeaders = () => {
      const [config] = mockCreateOpenAI.creator.mock.calls[0] as unknown as [
        { headers: Record<string, string> },
      ];
      return config.headers;
    };

    it.each([
      ["a Chat turn", "chat-42"],
      ["a Trigger run", "run-abc"],
    ])(
      "replaces ${SESSION_ID} with the session id of %s",
      (_label, sessionId) => {
        openProvider(
          {
            ...baseProvider,
            headers: { "x-opencode-session": "sess-${SESSION_ID}" },
          },
          { sessionId },
        ).languageModel(concrete("gpt-4"));

        expect(sessionHeaders()).toEqual({
          "x-opencode-session": `sess-${sessionId}`,
        });
      },
    );

    it("replaces every occurrence and leaves header names untouched", () => {
      openProvider(
        {
          ...baseProvider,
          headers: {
            "${SESSION_ID}": "name-stays-${SESSION_ID}",
            "x-cost": "$5 for ${SESSION_ID}/${SESSION_ID}",
          },
        },
        { sessionId: "chat-42" },
      ).languageModel(concrete("gpt-4"));

      expect(sessionHeaders()).toEqual({
        "${SESSION_ID}": "name-stays-chat-42",
        "x-cost": "$5 for chat-42/chat-42",
      });
    });

    it("substitutes before OpenRouter's attribution defaults are merged", () => {
      openProvider(
        {
          ...baseProvider,
          providerType: "OpenRouter",
          headers: { "x-session": "sess-${SESSION_ID}" },
        },
        { sessionId: "chat-42" },
      ).languageModel(concrete("model-1"));

      const [config] = mockCreateOpenRouter.creator.mock
        .calls[0] as unknown as [{ headers: Record<string, string> }];
      expect(config.headers).toEqual({
        "HTTP-Referer": "https://github.com/willdady/platypus",
        "X-OpenRouter-Title": "Platypus",
        "X-OpenRouter-Categories": "personal-agent,general-chat",
        "x-session": "sess-chat-42",
      });
    });

    it("sends strings with no placeholder exactly as stored", () => {
      openProvider(
        {
          ...baseProvider,
          headers: { "x-cost": "$5", "x-plain": "plain" },
        },
        { sessionId: "chat-42" },
      ).languageModel(concrete("gpt-4"));

      expect(sessionHeaders()).toEqual({
        "x-cost": "$5",
        "x-plain": "plain",
      });
    });
  });
});

describe("compatProviderOptionsName", () => {
  it("keeps the name up to its first dot, as openai-compatible keys providerOptions", () => {
    expect(compatProviderOptionsName({ name: "vLLM .box.local" })).toBe("vLLM");
  });
});
