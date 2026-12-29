import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { APICallError } from "ai";
import {
  insertTimestamps,
  mockSession,
  resetMockDb,
  seedDb,
  type FakeDb,
  type Row,
  type Store,
} from "../test-utils.ts";
import app from "../server.ts";

// why: file-local, as the `ai` mock must be in place before `ai` is first imported
const { mockGenerateText, mockEmbed, mockCreateOpenAI } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockEmbed: vi.fn(),
  mockCreateOpenAI: vi.fn((_config: Record<string, unknown>) => {
    const languageModel = (modelId: string) => ({ modelId });
    return Object.assign(languageModel, {
      embeddingModel: (modelId: string) => ({ modelId }),
    });
  }),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: mockGenerateText, embed: mockEmbed };
});
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: mockCreateOpenAI }));

describe("Organization Provider Routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockGenerateText.mockReset();
    mockEmbed.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const orgId = "org-1";
  const baseUrl = `/organizations/${orgId}/providers`;
  const rejectedEmbeddingDimensions = {
    code: "unrecognized_keys",
    keys: ["embeddingDimensions"],
  };

  const json = (method: string, body: unknown) => ({
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

  const sharedProvider = (over: Row = {}): Row => ({
    id: "p1",
    name: "Org OpenAI",
    providerType: "OpenAI",
    apiKey: "sk-secret",
    organizationId: orgId,
    apiMode: "responses",
    searchSource: "native",
    modelIds: [{ id: "gpt-4" }],
    memoryExtractionModelId: "gpt-4",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...over,
  });

  const world = (
    role: "admin" | "member" = "admin",
    rows: Store = {},
  ): FakeDb =>
    seedDb(
      {
        organization_member: [
          { id: "m1", userId: "user-1", organizationId: orgId, role },
        ],
        workspace: [{ id: "ws-1", organizationId: orgId, ownerId: "user-1" }],
        provider: [
          sharedProvider(),
          sharedProvider({ id: "p-other-org", organizationId: "org-2" }),
        ],
        ...rows,
      },
      {
        unique: {
          provider: [
            {
              name: "unique_provider_name_org",
              columns: ["organizationId", "name"],
            },
          ],
        },
        defaults: { provider: insertTimestamps() },
      },
    );

  const idsOf = (fake: FakeDb) => fake.tables.provider.map((p) => p.id);

  describe("POST /", () => {
    const createBody = {
      name: "New OpenAI",
      providerType: "OpenAI",
      apiKey: "sk-123",
      apiMode: "responses" as const,
      searchSource: "native",
      modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4",
    };

    const post = (payload: unknown = createBody) =>
      app.request(baseUrl, json("POST", payload));

    it("should create org provider if org admin", async () => {
      mockSession();
      const fake = world("admin");

      const res = await app.request(baseUrl, json("POST", createBody));

      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        name: "New OpenAI",
        providerType: "OpenAI",
        organizationId: orgId,
        scope: "organization",
        apiKey: "sk-123",
        apiKeySet: { configured: true },
      });
      expect(fake.tables.provider).toHaveLength(3);
    });

    it("should fail if not org admin", async () => {
      mockSession();
      const fake = world("member");

      const res = await app.request(baseUrl, json("POST", createBody));

      expect(res.status).toBe(403);
      expect(fake.tables.provider).toHaveLength(2);
    });

    it("should return a Provider name error if the name already exists in the Organization", async () => {
      mockSession();
      const fake = world("admin");

      const res = await app.request(
        baseUrl,
        json("POST", { ...createBody, name: "Org OpenAI" }),
      );

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          {
            path: ["name"],
            message:
              'A Provider named "Org OpenAI" already exists in this Organization',
          },
        ],
      });
      expect(fake.tables.provider).toHaveLength(2);
    });

    it("rejects a blank-key Bedrock Provider when ambient credentials are off", async () => {
      mockSession();
      const fake = world("admin", { provider: [] });
      const modelId = "amazon.nova-lite-v1:0";

      const res = await post({
        ...createBody,
        providerType: "Bedrock",
        apiKey: "",
        region: "us-east-1",
        searchSource: "none",
        modelIds: [{ id: modelId, passthroughFileTypes: [] }],
        memoryExtractionModelId: modelId,
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          expect.objectContaining({
            path: ["apiKey"],
            message: "API key is required",
          }),
        ],
      });
      expect(fake.tables.provider).toHaveLength(0);
    });

    it("creates a blank-key Bedrock Provider when ambient credentials are enabled", async () => {
      vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
      mockSession();
      const fake = world("admin", { provider: [] });
      const modelId = "amazon.nova-lite-v1:0";

      const res = await post({
        ...createBody,
        providerType: "Bedrock",
        apiKey: "",
        region: "us-east-1",
        searchSource: "none",
        modelIds: [{ id: modelId, passthroughFileTypes: [] }],
        memoryExtractionModelId: modelId,
      });

      expect(res.status).toBe(201);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          providerType: "Bedrock",
          apiKey: "",
          region: "us-east-1",
        }),
      );
      expect(fake.tables.provider).toHaveLength(1);
    });

    it("stores and returns the memory extraction Job settings block (ADR-0045)", async () => {
      mockSession();
      const fake = world("admin", { provider: [] });
      const memoryExtractionModelSettings = {
        reasoningEffort: "low",
        seed: 7,
      };

      const res = await post({
        ...createBody,
        memoryExtractionModelSettings,
      });

      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        memoryExtractionModelSettings,
      });
      expect(fake.tables.provider[0]).toMatchObject({
        memoryExtractionModelSettings,
      });
    });

    it.each([
      ["a Temperature below zero", { temperature: -1 }],
      ["a Top-p above one", { topP: 2 }],
      ["an Effort step off the scale", { reasoningEffort: "extreme" }],
      ["a zero Thinking budget", { thinkingBudget: 0 }],
    ])(
      "rejects Job settings with %s",
      async (_, memoryExtractionModelSettings) => {
        mockSession();
        const fake = world("admin", { provider: [] });

        const res = await post({
          ...createBody,
          memoryExtractionModelSettings,
        });

        expect(res.status).toBe(400);
        expect(fake.tables.provider).toHaveLength(0);
      },
    );

    it("rejects a pointer model id that is not in the provider modelIds with the Test wording", async () => {
      mockSession();
      const fake = world("admin", { provider: [] });

      const res = await post({
        ...createBody,
        memoryExtractionModelId: "gpt-3.5",
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: 'Model "gpt-3.5" is not one of this Provider\'s models.',
      });
      expect(fake.tables.provider).toHaveLength(0);
    });

    it("rejects any scope in the body", async () => {
      mockSession();
      const fake = world("admin", { provider: [] });

      const res = await post({
        ...createBody,
        workspaceId: "ws-2",
        organizationId: orgId,
      });

      expect(res.status).toBe(400);
      expect(fake.tables.provider).toHaveLength(0);
    });

    it("refuses the removed embeddingDimensions setting", async () => {
      mockSession();
      const fake = world("admin", { provider: [] });

      const res = await post({
        ...createBody,
        embeddingDimensions: 1536,
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: [rejectedEmbeddingDimensions],
      });
      expect(fake.tables.provider).toHaveLength(0);
    });
  });

  describe("GET /", () => {
    const list = async () => {
      const res = await app.request(baseUrl);
      const body = (await res.json()) as { results: Row[] };
      return { status: res.status, results: body.results };
    };

    it("should list only this organization's Shared providers", async () => {
      mockSession();
      world("member");

      const { status, results } = await list();

      expect(status).toBe(200);
      expect(results.map((r) => r.id)).toEqual(["p1"]);
      expect(results).toEqual([
        expect.objectContaining({ scope: "organization" }),
      ]);
    });

    it("redacts apiKey for a non-admin member", async () => {
      mockSession();
      world("member");

      const [row] = (await list()).results;

      expect(row).not.toHaveProperty("apiKey");
      expect(row).toMatchObject({
        apiKeySet: { configured: true },
        headersSet: { configured: false },
      });
    });

    it("reveals apiKey to an org admin", async () => {
      mockSession();
      world("admin");

      const [row] = (await list()).results;

      expect(row.apiKey).toBe("sk-secret");
    });
  });

  describe("GET /:providerId", () => {
    it("should return org provider, redacted for a member", async () => {
      mockSession();
      world("member");

      const res = await app.request(`${baseUrl}/p1`);

      expect(res.status).toBe(200);
      const body = (await res.json()) as Row;
      expect(body).toMatchObject({
        id: "p1",
        name: "Org OpenAI",
        apiKeySet: { configured: true },
      });
      expect(body).not.toHaveProperty("apiKey");
    });

    it.each([["another organization's Provider", "p-other-org"]])(
      "returns 404 for %s",
      async (_label, id) => {
        mockSession();
        world("admin");

        const res = await app.request(`${baseUrl}/${id}`);
        expect(res.status).toBe(404);
      },
    );
  });

  describe("PUT /:providerId", () => {
    const updateBody = {
      name: "Renamed",
      providerType: "OpenAI",
      apiKey: "sk-123",
      apiMode: "responses" as const,
      searchSource: "native",
      modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4",
    };

    it("updates an org provider and returns the row", async () => {
      mockSession();
      const fake = world("admin");

      const res = await app.request(`${baseUrl}/p1`, json("PUT", updateBody));

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        id: "p1",
        name: "Renamed",
        organizationId: orgId,
        aliasRepoints: [],
        scope: "organization",
        apiKey: "sk-123",
        apiKeySet: { configured: true },
      });
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        name: "Renamed",
      });
    });

    it.each([
      ["missing", "missing"],
      ["another organization's Provider", "p-other-org"],
    ])("returns 404 for %s, without touching the write", async (_label, id) => {
      mockSession();
      const fake = world("admin");

      const res = await app.request(
        `${baseUrl}/${id}`,
        json("PUT", updateBody),
      );

      expect(res.status).toBe(404);
      expect(fake.tables.provider.map((p) => p.name)).not.toContain("Renamed");
      expect(fake.queries.some((q) => q.kind === "update")).toBe(false);
    });

    it("returns 403 for a non-admin", async () => {
      mockSession();
      const fake = world("member");

      const res = await app.request(`${baseUrl}/p1`, json("PUT", updateBody));

      expect(res.status).toBe(403);
      expect(fake.queries.some((q) => q.kind === "update")).toBe(false);
    });

    const put = (providerId: string, payload: unknown = updateBody) =>
      app.request(`${baseUrl}/${providerId}`, json("PUT", payload));

    it("refuses the removed embeddingDimensions setting", async () => {
      mockSession();
      const fake = world("admin");

      const res = await put("p1", {
        ...updateBody,
        embeddingDimensions: 1536,
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: [rejectedEmbeddingDimensions],
      });
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        name: "Org OpenAI",
      });
    });

    it("rejects clearing the key on a Bedrock Provider when ambient credentials are off", async () => {
      mockSession();
      const fake = world("admin", {
        provider: [
          sharedProvider({
            providerType: "Bedrock",
            apiKey: "sk-bedrock",
            region: "us-east-1",
            searchSource: "none",
          }),
        ],
      });
      const modelId = "amazon.nova-lite-v1:0";

      const res = await put("p1", {
        ...updateBody,
        providerType: "Bedrock",
        apiKey: "",
        region: "us-east-1",
        searchSource: "none",
        modelIds: [{ id: modelId, passthroughFileTypes: [] }],
        memoryExtractionModelId: modelId,
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          expect.objectContaining({
            path: ["apiKey"],
            message: "API key is required",
          }),
        ],
      });
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        apiKey: "sk-bedrock",
      });
    });

    it("allows clearing the key on a Bedrock Provider when ambient credentials are enabled", async () => {
      vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
      mockSession();
      const fake = world("admin", {
        provider: [
          sharedProvider({
            providerType: "Bedrock",
            apiKey: "sk-bedrock",
            region: "us-east-1",
            searchSource: "none",
          }),
        ],
      });
      const modelId = "amazon.nova-lite-v1:0";

      const res = await put("p1", {
        ...updateBody,
        providerType: "Bedrock",
        apiKey: "",
        region: "us-east-1",
        searchSource: "none",
        modelIds: [{ id: modelId, passthroughFileTypes: [] }],
        memoryExtractionModelId: modelId,
      });

      expect(res.status).toBe(200);
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        providerType: "Bedrock",
        apiKey: "",
      });
    });

    it("replaces and clears Job settings", async () => {
      mockSession();
      const fake = world("admin", {
        provider: [
          sharedProvider({
            memoryExtractionModelSettings: { seed: 1 },
          }),
        ],
      });

      const res = await put("p1", {
        ...updateBody,
        memoryExtractionModelSettings: { topK: 40 },
      });

      expect(res.status).toBe(200);
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        memoryExtractionModelSettings: { topK: 40 },
      });

      const cleared = await put("p1", {
        ...updateBody,
        memoryExtractionModelSettings: null,
      });

      expect(cleared.status).toBe(200);
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        memoryExtractionModelSettings: null,
      });
    });

    it("reports how many Agents and Sessions were repointed when an alias is removed", async () => {
      mockSession();
      const fake = world("admin", {
        provider: [
          sharedProvider({
            modelIds: [{ id: "gpt-4", alias: "flagship" }],
          }),
        ],
        agent: [
          { id: "a1", providerId: "p1", modelId: "alias:flagship" },
          { id: "a2", providerId: "p1", modelId: "alias:FLAGSHIP" },
          { id: "a3", providerId: "p9", modelId: "alias:flagship" },
          { id: "a4", providerId: "p1", modelId: "gpt-4" },
        ],
      });

      const res = await put("p1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          aliasRepoints: [{ alias: "flagship", modelId: "gpt-4", agents: 2 }],
        }),
      );
      expect(fake.tables.agent.map((row) => row.modelId)).toEqual([
        "gpt-4",
        "gpt-4",
        "alias:flagship",
        "gpt-4",
      ]);
    });

    it("rejects a changed pointer model id that is not in the provider modelIds", async () => {
      mockSession();
      const fake = world("admin");

      const res = await put("p1", {
        ...updateBody,
        memoryExtractionModelId: "gpt-3.5",
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: 'Model "gpt-3.5" is not one of this Provider\'s models.',
      });
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        name: "Org OpenAI",
      });
    });

    it("rejects any scope in the body", async () => {
      mockSession();
      const fake = world("admin");

      const res = await put("p1", {
        ...updateBody,
        workspaceId: "ws-2",
        organizationId: orgId,
      });

      expect(res.status).toBe(400);
      expect(fake.tables.provider.find((p) => p.id === "p1")).toMatchObject({
        name: "Org OpenAI",
      });
    });
  });

  describe("DELETE /:providerId", () => {
    const remove = (id = "p1") =>
      app.request(`${baseUrl}/${id}`, { method: "DELETE" });

    it("deletes an org provider if admin and not attached", async () => {
      mockSession();
      const fake = world("admin");

      const res = await remove();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ message: "Provider deleted" });
      expect(idsOf(fake)).toEqual(["p-other-org"]);
    });

    it("deletes the provider row without de-migrating aliases", async () => {
      mockSession();
      const fake = world("admin");

      const res = await remove();

      expect(res.status).toBe(200);
      expect(idsOf(fake)).not.toContain("p1");
    });

    it.each([["another organization's Provider", "p-other-org"]])(
      "returns 404 for %s, leaving it in place",
      async (_label, id) => {
        mockSession();
        const fake = world("admin");

        const res = await remove(id);

        expect(res.status).toBe(404);
        expect(idsOf(fake)).toEqual(["p1", "p-other-org"]);
      },
    );

    it("returns 409 naming the agents that still use the provider", async () => {
      mockSession();
      const fake = world("admin", {
        agent: [
          { id: "a1", workspaceId: "ws-1", providerId: "p1", name: "Helper" },
          { id: "a2", workspaceId: "ws-1", providerId: "p1", name: "Writer" },
        ],
      });

      const res = await remove();

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error:
          'Cannot delete: this provider is used by 2 agents ("Helper", "Writer"). Delete them or switch them to another provider first.',
      });
      expect(fake.tables.provider).toHaveLength(2);
      expect(fake.execute).not.toHaveBeenCalled();
    });

    it("returns 409 when the provider is attached to a workspace", async () => {
      mockSession();
      const fake = world("admin", {
        attachment: [
          {
            id: "att-1",
            workspaceId: "ws-1",
            resourceType: "provider",
            resourceId: "p1",
          },
        ],
      });

      const res = await remove();

      expect(res.status).toBe(409);
      expect(idsOf(fake)).toContain("p1");
    });

    it("returns 409 when the provider is listed in a blueprint", async () => {
      mockSession();
      const fake = world("admin", {
        blueprint_item: [
          {
            id: "bpi-1",
            blueprintId: "bp-1",
            resourceType: "provider",
            resourceId: "p1",
          },
        ],
      });

      const res = await remove();

      expect(res.status).toBe(409);
      expect(idsOf(fake)).toContain("p1");
    });

    it("returns 403 for a non-admin", async () => {
      mockSession();
      const fake = world("member");

      const res = await remove();

      expect(res.status).toBe(403);
      expect(idsOf(fake)).toContain("p1");
    });
  });

  describe("POST /test", () => {
    const testBody = (over: Record<string, unknown> = {}) => ({
      name: "Org OpenAI",
      providerType: "OpenAI",
      apiKey: "sk-unsaved",
      apiMode: "responses",
      modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
      modelId: "gpt-4",
      ...over,
    });

    const probe = (payload: unknown = testBody()) =>
      app.request(`${baseUrl}/test`, json("POST", payload));

    it("tests the unsaved config without needing a stored Provider", async () => {
      mockSession();
      world("admin");
      mockGenerateText.mockResolvedValue({ text: "ok" });

      const res = await probe();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        modelId: "gpt-4",
        sessionIdSubstituted: false,
      });
      expect(mockCreateOpenAI.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({ apiKey: "sk-unsaved" }),
      );
    });

    it("rejects testing a blank-key Bedrock Provider when ambient credentials are off", async () => {
      mockSession();
      world("admin");
      const modelId = "amazon.nova-lite-v1:0";

      const res = await probe(
        testBody({
          providerType: "Bedrock",
          apiKey: "",
          region: "us-east-1",
          searchSource: "none",
          modelIds: [{ id: modelId }],
          modelId,
        }),
      );

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          expect.objectContaining({
            path: ["apiKey"],
            message: "API key is required",
          }),
        ],
      });
      expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it("tests a Bedrock connection without an API key when ambient credentials are enabled", async () => {
      vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
      mockSession();
      world("admin");
      mockGenerateText.mockResolvedValue({ text: "ok" });
      const modelId = "amazon.nova-lite-v1:0";

      const res = await probe(
        testBody({
          providerType: "Bedrock",
          apiKey: undefined,
          region: "us-east-1",
          searchSource: "none",
          modelIds: [{ id: modelId }],
          modelId,
        }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        modelId,
        sessionIdSubstituted: false,
      });
      expect(mockGenerateText).toHaveBeenCalledOnce();
    });

    it("replaces ${SESSION_ID} in a header value with the fixed test id", async () => {
      mockSession();
      world("admin");
      mockGenerateText.mockResolvedValue({ text: "ok" });

      const res = await probe(
        testBody({ headers: { "x-session": "sess-${SESSION_ID}" } }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({ success: true, sessionIdSubstituted: true }),
      );
      expect(mockCreateOpenAI.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({
          headers: { "x-session": "sess-provider-connection-test" },
        }),
      );
    });

    it("reports a rejected API key with the vendor's message", async () => {
      mockSession();
      world("admin");
      mockGenerateText.mockRejectedValue(
        new APICallError({
          message: "Incorrect API key provided: sk-test.",
          url: "https://api.openai.com/v1/responses",
          requestBodyValues: {},
          statusCode: 401,
        }),
      );

      const res = await probe();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: false,
        modelId: "gpt-4",
        failureClass: "api-key-rejected",
        message: "Incorrect API key provided: sk-test.",
        sessionIdSubstituted: false,
      });
    });

    it.each([
      {
        label: "a 404",
        error: new APICallError({
          message: "The model `gpt-5` does not exist.",
          url: "https://api.openai.com/v1/responses",
          requestBodyValues: {},
          statusCode: 404,
        }),
        failureClass: "model-not-available",
      },
      {
        label: "a vendor's own model-not-found wording on a 400",
        error: new APICallError({
          message: "Model 'gpt-5' not found",
          url: "https://api.openai.com/v1/responses",
          requestBodyValues: {},
          statusCode: 400,
        }),
        failureClass: "model-not-available",
      },
      {
        label: "a 400 naming the Responses API",
        error: new APICallError({
          message: "Unknown route /v1/responses. Use /v1/chat/completions.",
          url: "http://vllm.local/v1/responses",
          requestBodyValues: {},
          statusCode: 400,
        }),
        failureClass: "api-mode-wrong",
      },
      {
        label: "a rate limit",
        error: new APICallError({
          message: "Rate limit reached for gpt-4.",
          url: "https://api.openai.com/v1/responses",
          requestBodyValues: {},
          statusCode: 429,
        }),
        failureClass: "rate-limited",
      },
      {
        label: "a server error",
        error: new APICallError({
          message: "Internal server error",
          url: "https://api.openai.com/v1/responses",
          requestBodyValues: {},
          statusCode: 500,
        }),
        failureClass: "unknown",
      },
    ])("reports $label as $failureClass", async ({ error, failureClass }) => {
      mockSession();
      world("admin");
      mockGenerateText.mockRejectedValue(error);

      const res = await probe();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({ success: false, failureClass }),
      );
    });

    it("reports a failed connection as an unreachable Base URL", async () => {
      mockSession();
      world("admin");
      const failure = new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), {
          code: "ENOTFOUND",
        }),
      });
      mockGenerateText.mockRejectedValue(failure);

      const res = await probe();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: false,
        modelId: "gpt-4",
        failureClass: "base-url-unreachable",
        message: "fetch failed",
        sessionIdSubstituted: false,
      });
    });

    it("reports a server that accepts the connection and never answers", async () => {
      mockSession();
      world("admin");
      vi.useFakeTimers();
      try {
        mockGenerateText.mockReturnValue(new Promise(() => {}));
        const pending = probe();
        await vi.advanceTimersByTimeAsync(20_000);
        const res = await pending;

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(
          expect.objectContaining({
            success: false,
            failureClass: "base-url-unreachable",
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("refuses a model the Provider does not list, without calling it", async () => {
      mockSession();
      world("admin");

      const res = await probe(testBody({ modelId: "gpt-5" }));

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(
        'Model "gpt-5" is not one of this Provider\'s models.',
      );
      expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it("tests a half-filled form whose save-only fields are absent", async () => {
      mockSession();
      world("admin");
      mockGenerateText.mockResolvedValue({ text: "ok" });

      const res = await probe({
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        modelId: "gpt-4",
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({ success: true }),
      );
    });

    it("resolves an alias reference in the tested model", async () => {
      mockSession();
      world("admin");
      mockGenerateText.mockResolvedValue({ text: "ok" });

      const res = await probe(
        testBody({
          modelIds: [{ id: "gpt-4", alias: "fast", passthroughFileTypes: [] }],
          modelId: "alias:fast",
        }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        modelId: "alias:fast",
        sessionIdSubstituted: false,
      });
      expect(mockGenerateText.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({ model: { modelId: "gpt-4" } }),
      );
    });

    it("also tests an embedding model from the form's typed id", async () => {
      mockSession();
      world("admin");
      mockEmbed.mockResolvedValue({ embedding: [0.1, 0.2, 0.3] });

      const res = await probe({
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        kind: "embedding",
        modelId: "text-embedding-3-small",
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        modelId: "text-embedding-3-small",
        dimensions: 3,
        sessionIdSubstituted: false,
      });
      expect(mockGenerateText).not.toHaveBeenCalled();
      expect(mockEmbed).toHaveBeenCalledWith(
        expect.objectContaining({
          model: { modelId: "text-embedding-3-small" },
          // why: one attempt; a retry only slows reporting a bad key or URL
          maxRetries: 0,
        }),
      );
    });

    it("refuses the removed embeddingDimensions setting on a test request", async () => {
      mockSession();
      world("admin");

      const res = await probe({
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        kind: "embedding",
        modelId: "text-embedding-3-small",
        embeddingDimensions: 1536,
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: [rejectedEmbeddingDimensions],
      });
      expect(mockEmbed).not.toHaveBeenCalled();
    });

    it("reports a rejected API key for an embedding test too", async () => {
      mockSession();
      world("admin");
      mockEmbed.mockRejectedValue(
        new APICallError({
          message: "Incorrect API key provided: sk-test.",
          url: "https://api.openai.com/v1/embeddings",
          requestBodyValues: {},
          statusCode: 401,
        }),
      );

      const res = await probe({
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        kind: "embedding",
        modelId: "text-embedding-3-small",
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: false,
        modelId: "text-embedding-3-small",
        failureClass: "api-key-rejected",
        message: "Incorrect API key provided: sk-test.",
        sessionIdSubstituted: false,
      });
    });

    it("says a Provider has no embedding model without sending a request", async () => {
      mockSession();
      world("admin");

      const res = await probe({
        providerType: "Anthropic",
        apiKey: "sk-ant-test",
        apiMode: "responses",
        kind: "embedding",
        modelId: "text-embedding-3-small",
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: false,
        modelId: "text-embedding-3-small",
        failureClass: "embeddings-unsupported",
        message: "Provider type 'Anthropic' does not support text embeddings.",
        sessionIdSubstituted: false,
      });
      expect(mockEmbed).not.toHaveBeenCalled();
      expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it("gives an embedding test the embedding path's 30 seconds", async () => {
      mockSession();
      world("admin");
      vi.useFakeTimers();
      try {
        mockEmbed.mockReturnValue(new Promise(() => {}));
        let settled = false;
        const pending = (async () => {
          const response = await probe({
            providerType: "OpenAI",
            apiKey: "sk-test",
            apiMode: "responses",
            kind: "embedding",
            modelId: "text-embedding-3-small",
          });
          settled = true;
          return response;
        })();
        // why: the session test gives up at 20 seconds; the embedding path waits 30
        await vi.advanceTimersByTimeAsync(20_000);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(10_000);
        const res = await pending;

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(
          expect.objectContaining({
            success: false,
            failureClass: "base-url-unreachable",
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 403 for a non-admin", async () => {
      mockSession();
      world("member");

      const res = await probe();

      expect(res.status).toBe(403);
      expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it("returns 403 for a caller outside the Organization", async () => {
      mockSession();
      world("admin", {
        organization_member: [
          {
            id: "m1",
            userId: "user-1",
            organizationId: "org-2",
            role: "admin",
          },
        ],
      });

      const res = await probe();

      expect(res.status).toBe(403);
      expect(mockGenerateText).not.toHaveBeenCalled();
    });
  });
});
