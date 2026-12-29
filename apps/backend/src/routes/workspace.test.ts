import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { z } from "zod";
import {
  dbError,
  mockSession,
  resetMockDb,
  seedDb,
  useTempDiskStorage,
  putStoredFiles,
  isStored,
  type Store,
} from "../test-utils.ts";
import type { FakeDbOptions } from "../fake-db.ts";
import { mockLogger } from "../test-setup.ts";
import { getStorage } from "../storage/index.ts";
import app from "../server.ts";
import { transferWorkspace } from "../services/workspace-transfer.ts";
import { ValidationError } from "../errors.ts";
import { getSandboxBackend, registerSandboxBackend } from "../sandbox/index.ts";

if (!getSandboxBackend("docker")) {
  registerSandboxBackend({
    backend: "docker",
    name: "Docker",
    configSchema: z.record(z.string(), z.unknown()),
    credentialsSchema: z.record(z.string(), z.unknown()),
    create: () => {
      throw new Error("not used in this test");
    },
  });
}

const { mockCancelRun } = vi.hoisted(() => ({ mockCancelRun: vi.fn() }));
vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: mockCancelRun }));

vi.mock("../services/workspace-transfer.ts", () => ({
  transferWorkspace: vi.fn(),
}));
const transferWorkspaceMock = vi.mocked(transferWorkspace);

