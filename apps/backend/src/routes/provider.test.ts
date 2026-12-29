import { describe, it, expect, beforeEach, vi } from "vitest";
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

describe("Workspace Provider Routes", () => {
  let fake: FakeDb;

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  const orgId = "org-1";
  const workspaceId = "ws-1";
  const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/providers`;

  const world = (options: { role?: "admin" | "member"; rows?: Store } = {}) => {
    const { role = "member", rows = {} } = options;
    return seedDb(
      {
        organization_member: [
          { id: "m1", userId: "user-1", organizationId: orgId, role },
        ],
        workspace: [
          {
            id: workspaceId,
            name: "Alpha",
            organizationId: orgId,
            ownerId: "user-1",
          },
          {
            id: "ws-2",
            name: "Beta",
            organizationId: orgId,
            ownerId: "user-1",
          },
        ],
        ...rows,
      },
      { defaults: { provider: insertTimestamps() } },
    );
  };

  const orgProvider = (over: Row = {}): Row => ({
    id: "p1",
    name: "Org OpenAI",
    providerType: "OpenAI",
    apiKey: "sk-secret",
    headers: { Authorization: "Bearer secret-header" },
    organizationId: orgId,
    apiMode: "responses",
    searchSource: "native",
    modelIds: [{ id: "gpt-4" }],
    memoryExtractionModelId: "gpt-4",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...over,
  });

  const attached = (resourceId: string, workspace = workspaceId): Row => ({
    id: `att-${resourceId}-${workspace}`,
    workspaceId: workspace,
    resourceType: "provider",
    resourceId,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  });

  const ownProvider = orgProvider();
  const otherProvider = orgProvider({ id: "p-other", name: "Other" });
  const otherOrgProvider = orgProvider({
    id: "p-other-org",
    name: "Elsewhere",
    organizationId: "org-2",
  });

  const worldWithProviders = (role: "admin" | "member" = "member") =>
    world({
      role,
      rows: {
        provider: [ownProvider, otherProvider, otherOrgProvider],
        attachment: [
          attached("p1"),
          attached("p1", "ws-2"),
          attached("p-other", "ws-2"),
          // why: an attachment to a Provider of another Organization is ignored
          attached("p-other-org"),
        ],
      },
    });

  describe("removed Workspace write endpoints", () => {
    const createBody = {
      name: "OpenAI",
      providerType: "OpenAI",
      apiKey: "sk-123",
      apiMode: "responses" as const,
      searchSource: "native",
      modelIds: [{ id: "gpt-4" }],
      memoryExtractionModelId: "gpt-4",
    };

    it.each([
      ["POST /", "POST", `${baseUrl}`],
      ["PUT /:providerId", "PUT", `${baseUrl}/p1`],
      ["DELETE /:providerId", "DELETE", `${baseUrl}/p1`],
      ["POST /test", "POST", `${baseUrl}/test`],
    ])("returns 404 for %s", async (_label, method, url) => {
      mockSession();
      fake = worldWithProviders("admin");

      const res = await app.request(url, {
        method,
        ...(method !== "DELETE" && {
          body: JSON.stringify(createBody),
          headers: { "Content-Type": "application/json" },
        }),
      });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Not Found" });
      expect(fake.tables.provider).toHaveLength(3);
    });

    it("returns 404 for the removed write endpoints even to a Workspace Owner", async () => {
      mockSession();
      fake = worldWithProviders("member");

      const res = await app.request(baseUrl, {
        method: "POST",
        body: JSON.stringify(createBody),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(404);
      expect(fake.tables.provider).toHaveLength(3);
    });
  });

  describe("GET /", () => {
    it("lists only attached Providers of this Organization", async () => {
      mockSession();
      worldWithProviders();

      const res = await app.request(baseUrl);

      expect(res.status).toBe(200);
      const body = (await res.json()) as { results: Row[] };
      expect(body.results.map((r) => r.id)).toEqual(["p1"]);
      expect(body.results[0]).toMatchObject({ scope: "organization" });
      expect(body.results[0]).not.toHaveProperty("workspaceId");
    });

    it("never reveals the API key or custom headers to the Owner", async () => {
      mockSession();
      worldWithProviders();

      const res = await app.request(baseUrl);

      const [row] = ((await res.json()) as { results: Row[] }).results;
      expect(row).not.toHaveProperty("apiKey");
      expect(row).not.toHaveProperty("headers");
      expect(row).toMatchObject({
        apiKeySet: { configured: true },
        headersSet: { configured: true },
      });
    });

    it("also redacts credentials from an Org Admin reading through the Workspace", async () => {
      mockSession();
      worldWithProviders("admin");

      const res = await app.request(baseUrl);

      const [row] = ((await res.json()) as { results: Row[] }).results;
      expect(row).not.toHaveProperty("apiKey");
      expect(row).not.toHaveProperty("headers");
      expect(row).toMatchObject({
        apiKeySet: { configured: true },
        headersSet: { configured: true },
      });
    });
  });

  describe("GET /:providerId", () => {
    it("returns an attached Provider with scope and redacted credentials", async () => {
      mockSession();
      worldWithProviders();

      const res = await app.request(`${baseUrl}/p1`);

      expect(res.status).toBe(200);
      const body = (await res.json()) as Row;
      expect(body).toEqual(
        expect.objectContaining({
          id: "p1",
          name: "Org OpenAI",
          scope: "organization",
          apiKeySet: { configured: true },
          headersSet: { configured: true },
        }),
      );
      expect(body).not.toHaveProperty("apiKey");
      expect(body).not.toHaveProperty("headers");
      expect(body).not.toHaveProperty("workspaceId");
    });

    it("returns 404 for another Organization's Provider even if an attachment names it", async () => {
      mockSession();
      worldWithProviders();

      const res = await app.request(`${baseUrl}/p-other-org`);

      expect(res.status).toBe(404);
    });

    it("returns 404 for a Provider attached only to another Workspace", async () => {
      mockSession();
      worldWithProviders();

      const res = await app.request(`${baseUrl}/p-other`);

      expect(res.status).toBe(404);
    });
  });

  describe("attach and detach permissions", () => {
    const attach = () =>
      app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/attachments`,
        {
          method: "POST",
          body: JSON.stringify({
            resourceType: "provider",
            resourceId: "p-other",
          }),
          headers: { "Content-Type": "application/json" },
        },
      );

    const detach = () =>
      app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/attachments/provider/p1`,
        { method: "DELETE" },
      );

    it("refuses a Workspace Owner who is not an Org Admin", async () => {
      mockSession();
      const fake = worldWithProviders("member");

      expect((await attach()).status).toBe(403);
      expect((await detach()).status).toBe(403);
      expect(fake.tables.attachment).toHaveLength(4);
    });

    it("lets an Org Admin attach and detach", async () => {
      mockSession();
      const fake = worldWithProviders("admin");

      expect((await attach()).status).toBe(201);
      expect(fake.tables.attachment).toHaveLength(5);
      expect((await detach()).status).toBe(200);
      expect(fake.tables.attachment).toHaveLength(4);
    });
  });
});
