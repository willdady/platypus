import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type FakeDb,
  type Store,
} from "../test-utils.ts";
import app from "../server.ts";
import { deleteAvatar, storeAvatar } from "../services/avatar.ts";

vi.mock("../services/avatar.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/avatar.ts")>()),
  storeAvatar: vi.fn(),
  deleteAvatar: vi.fn(),
}));

describe("Organization Agent Routes", () => {
  let fake: FakeDb;

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  const orgId = "org-1";
  const baseUrl = `/organizations/${orgId}/agents`;

  const agentRow = (id: string, over: Store[string][number] = {}) => ({
    id,
    name: id,
    description: "An agent",
    providerId: "p1",
    modelId: "m1",
    organizationId: orgId,
    workspaceId: null,
    avatarKey: null,
    subAgentIds: [],
    ...over,
  });

  const world = (
    options: { role?: "admin" | "member"; rows?: Store } = {},
  ): FakeDb => {
    const { role = "admin", rows = {} } = options;
    return seedDb({
      organization_member: [
        { id: "m1", userId: "user-1", organizationId: orgId, role },
      ],
      workspace: [
        { id: "ws-1", organizationId: orgId },
        { id: "ws-9", organizationId: "org-2" },
      ],
      agent: [
        agentRow("agent-1", { name: "Shared Agent", avatarKey: "old" }),
        agentRow("ws-agent", { workspaceId: "ws-1" }),
        agentRow("foreign", { organizationId: "org-2" }),
      ],
      provider: [
        {
          id: "p1",
          name: "Shared Provider",
          organizationId: orgId,
          workspaceId: null,
          modelIds: [{ id: "m1", passthroughFileTypes: [] }],
        },
        {
          id: "ws-p",
          name: "WS Provider",
          organizationId: null,
          workspaceId: "ws-1",
        },
        {
          id: "foreign-p",
          name: "Foreign Provider",
          organizationId: null,
          workspaceId: "ws-9",
        },
      ],
      ...rows,
    });
  };

  const find = (id: string) => fake.tables.agent.find((a) => a.id === id);

  describe("GET /", () => {
    it("lists only this Organization's Shared agents, for any member", async () => {
      mockSession();
      fake = world({ role: "member" });

      const res = await app.request(baseUrl);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        results: [
          expect.objectContaining({
            id: "agent-1",
            name: "Shared Agent",
            scope: "organization",
          }),
        ],
      });
    });
  });

  describe("GET /:agentId", () => {
    it("returns an org agent", async () => {
      mockSession();
      fake = world({ role: "member" });

      const res = await app.request(`${baseUrl}/agent-1`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          id: "agent-1",
          organizationId: orgId,
          scope: "organization",
        }),
      );
    });

    it.each(["missing", "foreign", "ws-agent"])(
      "returns 404 for %s, which is not a Shared agent here",
      async (id) => {
        mockSession();
        fake = world({ role: "member" });

        const res = await app.request(`${baseUrl}/${id}`);
        expect(res.status).toBe(404);
      },
    );
  });

  describe("PUT /:agentId", () => {
    const put = (id: string, over: Record<string, unknown> = {}) =>
      app.request(`${baseUrl}/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: "Renamed",
          description: "A shared agent",
          providerId: "p1",
          modelId: "m1",
          ...over,
        }),
        headers: { "Content-Type": "application/json" },
      });

    it("updates an org agent if org admin and references stay shared", async () => {
      mockSession();
      fake = world();

      const res = await put("agent-1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({ id: "agent-1", name: "Renamed" }),
      );
      expect(find("agent-1")).toMatchObject({
        name: "Renamed",
        description: "A shared agent",
      });
    });

    it("blocks an update that references a workspace-private resource", async () => {
      mockSession();
      fake = world();

      const res = await put("agent-1", { providerId: "ws-p" });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({
        error:
          "A shared agent may only reference other shared (organization-scoped) resources: WS Provider (provider)",
      });
      expect(find("agent-1")).toMatchObject({ name: "Shared Agent" });
    });

    it.each(["foreign-p", "no-such-provider"])(
      "names %s only by id, so another org's Provider name does not leak",
      async (providerId) => {
        mockSession();
        fake = world();

        const res = await put("agent-1", { providerId });

        expect(await res.json()).toEqual({
          error: `A shared agent may only reference other shared (organization-scoped) resources: ${providerId} (provider)`,
        });
      },
    );

    it.each(["missing", "foreign", "ws-agent"])(
      "returns 404 and writes nothing for %s, which is not visible here",
      async (id) => {
        mockSession();
        fake = world();

        const res = await put(id);

        expect(res.status).toBe(404);
        expect(fake.tables.agent.map((a) => a.name)).not.toContain("Renamed");
      },
    );

    it("rejects a self-assigned sub-agent", async () => {
      mockSession();
      fake = world();

      const res = await put("agent-1", { subAgentIds: ["agent-1"] });

      expect(res.status).toBe(400);
      expect(find("agent-1")).toMatchObject({ name: "Shared Agent" });
    });

    it("rejects a modelId the org Provider does not enable and leaves the agent unchanged", async () => {
      mockSession();
      fake = world();

      const res = await put("agent-1", { modelId: "ghost" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "The primary model 'ghost' is not enabled for provider 'Shared Provider'.",
      });
      expect(find("agent-1")).toMatchObject({
        name: "Shared Agent",
        providerId: "p1",
        modelId: "m1",
      });
    });

    it("returns 403 for a non-admin", async () => {
      mockSession();
      fake = world({ role: "member" });

      const res = await put("agent-1");

      expect(res.status).toBe(403);
      expect(find("agent-1")).toMatchObject({ name: "Shared Agent" });
    });
  });

  describe("DELETE /:agentId", () => {
    const del = (id: string) =>
      app.request(`${baseUrl}/${id}`, { method: "DELETE" });

    it("deletes an unattached org agent, scrubs references and removes its avatar", async () => {
      mockSession();
      fake = world({
        rows: {
          agent: [
            agentRow("agent-1", { avatarKey: "agents/agent-1/avatar-x.webp" }),
            agentRow("parent", { subAgentIds: ["agent-1", "other"] }),
          ],
        },
      });

      const res = await del("agent-1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ message: "Agent deleted" });
      expect(find("agent-1")).toBeUndefined();
      expect(find("parent")?.subAgentIds).toEqual(["other"]);
      expect(deleteAvatar).toHaveBeenCalledWith("agents/agent-1/avatar-x.webp");
    });

    it.each(["foreign", "ws-agent"])(
      "returns 404 and keeps %s, which is not a Shared agent here",
      async (id) => {
        mockSession();
        fake = world();

        const res = await del(id);

        expect(res.status).toBe(404);
        expect(find(id)).toBeDefined();
      },
    );

    it("returns 409 when the agent is attached to a workspace", async () => {
      mockSession();
      fake = world({
        rows: {
          attachment: [
            {
              id: "att-1",
              workspaceId: "ws-1",
              resourceType: "agent",
              resourceId: "agent-1",
            },
          ],
        },
      });

      const res = await del("agent-1");
      expect(res.status).toBe(409);
      expect(find("agent-1")).toBeDefined();
    });

    it("returns 409 when the agent is listed in a blueprint", async () => {
      mockSession();
      fake = world({
        rows: {
          blueprint_item: [
            { id: "bpi-1", resourceType: "agent", resourceId: "agent-1" },
          ],
        },
      });

      const res = await del("agent-1");
      expect(res.status).toBe(409);
      expect(find("agent-1")).toBeDefined();
    });

    it("returns 403 for a non-admin", async () => {
      mockSession();
      fake = world({ role: "member" });

      const res = await del("agent-1");
      expect(res.status).toBe(403);
      expect(find("agent-1")).toBeDefined();
    });
  });

  describe("avatar routes", () => {
    it("POST avatar rejects a body over the limit before reading it", async () => {
      mockSession();
      fake = world();
      const form = new FormData();
      form.append(
        "file",
        new File([new Uint8Array(6 * 1024 * 1024)], "a.png", {
          type: "image/png",
        }),
      );

      const res = await app.request(`${baseUrl}/agent-1/avatar`, {
        method: "POST",
        body: form,
      });

      expect(res.status).toBe(400);
      expect(storeAvatar).not.toHaveBeenCalled();
    });

    const upload = (id = "agent-1") => {
      const form = new FormData();
      form.append("file", new File(["x"], "a.png", { type: "image/png" }));
      return app.request(`${baseUrl}/${id}/avatar`, {
        method: "POST",
        body: form,
      });
    };

    it("POST avatar returns 403 for a non-admin", async () => {
      mockSession();
      fake = world({ role: "member" });

      const res = await app.request(`${baseUrl}/agent-1/avatar`, {
        method: "POST",
      });
      expect(res.status).toBe(403);
    });

    it("POST avatar stores the upload and persists its key on the Shared agent", async () => {
      mockSession();
      fake = world();
      vi.mocked(storeAvatar).mockResolvedValue({ ok: true, key: "new" });

      const res = await upload();

      expect(res.status).toBe(200);
      expect(storeAvatar).toHaveBeenCalledWith(
        expect.any(File),
        "agent-1",
        "old",
      );
      expect(find("agent-1")?.avatarKey).toBe("new");
    });

    it("POST avatar returns 400 when the upload is rejected", async () => {
      mockSession();
      fake = world();
      vi.mocked(storeAvatar).mockResolvedValue({
        ok: false,
        error: "Invalid file type",
      });

      const res = await upload();

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid file type" });
      expect(find("agent-1")?.avatarKey).toBe("old");
    });

    it.each(["missing", "ws-agent"])(
      "POST avatar 404s for %s, which is not a Shared agent here",
      async (id) => {
        mockSession();
        fake = world();

        const res = await upload(id);

        expect(res.status).toBe(404);
        expect(storeAvatar).not.toHaveBeenCalled();
      },
    );

    it("DELETE avatar clears the avatar for an org admin", async () => {
      mockSession();
      fake = world();

      const res = await app.request(`${baseUrl}/agent-1/avatar`, {
        method: "DELETE",
      });

      expect(res.status).toBe(200);
      expect(deleteAvatar).toHaveBeenCalledWith("old");
      expect(find("agent-1")?.avatarKey).toBeNull();
    });

    it("DELETE avatar 404s when the org agent does not exist", async () => {
      mockSession();
      fake = world();

      const res = await app.request(`${baseUrl}/missing/avatar`, {
        method: "DELETE",
      });
      expect(res.status).toBe(404);
      expect(deleteAvatar).not.toHaveBeenCalled();
    });
  });
});