// why: every world seeds same-named rows in org-2, so a lookup missing its tenant filter fails
describe("Workspace Routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockCancelRun.mockReset();
    transferWorkspaceMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

  const ws1 = (over: Store[string][number] = {}) => ({
    id: "ws-1",
    name: "WS 1",
    organizationId: "org-1",
    ownerId: "user-1",
    mcpSelfManagement: false,
    inboundTriggersAllowed: false,
    ...over,
  });

  const world = (
    options: {
      role?: "admin" | "member";
      workspace?: Store[string][number];
      rows?: Store;
      db?: FakeDbOptions;
    } = {},
  ) => {
    const { role = "member", rows = {} } = options;
    return seedDb(
      {
        organization_member: [
          { id: "m1", userId: "user-1", organizationId: "org-1", role },
          {
            id: "m2",
            userId: "member-2",
            organizationId: "org-1",
            role: "member",
          },
          {
            id: "m3",
            userId: "outsider",
            organizationId: "org-2",
            role: "member",
          },
        ],
        workspace: [
          ws1(options.workspace),
          { id: "ws-x", name: "WS 1", organizationId: "org-2", ownerId: "u-x" },
        ],
        ...rows,
      },
      {
        ...options.db,
        unique: {
          ...options.db?.unique,
          provider: [
            ...(options.db?.unique?.provider ?? []),
            {
              name: "unique_provider_name_org",
              columns: ["organizationId", "name"],
            },
          ],
        },
      },
    );
  };

  describe("POST /organizations/:orgId/workspaces", () => {
    const post = (body: unknown) =>
      app.request("/organizations/org-1/workspaces", json("POST", body));

    it("should create workspace for an org admin", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({ name: "New Workspace" });

      expect(res.status).toBe(201);
      const created = fake.tables.workspace.at(-1);
      expect(await res.json()).toEqual(created);
      expect(created).toMatchObject({
        name: "New Workspace",
        ownerId: "user-1",
        organizationId: "org-1",
      });
    });

    it("should return 403 for a regular member", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "member" });

      const res = await post({ name: "New Workspace" });

      expect(res.status).toBe(403);
      expect(fake.tables.workspace).toHaveLength(2);
    });

    it("should let an admin assign a different owner who is a member", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({ name: "Member Workspace", ownerId: "member-2" });

      expect(res.status).toBe(201);
      expect(fake.tables.workspace.at(-1)).toMatchObject({
        ownerId: "member-2",
        organizationId: "org-1",
      });
    });

    it("should return 400 when the assigned owner is a member of another org only", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({ name: "Member Workspace", ownerId: "outsider" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Owner must be a member of the organization",
      });
      expect(fake.tables.workspace).toHaveLength(2);
    });

    it("locks the owner's membership until the Workspace is created", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({ name: "Member Workspace", ownerId: "member-2" });

      expect(res.status).toBe(201);
      const lock = fake.queries.findIndex((q) => q.lock === "share");
      expect(fake.queries[lock]).toEqual({
        kind: "select",
        table: "organization_member",
        lock: "share",
      });
      expect(lock).toBeLessThan(
        fake.queries.findIndex(
          (q) => q.kind === "insert" && q.table === "workspace",
        ),
      );
    });

    it("lets a super admin with no membership create their own Workspace", async () => {
      mockSession({ id: "super-1", role: "admin" });
      const fake = world();

      const res = await post({ name: "Mine" });

      expect(res.status).toBe(201);
      expect(fake.tables.workspace.at(-1)).toMatchObject({
        ownerId: "super-1",
        organizationId: "org-1",
      });
    });

    it("binds a workspace to the authorized organization", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({
        name: "Bound Workspace",
        organizationId: "org-2",
      });

      expect(res.status).toBe(400);
      expect(fake.tables.workspace.map((w) => w.name)).not.toContain(
        "Bound Workspace",
      );
    });
  });

  describe("POST /organizations/:orgId/workspaces with provisioned resources", () => {
    const post = (body: unknown) =>
      app.request("/organizations/org-1/workspaces", json("POST", body));

    const provider = {
      name: "OpenAI",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses" as const,
      searchSource: "native",
      modelIds: [{ id: "gpt-5" }],
      memoryExtractionModelId: "gpt-5",
    };

    const sharedProviders = {
      provider: [
        { id: "shared-1", organizationId: "org-1", workspaceId: null },
        { id: "elsewhere", organizationId: "org-2", workspaceId: null },
      ],
    };

    const provisioned = {
      name: "Ready",
      provider,
      sharedProviderIds: ["shared-1"],
      sandbox: { name: "Local", backend: "docker" },
    };

    it("creates the Workspace, its Provider, Attachments and Sandbox", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });

      const res = await post(provisioned);

      expect(res.status).toBe(201);
      const created = fake.tables.workspace.at(-1)!;
      expect(created).toMatchObject({ name: "Ready", organizationId: "org-1" });
      expect(created).not.toHaveProperty("provider");
      expect(created).not.toHaveProperty("sandbox");
      expect(fake.tables.provider.at(-1)).toMatchObject({
        name: "OpenAI",
        organizationId: "org-1",
      });
      expect(fake.tables.provider.at(-1)).not.toHaveProperty("workspaceId");
      expect(fake.tables.attachment).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            workspaceId: created.id,
            resourceType: "provider",
            resourceId: "shared-1",
          }),
          expect.objectContaining({
            workspaceId: created.id,
            resourceType: "provider",
            resourceId: fake.tables.provider.at(-1)!.id,
          }),
        ]),
      );
      expect(fake.tables.attachment).toHaveLength(2);
      expect(fake.tables.sandbox).toEqual([
        expect.objectContaining({ name: "Local", workspaceId: created.id }),
      ]);
    });

    it("creates neither the Workspace nor the Provider when the Provider name is already used in the Organization", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        role: "admin",
        rows: {
          provider: [
            { ...sharedProviders.provider[0], name: "OpenAI" },
            sharedProviders.provider[1],
          ],
        },
      });

      const res = await post(provisioned);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          {
            path: ["provider", "name"],
            message:
              'A Provider named "OpenAI" already exists in this Organization',
          },
        ],
      });
      expect(fake.tables.workspace).toHaveLength(2);
      expect(fake.tables.provider).toHaveLength(2);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.attachment ?? []).toEqual([]);
    });

    const memorySharedProviders = {
      provider: [
        {
          id: "shared-memory",
          organizationId: "org-1",
          workspaceId: null,
          name: "Shared Memory",
          providerType: "OpenAI",
          memoryExtractionModelId: "gpt-5",
          embeddingModelId: "text-embedding-3-small",
        },
        {
          id: "shared-bare",
          organizationId: "org-1",
          workspaceId: null,
          name: "Shared Bare",
          providerType: "OpenAI",
          memoryExtractionModelId: "",
          embeddingModelId: null,
        },
      ],
    };

    it("turns Memory on with the Provider created in the same request", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });

      const res = await post({
        name: "Remembering",
        provider: {
          ...provider,
          embeddingModelId: "text-embedding-3-small",
        },
        memory: { source: "new" },
      });

      expect(res.status).toBe(201);
      const createdProvider = fake.tables.provider.at(-1)!;
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        memoryExtractionProviderId: createdProvider.id,
        memoryEmbeddingProviderId: createdProvider.id,
      });
      expect(fake.tables.workspace.at(-1)).toMatchObject({
        memoryExtractionProviderId: createdProvider.id,
        memoryEmbeddingProviderId: createdProvider.id,
      });
    });

    it("leaves the embedding Provider unset when the new Provider has no embedding model", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });

      const res = await post({
        name: "Remembering",
        provider,
        memory: { source: "new" },
      });

      expect(res.status).toBe(201);
      const createdProvider = fake.tables.provider.at(-1)!;
      expect(await res.json()).toMatchObject({
        memoryExtractionProviderId: createdProvider.id,
        memoryEmbeddingProviderId: null,
      });
    });

    it("turns Memory on with a chosen Shared Provider", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: memorySharedProviders });

      const res = await post({
        name: "Remembering",
        sharedProviderIds: ["shared-memory", "shared-bare"],
        memory: { source: "shared", providerId: "shared-memory" },
      });

      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        memoryExtractionProviderId: "shared-memory",
        memoryEmbeddingProviderId: "shared-memory",
      });
      expect(fake.tables.workspace.at(-1)).toMatchObject({
        memoryExtractionProviderId: "shared-memory",
        memoryEmbeddingProviderId: "shared-memory",
      });
    });

    it("refuses Memory from a new Provider when the request creates none, writing nothing", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: memorySharedProviders });

      const res = await post({
        name: "Remembering",
        memory: { source: "new" },
      });

      expect(res.status).toBe(400);
      expect(fake.queries.some((query) => query.kind === "insert")).toBe(false);
      expect(fake.tables.workspace).toHaveLength(2);
    });

    it("refuses Memory from a Shared Provider that is not attached, writing nothing", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: memorySharedProviders });

      const res = await post({
        name: "Remembering",
        sharedProviderIds: ["shared-bare"],
        memory: { source: "shared", providerId: "shared-memory" },
      });

      expect(res.status).toBe(400);
      expect(fake.queries.some((query) => query.kind === "insert")).toBe(false);
      expect(fake.tables.workspace).toHaveLength(2);
    });

    it("refuses Memory from the new Provider when it has no Memory extraction model, writing nothing", async () => {
      mockSession({ id: "user-1", role: "user" });
      let insertedProviderId = "";
      const fake = world({
        role: "admin",
        rows: sharedProviders,
        db: {
          onInsert: (table, row) => {
            if (table === "provider") insertedProviderId = String(row.id);
          },
        },
      });

      const res = await post({
        name: "Remembering",
        provider: { ...provider, memoryExtractionModelId: "" },
        memory: { source: "new" },
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: `Invalid memory provider settings: memoryExtractionProviderId ${insertedProviderId} does not have a memory extraction model configured`,
      });
      expect(fake.tables.workspace).toHaveLength(2);
      expect(fake.tables.provider).toHaveLength(2);
    });

    it("refuses Memory from a Shared Provider with no Memory extraction model, writing nothing", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: memorySharedProviders });

      const res = await post({
        name: "Remembering",
        sharedProviderIds: ["shared-bare"],
        memory: { source: "shared", providerId: "shared-bare" },
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "Invalid memory provider settings: memoryExtractionProviderId shared-bare does not have a memory extraction model configured",
      });
      expect(fake.tables.workspace).toHaveLength(2);
      expect(fake.tables.provider).toHaveLength(2);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.attachment ?? []).toEqual([]);
    });

    it("keeps the provisioned Provider's memory extraction Job settings", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });
      const memoryExtractionModelSettings = { temperature: 0.1 };

      const res = await post({
        name: "Ready",
        provider: {
          ...provider,
          memoryExtractionModelSettings,
        },
      });

      expect(res.status).toBe(201);
      expect(fake.tables.provider.at(-1)).toMatchObject({
        memoryExtractionModelSettings,
      });
    });

    it("rejects unsupported settings in the nested Provider before provisioning", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });

      const res = await post({
        name: "Ready",
        provider: {
          ...provider,
          providerType: "Anthropic",
          embeddingModelId: "old-embedding",
        },
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: [
          expect.objectContaining({
            path: ["provider", "embeddingModelId"],
            message:
              "Provider type 'Anthropic' does not support text embeddings.",
          }),
        ],
      });
      expect(fake.tables.workspace).toHaveLength(2);
      expect(fake.tables.provider).toHaveLength(2);
    });

    it.each([undefined, " "])(
      "rejects a blank-key Bedrock Provider in a new Workspace when ambient credentials are off (apiKey %j)",
      async (apiKey) => {
        mockSession({ id: "user-1", role: "user" });
        const fake = world({ role: "admin", rows: sharedProviders });

        const res = await post({
          name: "Ready",
          provider: {
            ...provider,
            providerType: "Bedrock",
            apiKey,
            region: "us-gov-west-1",
            searchSource: "none",
          },
        });

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          error: [
            expect.objectContaining({
              path: ["provider", "apiKey"],
              message: "API key is required",
            }),
          ],
        });
        expect(fake.tables.provider).toHaveLength(2);
      },
    );

    it.each([undefined, " "])(
      "provisions a Bedrock Provider with API key input %j when ambient credentials are enabled",
      async (apiKey) => {
        vi.stubEnv("BEDROCK_ALLOW_AMBIENT_CREDENTIALS", "true");
        mockSession({ id: "user-1", role: "user" });
        const fake = world({ role: "admin", rows: sharedProviders });

        const res = await post({
          name: "Ready",
          provider: {
            ...provider,
            providerType: "Bedrock",
            apiKey,
            region: "us-gov-west-1",
            searchSource: "none",
          },
        });

        expect(res.status).toBe(201);
        expect(fake.tables.provider.at(-1)).toMatchObject({
          providerType: "Bedrock",
          apiKey: "",
          region: "us-gov-west-1",
        });
      },
    );

    it("writes nothing when a later step of the transaction fails", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        role: "admin",
        rows: sharedProviders,
        db: {
          onInsert: (table) => {
            if (table === "sandbox") throw dbError();
          },
        },
      });

      const res = await post(provisioned);

      expect(res.status).toBe(500);
      expect(fake.tables.workspace).toHaveLength(2);
      expect(fake.tables.provider).toHaveLength(2);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.attachment ?? []).toEqual([]);
    });

    it("returns 404 and writes nothing when a Shared Provider is not in this org", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", rows: sharedProviders });

      const res = await post({
        name: "Ready",
        sharedProviderIds: ["elsewhere"],
      });

      expect(res.status).toBe(404);
      expect(fake.queries.some((q) => q.kind === "insert")).toBe(false);
    });

    it("returns 400 and writes nothing when the Sandbox is invalid", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({
        name: "Ready",
        provider,
        sandbox: {
          name: "Local",
          backend: "docker",
          adminEnv: { TOKEN: "a" },
          userEnv: { TOKEN: "b" },
        },
      });

      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(/TOKEN/);
      expect(fake.queries.some((q) => q.kind === "insert")).toBe(false);
    });

    it("returns 400 and writes nothing when the provisioned sandbox backend is unregistered", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await post({
        name: "Ready",
        provider,
        sandbox: { name: "Local", backend: "ghost-backend" },
      });

      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        "Sandbox backend 'ghost-backend' is not registered",
      );
      expect(fake.queries.some((q) => q.kind === "insert")).toBe(false);
    });
  });

  describe("GET /organizations/:orgId/workspaces", () => {
    const seedWorkspaces = (role: "admin" | "member") =>
      seedDb({
        organization_member: [
          { id: "m1", userId: "user-1", organizationId: "org-1", role },
        ],
        workspace: [
          { id: "ws-a", organizationId: "org-1", ownerId: "user-1" },
          { id: "ws-b", organizationId: "org-1", ownerId: "user-2" },
          { id: "ws-c", organizationId: "org-2", ownerId: "user-1" },
        ],
      });

    const listIds = async () => {
      const res = await app.request("/organizations/org-1/workspaces");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { results: { id: string }[] };
      return body.results.map((w) => w.id);
    };

    it("should return all of the org's workspaces for org admin", async () => {
      mockSession({ id: "user-1", role: "user" });
      seedWorkspaces("admin");

      expect(await listIds()).toEqual(["ws-a", "ws-b"]);
    });

    it("should return only owned workspaces for regular member", async () => {
      mockSession({ id: "user-1", role: "user" });
      seedWorkspaces("member");

      expect(await listIds()).toEqual(["ws-a"]);
    });
  });

  describe("GET /organizations/:orgId/workspaces/:workspaceId", () => {
    it("should return workspace", async () => {
      mockSession({ id: "user-1", role: "user" });
      world();

      const res = await app.request("/organizations/org-1/workspaces/ws-1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(ws1());
    });

    it("returns 404 for a workspace of another organization", async () => {
      mockSession({ id: "user-1", role: "user" });
      world({ role: "admin" });

      const res = await app.request("/organizations/org-1/workspaces/ws-x");
      expect(res.status).toBe(404);
    });

    it("should return 404 if workspace not found", async () => {
      mockSession({ id: "user-1", role: "user" });
      world();

      const res = await app.request("/organizations/org-1/workspaces/ws-9");
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /organizations/:orgId/workspaces/:workspaceId", () => {
    const put = (body: Record<string, unknown>) =>
      app.request(
        "/organizations/org-1/workspaces/ws-1",
        json("PUT", { name: "My Workspace", ...body }),
      );

    const ownProvider = (over: Store[string][number] = {}) => ({
      id: "provider-1",
      providerType: "OpenAI",
      organizationId: "org-1",
      ...over,
    });

    const ownAttachment = {
      id: "att-provider-1",
      workspaceId: "ws-1",
      resourceType: "provider",
      resourceId: "provider-1",
    };

    const otherOrgProvider = {
      id: "provider-other-org",
      organizationId: "org-2",
      memoryExtractionModelId: "model-x",
      embeddingModelId: "embed-x",
    };

    it("lets the owner dismiss the Memory note", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world();

      const res = await put({ memoryNoteDismissed: true });

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ memoryNoteDismissed: true });
      expect(fake.tables.workspace[0]).toMatchObject({
        memoryNoteDismissed: true,
      });
      expect(fake.tables.workspace[1]).not.toHaveProperty(
        "memoryNoteDismissed",
        true,
      );
    });

    it("dismisses the Memory note without changing other settings", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        role: "admin",
        workspace: {
          context: "Keep me",
          memoryExtractionProviderId: "provider-1",
          memoryEmbeddingProviderId: "provider-1",
          mcpSelfManagement: true,
          inboundTriggersAllowed: true,
        },
      });

      const res = await put({
        context: undefined,
        memoryExtractionProviderId: undefined,
        memoryEmbeddingProviderId: undefined,
        mcpSelfManagement: undefined,
        inboundTriggersAllowed: undefined,
        memoryNoteDismissed: true,
      });

      expect(res.status).toBe(200);
      expect(fake.tables.workspace[0]).toMatchObject({
        context: "Keep me",
        memoryExtractionProviderId: "provider-1",
        memoryEmbeddingProviderId: "provider-1",
        memoryNoteDismissed: true,
        mcpSelfManagement: true,
        inboundTriggersAllowed: true,
      });
    });

    it("should update workspace if owner", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world();

      const res = await put({ name: "Updated WS" });

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        id: "ws-1",
        name: "Updated WS",
      });
      expect(fake.tables.workspace.map((w) => w.name)).toEqual([
        "Updated WS",
        "WS 1",
      ]);
    });

    it("strips delegation flags from a non-admin owner's update", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world();

      const res = await put({
        mcpSelfManagement: true,
        inboundTriggersAllowed: true,
      });

      expect(res.status).toBe(200);
      expect(fake.tables.workspace[0]).toMatchObject({
        name: "My Workspace",
        mcpSelfManagement: false,
        inboundTriggersAllowed: false,
      });
    });

    it("refuses the removed providerSelfManagement field", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin" });

      const res = await put({ providerSelfManagement: true });

      expect(res.status).toBe(400);
      expect(fake.tables.workspace[0]).toEqual(ws1());
    });

    it("lets an org admin set delegation flags", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({ role: "admin", workspace: { ownerId: "member-2" } });

      const res = await put({
        mcpSelfManagement: true,
        inboundTriggersAllowed: true,
      });

      expect(res.status).toBe(200);
      expect(fake.tables.workspace[0]).toMatchObject({
        mcpSelfManagement: true,
        inboundTriggersAllowed: true,
      });
    });

    it.each([
      [
        "extraction",
        "memoryExtractionProviderId",
        "Invalid memory provider settings: memoryExtractionProviderId provider-other-org not found",
      ],
      [
        "embedding",
        "memoryEmbeddingProviderId",
        "Invalid memory provider settings: memoryEmbeddingProviderId provider-other-org not found",
      ],
    ])(
      "rejects a memory %s provider of another organization",
      async (_kind, field, error) => {
        mockSession({ id: "user-1", role: "user" });
        const fake = world({ rows: { provider: [otherOrgProvider] } });

        const res = await put({ [field]: "provider-other-org" });

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error });
        expect(fake.tables.workspace[0]).toEqual(ws1());
      },
    );

    it.each([
      [
        "extraction",
        "memoryExtractionProviderId",
        "Invalid memory provider settings: memoryExtractionProviderId provider-1 does not have a memory extraction model configured",
      ],
      [
        "embedding",
        "memoryEmbeddingProviderId",
        "Invalid memory provider settings: memoryEmbeddingProviderId provider-1 does not have an embedding model configured",
      ],
    ])(
      "rejects a memory %s provider without the needed model",
      async (_kind, field, error) => {
        mockSession({ id: "user-1", role: "user" });
        const fake = world({
          rows: { provider: [ownProvider()], attachment: [ownAttachment] },
        });

        const res = await put({ [field]: "provider-1" });

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error });
        expect(fake.tables.workspace[0]).toEqual(ws1());
      },
    );

    it("names both memory providers when both are invalid", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        rows: {
          provider: [ownProvider(), otherOrgProvider],
          attachment: [ownAttachment],
        },
      });

      const res = await put({
        memoryExtractionProviderId: "provider-1",
        memoryEmbeddingProviderId: "provider-other-org",
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "Invalid memory provider settings: memoryExtractionProviderId provider-1 does not have a memory extraction model configured; memoryEmbeddingProviderId provider-other-org not found",
      });
      expect(fake.tables.workspace[0]).toEqual(ws1());
    });

    it.each([
      [
        "extraction",
        "memoryExtractionProviderId",
        { memoryExtractionModelId: "model-x" },
      ],
      [
        "embedding",
        "memoryEmbeddingProviderId",
        { embeddingModelId: "embed-x" },
      ],
    ])(
      "accepts a workspace-visible memory %s provider that has the model",
      async (_kind, field, models) => {
        mockSession({ id: "user-1", role: "user" });
        const fake = world({
          rows: {
            provider: [ownProvider(models)],
            attachment: [ownAttachment],
          },
        });

        const res = await put({ [field]: "provider-1" });

        expect(res.status).toBe(200);
        expect(fake.tables.workspace[0]).toMatchObject({
          [field]: "provider-1",
        });
      },
    );

    it("rejects a memory provider attached only to another Workspace", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        rows: {
          provider: [ownProvider({ memoryExtractionModelId: "model-x" })],
          attachment: [{ ...ownAttachment, workspaceId: "ws-2" }],
        },
      });

      const res = await put({ memoryExtractionProviderId: "provider-1" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "Invalid memory provider settings: memoryExtractionProviderId provider-1 not found",
      });
      expect(fake.tables.workspace[0]).toEqual(ws1());
    });
  });

  describe("DELETE /organizations/:orgId/workspaces/:workspaceId", () => {
    it("should delete workspace if owner", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world();

      const res = await app.request("/organizations/org-1/workspaces/ws-1", {
        method: "DELETE",
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ message: "Workspace deleted" });
      expect(fake.tables.workspace.map((w) => w.id)).toEqual(["ws-x"]);
      expect(
        fake.queries.filter((q) => q.kind === "delete").map((q) => q.table),
      ).toEqual(["trigger", "agent", "workspace"]);
    });

    it("leaves the Workspace's Providers in the Organization and deletes no Provider rows", async () => {
      mockSession({ id: "user-1", role: "user" });
      const fake = world({
        rows: {
          provider: [{ id: "provider-1", organizationId: "org-1" }],
          attachment: [
            {
              id: "att-provider-1",
              workspaceId: "ws-1",
              resourceType: "provider",
              resourceId: "provider-1",
            },
          ],
        },
      });

      const res = await app.request("/organizations/org-1/workspaces/ws-1", {
        method: "DELETE",
      });

      expect(res.status).toBe(200);
      expect(fake.tables.provider.map((p) => p.id)).toContain("provider-1");
      expect(
        fake.queries.some((q) => q.kind === "delete" && q.table === "provider"),
      ).toBe(false);
    });

    describe("stored files", () => {
      useTempDiskStorage();

      const inside = [
        "org-1/ws-1/chat-1/msg-1/0-aaaaaaaa.png",
        "org-1/ws-1/chat-2/msg-1/0-bbbbbbbb.png",
        "org-1/ws-1/del-1/msg-1/0-dddddddd.png",
      ];
      const avatar = "agents/agent-1/avatar-a.webp";
      const outside = [
        "org-1/ws-10/chat-3/msg-1/0-cccccccc.png",
        "agents/agent-2/avatar-b.webp",
      ];

      const seed = (options?: FakeDbOptions) =>
        seedDb(
          {
            organization_member: [
              {
                id: "m1",
                userId: "user-1",
                organizationId: "org-1",
                role: "member",
              },
            ],
            workspace: [
              { id: "ws-1", organizationId: "org-1", ownerId: "user-1" },
              { id: "ws-10", organizationId: "org-1", ownerId: "user-1" },
            ],
            agent: [
              { id: "agent-1", workspaceId: "ws-1", avatarKey: avatar },
              { id: "agent-2", workspaceId: "ws-10", avatarKey: outside[1] },
              { id: "agent-3", workspaceId: "ws-1", avatarKey: null },
            ],
          },
          options,
        );

      it("removes the Workspace's files and its Agents' avatars, and nothing else", async () => {
        mockSession({ id: "user-1", role: "user" });
        seed();
        await putStoredFiles([...inside, avatar, ...outside]);

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        for (const key of [...inside, avatar]) {
          expect(await isStored(key)).toBe(false);
        }
        for (const key of outside) {
          expect(await isStored(key)).toBe(true);
        }
      });

      it("removes a delegated Session's files with its Workspace, and leaves another Workspace's alone", async () => {
        mockSession({ id: "user-1", role: "user" });
        seed();
        const delegated = "org-1/ws-1/del-1/msg-1/0-dddddddd.png";
        const other = "org-1/ws-10/del-2/msg-1/0-eeeeeeee.png";
        await putStoredFiles([delegated, other]);

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await isStored(delegated)).toBe(false);
        expect(await isStored(other)).toBe(true);
      });

      it("leaves storage untouched when the DB delete fails", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed({
          onQuery: (query) => {
            if (query.kind === "delete") throw dbError();
          },
        });
        await putStoredFiles([...inside, avatar]);

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(500);
        expect(fake.tables.workspace.map((row) => row.id)).toEqual([
          "ws-1",
          "ws-10",
        ]);
        for (const key of [...inside, avatar]) {
          expect(await isStored(key)).toBe(true);
        }
      });

      it("cancels a live Session run, waits for it to stop, then clears everything it wrote", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        fake.tables.agent_session = [
          {
            id: "chat-live",
            workspaceId: "ws-1",
            title: "Live",
            status: "running",
            runHeartbeatAt: new Date(),
          },
        ];
        await putStoredFiles([...inside, avatar]);
        let stopped = false;
        let deletedBeforeStop = false;
        const duringGrace = "org-1/ws-1/chat-live/reply/0-cccccccc.png";
        mockCancelRun.mockImplementation((runId: string) => {
          expect(runId).toBe("chat-live");
          setTimeout(() => {
            deletedBeforeStop = !fake.tables.workspace.some(
              (row) => row.id === "ws-1",
            );
            void putStoredFiles([duringGrace]).then(() => {
              stopped = true;
              fake.tables.agent_session[0].status = "cancelled";
            });
          }, 30);
          return Promise.resolve();
        });

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Workspace deleted" });
        expect(mockCancelRun).toHaveBeenCalledWith("chat-live", {
          workspaceId: "ws-1",
        });
        expect(stopped).toBe(true);
        expect(deletedBeforeStop).toBe(false);
        expect(await isStored(duringGrace)).toBe(false);
        for (const key of [...inside, avatar]) {
          expect(await isStored(key)).toBe(false);
        }
      });

      it("cancels a live Trigger run and waits for it to stop", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        fake.tables.trigger = [{ id: "t-1", workspaceId: "ws-1" }];
        fake.tables.trigger_run = [
          {
            id: "run-live",
            triggerId: "t-1",
            status: "running",
            startedAt: new Date(),
          },
        ];
        let stopped = false;
        mockCancelRun.mockImplementation((runId: string) => {
          expect(runId).toBe("run-live");
          setTimeout(() => {
            stopped = true;
            fake.tables.trigger_run[0].status = "cancelled";
          }, 30);
          return Promise.resolve();
        });

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Workspace deleted" });
        expect(stopped).toBe(true);
        expect(mockCancelRun).toHaveBeenCalledWith("run-live", {
          workspaceId: "ws-1",
        });
        expect(fake.tables.workspace.map((row) => row.id)).toEqual(["ws-10"]);
      });

      it("cancels a live A2A Task by its Turn and waits for it to stop", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        fake.tables.agent_session = [
          {
            id: "chat-a2a",
            workspaceId: "ws-1",
            title: "A2A",
            status: "running",
            runHeartbeatAt: new Date(),
          },
        ];
        fake.tables.a2a_task = [
          {
            id: "task-1",
            agentSessionId: "chat-a2a",
            messageId: "msg-a",
            state: null,
          },
        ];
        let stopped = false;
        mockCancelRun.mockImplementation((runId: string, options?: unknown) => {
          expect(runId).toBe("chat-a2a");
          expect(options).toEqual({ turnId: "msg-a", workspaceId: "ws-1" });
          setTimeout(() => {
            stopped = true;
            fake.tables.agent_session[0].status = "cancelled";
          }, 30);
          return Promise.resolve();
        });

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Workspace deleted" });
        expect(stopped).toBe(true);
        expect(mockCancelRun).toHaveBeenCalledWith("chat-a2a", {
          turnId: "msg-a",
          workspaceId: "ws-1",
        });
        expect(fake.tables.workspace.map((row) => row.id)).toEqual(["ws-10"]);
      });

      it("does not cancel a Session run whose heartbeat has gone stale", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        fake.tables.agent_session = [
          {
            id: "chat-stale",
            workspaceId: "ws-1",
            title: "Stale",
            status: "running",
            runHeartbeatAt: new Date(Date.now() - 61_000),
          },
        ];

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Workspace deleted" });
        expect(mockCancelRun).not.toHaveBeenCalled();
        expect(fake.tables.workspace.map((row) => row.id)).toEqual(["ws-10"]);
      });

      it("does not wait for a Trigger run that never started a Session", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        fake.tables.trigger = [{ id: "t-1", workspaceId: "ws-1" }];
        fake.tables.trigger_run = [
          {
            id: "run-stale",
            triggerId: "t-1",
            status: "running",
            startedAt: new Date(Date.now() - 61_000),
          },
        ];

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Workspace deleted" });
        expect(mockCancelRun).not.toHaveBeenCalled();
        expect(fake.tables.workspace.map((row) => row.id)).toEqual(["ws-10"]);
      });

      it("still succeeds, and logs, when storage fails after the DB delete", async () => {
        mockSession({ id: "user-1", role: "user" });
        const fake = seed();
        vi.spyOn(getStorage(), "deletePrefix").mockRejectedValue(
          new Error("storage down"),
        );

        const res = await app.request("/organizations/org-1/workspaces/ws-1", {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(fake.tables.workspace.map((row) => row.id)).toEqual(["ws-10"]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.objectContaining({ prefix: "org-1/ws-1/" }),
          "Failed to delete files from storage",
        );
      });
    });
  });

  describe("POST /organizations/:orgId/workspaces/:workspaceId/transfer", () => {
    const transferWorld = () =>
      seedDb({
        organization_member: [
          {
            id: "m-admin",
            userId: "admin-1",
            organizationId: "org-1",
            role: "admin",
          },
          {
            id: "m-old",
            userId: "u-old",
            organizationId: "org-1",
            role: "member",
          },
          {
            id: "m-new",
            userId: "u-new",
            organizationId: "org-1",
            role: "member",
          },
        ],
        workspace: [{ id: "ws-1", organizationId: "org-1", ownerId: "u-old" }],
      });
    const transfer = (body: unknown) =>
      app.request(
        "/organizations/org-1/workspaces/ws-1/transfer",
        json("POST", body),
      );

    it("transfers the Workspace for an Org Admin, naming them to the new Owner", async () => {
      mockSession({ id: "admin-1", name: "Ada", role: "user" });
      transferWorld();

      const res = await transfer({ newOwnerId: "u-new", keepHistory: false });

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ id: "ws-1" });
      expect(transferWorkspaceMock).toHaveBeenCalledWith({
        orgId: "org-1",
        workspaceId: "ws-1",
        newOwnerId: "u-new",
        keepHistory: false,
        transferredBy: "Ada",
      });
    });

    it.each([
      ["the current Owner", "u-old"],
      ["another member", "u-new"],
    ])("refuses %s with 403", async (_, id) => {
      mockSession({ id, role: "user" });
      transferWorld();

      const res = await transfer({ newOwnerId: "u-new", keepHistory: true });

      expect(res.status).toBe(403);
      expect(transferWorkspaceMock).not.toHaveBeenCalled();
    });

    it("answers 400 when the recipient is refused", async () => {
      mockSession({ id: "admin-1", role: "user" });
      transferWorld();
      transferWorkspaceMock.mockRejectedValue(
        new ValidationError("New Owner must be a member of the organization"),
      );

      const res = await transfer({ newOwnerId: "u-out", keepHistory: true });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "New Owner must be a member of the organization",
      });
    });

    it("answers 400 without a history choice", async () => {
      mockSession({ id: "admin-1", role: "user" });
      transferWorld();

      const res = await transfer({ newOwnerId: "u-new" });

      expect(res.status).toBe(400);
      expect(transferWorkspaceMock).not.toHaveBeenCalled();
    });

    it("refuses the old Owner once the Workspace is someone else's", async () => {
      mockSession({ id: "u-old", role: "user" });
      const fake = transferWorld();
      fake.tables.workspace[0].ownerId = "u-new";

      const res = await app.request("/organizations/org-1/workspaces/ws-1");

      expect(res.status).toBe(403);
    });
  });
});
