import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
  type Store,
} from "../test-utils.ts";
import app from "../server.ts";
import { RUN_HEARTBEAT_STALE_MS } from "../runs/agent-session-run-heartbeat.ts";

vi.mock("../services/avatar.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/avatar.ts")>()),
  storeAvatar: vi.fn(),
  deleteAvatar: vi.fn(),
}));

const orgId = "org-1";
const workspaceId = "ws-1";
const wsBase = `/organizations/${orgId}/workspaces/${workspaceId}/agents`;
const orgBase = `/organizations/${orgId}/agents`;

const agentRow = (over: Row = {}): Row => ({
  id: "agent-1",
  name: "Agent 1",
  description: "Helps",
  workspaceId,
  organizationId: null,
  providerId: "p1",
  modelId: "m1",
  skillIds: [],
  subAgentIds: [],
  toolSetIds: [],
  avatarKey: null,
  avatarColor: 0,
  archivedAt: null,
  ...over,
});

const sharedRow = (over: Row = {}): Row =>
  agentRow({
    id: "shared-1",
    name: "Shared 1",
    workspaceId: null,
    organizationId: orgId,
    ...over,
  });

const world = ({
  role = "member",
  owner = "user-1",
  rows = {},
}: {
  role?: "admin" | "member";
  owner?: string;
  rows?: Store;
} = {}) => {
  const agentAttachments = Object.hasOwn(rows, "attachment")
    ? rows.attachment
    : [
        {
          id: "att-shared",
          workspaceId,
          resourceType: "agent",
          resourceId: "shared-1",
        },
      ];
  return seedDb({
    organization_member: [
      { id: "m1", userId: "user-1", organizationId: orgId, role },
    ],
    workspace: [
      { id: workspaceId, organizationId: orgId, ownerId: owner },
      { id: "ws-2", organizationId: orgId, ownerId: "user-2" },
    ],
    provider: [
      {
        id: "p1",
        organizationId: orgId,
        name: "Primary",
        modelIds: [{ id: "m1" }],
      },
    ],
    ...rows,
    attachment: [
      ...agentAttachments,
      {
        id: "att-provider-p1",
        workspaceId,
        resourceType: "provider",
        resourceId: "p1",
      },
    ],
    agent: Object.hasOwn(rows, "agent")
      ? rows.agent
      : [
          agentRow({
            id: "agent-1",
            name: "Alpha",
            avatarKey: "agents/agent-1/a.webp",
          }),
          agentRow({ id: "agent-2", name: "Beta" }),
          sharedRow(),
        ],
  });
};

const request = (method: "PUT" | "DELETE" | "GET", url: string) =>
  app.request(url, { method });

const keysOf = (value: object) => Object.keys(value).sort();

describe("Agent archive API", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  describe("Workspace:", () => {
    it("archives and lists archived Agents by name with only the archived shape", async () => {
      mockSession();
      const fake = world({
        rows: {
          agent: [
            agentRow({
              id: "agent-1",
              name: "Zeta",
              avatarKey: "agents/agent-1/a.webp",
            }),
            agentRow({ id: "agent-2", name: "Alpha" }),
            agentRow({
              id: "agent-3",
              name: "Archived",
              archivedAt: new Date("2026-01-01"),
            }),
            sharedRow({ id: "shared-1", name: "Shared" }),
            sharedRow({
              id: "shared-archived",
              archivedAt: new Date("2026-01-01"),
            }),
          ],
        },
      });

      const archive = await request("PUT", `${wsBase}/agent-1/archive`);
      expect(archive.status).toBe(200);
      expect(await archive.json()).toEqual({ message: "Agent archived" });
      expect(
        fake.tables.agent.find((a) => a.id === "agent-1")?.archivedAt,
      ).toBeInstanceOf(Date);

      const archived = await request("GET", `${wsBase}?archived=true`);
      expect(archived.status).toBe(200);
      const body = (await archived.json()) as { results: Row[] };
      expect(body.results.map((a) => [a.id, a.name])).toEqual([
        ["agent-3", "Archived"],
        ["agent-1", "Zeta"],
      ]);
      expect(keysOf(body.results[1])).toEqual([
        "avatarColor",
        "avatarUrl",
        "id",
        "name",
        "reason",
      ]);
      expect(keysOf(body.results[0])).toEqual([
        "avatarColor",
        "id",
        "name",
        "reason",
      ]);
      for (const row of body.results) {
        expect(row.reason).toBe("archived");
        expect(row).not.toHaveProperty("description");
        expect(row).not.toHaveProperty("archivedAt");
      }
      expect(body.results[1]?.avatarUrl).toEqual(expect.any(String));
      expect(body.results.some((a) => a.id === "shared-archived")).toBe(false);

      const active = await request("GET", wsBase);
      const activeBody = (await active.json()) as { results: Row[] };
      expect(activeBody.results.map((a) => a.id).sort()).toEqual([
        "agent-2",
        "shared-1",
      ]);
    });

    it("leaves an archived Agent out of read, edit, avatar, pin, promote and attach", async () => {
      mockSession();
      world({
        role: "admin",
        rows: {
          agent: [
            agentRow({ id: "agent-arch", archivedAt: new Date("2026-01-01") }),
            sharedRow({
              id: "shared-arch",
              archivedAt: new Date("2026-01-01"),
            }),
          ],
          attachment: [],
        },
      });

      for (const [method, url] of [
        ["GET", `${wsBase}/agent-arch`],
        ["PUT", `${wsBase}/agent-arch`],
        ["POST", `${wsBase}/agent-arch/avatar`],
        ["DELETE", `${wsBase}/agent-arch/avatar`],
        ["PUT", `${wsBase}/agent-arch/pin`],
        ["DELETE", `${wsBase}/agent-arch/pin`],
        ["POST", `${wsBase}/agent-arch/promote`],
      ] as const) {
        const res =
          method === "PUT" && url.endsWith("/agent-arch")
            ? await app.request(url, {
                method,
                body: JSON.stringify({
                  name: "Changed",
                  description: "Changed",
                  providerId: "p1",
                  modelId: "m1",
                }),
                headers: { "Content-Type": "application/json" },
              })
            : await request(method as never, url);
        expect([method, url, res.status]).toEqual([method, url, 404]);
      }

      const attach = await app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/attachments`,
        {
          method: "POST",
          body: JSON.stringify({
            resourceType: "agent",
            resourceId: "shared-arch",
          }),
          headers: { "Content-Type": "application/json" },
        },
      );
      expect(attach.status).toBe(404);
    }, 120_000);

    it("refuses archiving an Agent still used by a Trigger before checking whether it is replying", async () => {
      mockSession();
      const fake = world({
        rows: {
          trigger: [
            { id: "t1", workspaceId, agentId: "agent-1", name: "Digest" },
          ],
          agent_session: [
            {
              id: "s1",
              workspaceId,
              agentId: "agent-1",
              status: "running",
              runHeartbeatAt: new Date(),
            },
          ],
        },
      });

      const res = await request("PUT", `${wsBase}/agent-1/archive`);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error:
          'Cannot archive: this agent is used by 1 trigger ("Digest"). Delete it or switch it to another agent first.',
      });
      expect(
        fake.tables.agent.find((a) => a.id === "agent-1")?.archivedAt,
      ).toBeNull();
    });

    it("refuses archiving a replying Agent, but ignores a stale run", async () => {
      mockSession();
      const fake = world({
        rows: {
          agent_session: [
            {
              id: "s1",
              workspaceId,
              agentId: "agent-1",
              status: "running",
              runHeartbeatAt: new Date(),
            },
          ],
        },
      });

      const refused = await request("PUT", `${wsBase}/agent-1/archive`);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({
        error:
          "This Agent is replying. Stop it or wait until it finishes, then archive it",
      });

      fake.tables.agent_session[0].runHeartbeatAt = new Date(
        Date.now() - RUN_HEARTBEAT_STALE_MS - 1_000,
      );
      const archived = await request("PUT", `${wsBase}/agent-1/archive`);
      expect(archived.status).toBe(200);
    });

    it("refuses archiving an Agent with a replying delegated Session", async () => {
      mockSession();
      const fake = world({
        rows: {
          agent_session: [
            {
              id: "parent",
              workspaceId,
              agentId: "agent-2",
              status: "succeeded",
              runHeartbeatAt: new Date(),
            },
            {
              id: "delegated",
              workspaceId,
              agentId: "agent-1",
              status: "running",
              runHeartbeatAt: new Date(),
              parentAgentSessionId: "parent",
            },
          ],
        },
      });

      const res = await request("PUT", `${wsBase}/agent-1/archive`);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error:
          "This Agent is replying. Stop it or wait until it finishes, then archive it",
      });
      expect(
        fake.tables.agent.find((a) => a.id === "agent-1")?.archivedAt,
      ).toBeNull();
    });

    it("keeps the first date when archiving an already archived Agent", async () => {
      mockSession();
      const first = new Date("2026-01-01T00:00:00.000Z");
      const fake = world({
        rows: { agent: [agentRow({ id: "agent-1", archivedAt: first })] },
      });

      const res = await request("PUT", `${wsBase}/agent-1/archive`);

      expect(res.status).toBe(200);
      expect(fake.tables.agent[0]?.archivedAt).toEqual(first);
    });

    it("restores an archived Agent and leaves an active one unchanged", async () => {
      mockSession();
      const updatedAt = new Date("2025-01-01");
      const fake = world({
        rows: {
          agent: [
            agentRow({
              id: "agent-1",
              archivedAt: new Date("2026-01-01"),
              updatedAt,
            }),
            agentRow({ id: "agent-2", updatedAt }),
          ],
        },
      });

      const restored = await request("DELETE", `${wsBase}/agent-1/archive`);
      expect(restored.status).toBe(200);
      expect(await restored.json()).toEqual({ message: "Agent restored" });
      expect(
        fake.tables.agent.find((a) => a.id === "agent-1")?.archivedAt,
      ).toBeNull();

      const active = await request("DELETE", `${wsBase}/agent-2/archive`);
      expect(active.status).toBe(200);
      expect(fake.tables.agent.find((a) => a.id === "agent-2")).toMatchObject({
        archivedAt: null,
        updatedAt,
      });
    });

    it("archives and restores every kept setting, pin, endpoint, parent link and Session, and they work again", async () => {
      mockSession();
      const createdAt = new Date("2026-01-01T00:00:00.000Z");
      const fake = world({
        rows: {
          organization: [{ id: orgId, name: "Acme", a2aGate: "all" }],
          user: [{ id: "user-1", name: "Owner" }],
          agent: [
            agentRow({ id: "agent-1", avatarKey: "kept" }),
            agentRow({ id: "parent", subAgentIds: ["agent-1"] }),
          ],
          workspace_agent_pin: [{ workspaceId, agentId: "agent-1" }],
          a2a_endpoint: [
            {
              id: "ep-1",
              workspaceId,
              agentId: "agent-1",
              name: "Endpoint",
              description: "Endpoint",
              enabled: true,
              createdAt,
              updatedAt: createdAt,
            },
          ],
          a2a_token: [
            {
              id: "tok-1",
              endpointId: "ep-1",
              name: "Hermes",
              tokenHash: "hash",
              tokenCreatedAt: createdAt,
              tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
            },
          ],
          agent_session: [
            {
              id: "s1",
              workspaceId,
              agentId: "agent-1",
              status: "succeeded",
              createdAt,
              updatedAt: createdAt,
              lastTurnAt: null,
            },
          ],
        },
      });
      const archivedCard = () =>
        request("GET", "/a2a/ep-1/.well-known/agent-card.json");
      const activeAgents = async () => {
        const res = await request("GET", wsBase);
        return (await res.json()) as { results: Row[] };
      };
      const sessionList = async () => {
        const res = await request(
          "GET",
          `/organizations/${orgId}/workspaces/${workspaceId}/sessions?agentId=agent-1`,
        );
        return { status: res.status, body: (await res.json()) as Row };
      };

      expect((await archivedCard()).status).toBe(200);

      const archive = await request("PUT", `${wsBase}/agent-1/archive`);
      expect(archive.status).toBe(200);
      expect((await archivedCard()).status).toBe(404);
      expect((await activeAgents()).results.map((a) => a.id)).not.toContain(
        "agent-1",
      );
      expect(fake.tables.workspace_agent_pin).toHaveLength(1);
      expect(fake.tables.a2a_endpoint).toHaveLength(1);
      expect(fake.tables.a2a_token).toHaveLength(1);
      expect(fake.tables.agent_session).toHaveLength(1);
      expect(
        fake.tables.agent.find((a) => a.id === "parent")?.subAgentIds,
      ).toEqual(["agent-1"]);
      expect((await sessionList()).body.results).toHaveLength(1);

      const restore = await request("DELETE", `${wsBase}/agent-1/archive`);
      expect(restore.status).toBe(200);

      expect(fake.tables.agent.find((a) => a.id === "agent-1")).toMatchObject({
        archivedAt: null,
        avatarKey: "kept",
      });
      expect(
        fake.tables.agent.find((a) => a.id === "parent")?.subAgentIds,
      ).toEqual(["agent-1"]);
      expect(fake.tables.workspace_agent_pin).toHaveLength(1);
      expect(fake.tables.a2a_endpoint).toHaveLength(1);
      expect(fake.tables.a2a_token).toHaveLength(1);
      expect(fake.tables.agent_session).toHaveLength(1);
      expect((await archivedCard()).status).toBe(200);

      const listed = await activeAgents();
      expect(listed.results.map((a) => a.id)).toContain("agent-1");
      expect(listed.results.find((a) => a.id === "agent-1")?.isPinned).toBe(
        true,
      );
      expect((await sessionList()).body.results).toHaveLength(1);
    });

    it("keeps an Agent's hidden mark through archive and restore, and 404s hiding or unhiding it while archived", async () => {
      mockSession();
      const fake = world({
        rows: {
          workspace_agent_hidden: [
            { workspaceId, agentId: "agent-1", createdAt: new Date() },
          ],
        },
      });

      expect((await request("PUT", `${wsBase}/agent-1/hidden`)).status).toBe(
        200,
      );
      expect((await request("DELETE", `${wsBase}/agent-1/hidden`)).status).toBe(
        200,
      );
      fake.tables.workspace_agent_hidden = [
        { workspaceId, agentId: "agent-1", createdAt: new Date() },
      ];

      expect((await request("PUT", `${wsBase}/agent-1/archive`)).status).toBe(
        200,
      );
      const archivedList = (await (
        await request("GET", `${wsBase}?archived=true`)
      ).json()) as { results: Row[] };
      expect(archivedList.results.map((a) => a.id)).toContain("agent-1");
      expect(
        archivedList.results.find((a) => a.id === "agent-1"),
      ).not.toHaveProperty("isHidden");
      expect(fake.tables.workspace_agent_hidden).toHaveLength(1);

      expect((await request("PUT", `${wsBase}/agent-1/hidden`)).status).toBe(
        404,
      );
      expect((await request("DELETE", `${wsBase}/agent-1/hidden`)).status).toBe(
        404,
      );

      expect(
        (await request("DELETE", `${wsBase}/agent-1/archive`)).status,
      ).toBe(200);
      expect(fake.tables.workspace_agent_hidden).toHaveLength(1);
      const active = (await (await request("GET", wsBase)).json()) as {
        results: Row[];
      };
      expect(active.results.find((a) => a.id === "agent-1")?.isHidden).toBe(
        true,
      );
    });

    it("refuses archive and restore to anyone but the Workspace Owner, including an Org Admin", async () => {
      for (const role of ["member", "admin"] as const) {
        mockSession();
        const fake = world({ role, owner: "someone-else" });

        const archive = await request("PUT", `${wsBase}/agent-1/archive`);
        const restore = await request("DELETE", `${wsBase}/agent-1/archive`);

        expect(archive.status).toBe(403);
        expect(restore.status).toBe(403);
        expect(
          fake.tables.agent.find((a) => a.id === "agent-1")?.archivedAt,
        ).toBeNull();
      }
    });

    it("keeps an archived Sub-Agent already stored, but refuses adding one", async () => {
      mockSession();
      const fake = world({
        rows: {
          agent: [
            agentRow({
              id: "parent",
              name: "Parent",
              subAgentIds: ["agent-arch"],
            }),
            agentRow({ id: "agent-arch", archivedAt: new Date("2026-01-01") }),
            agentRow({ id: "agent-2", name: "Beta" }),
          ],
        },
      });
      const updateBody = {
        name: "Parent",
        description: "Helps",
        providerId: "p1",
        modelId: "m1",
        subAgentIds: ["agent-arch"],
      };

      const kept = await app.request(`${wsBase}/parent`, {
        method: "PUT",
        body: JSON.stringify(updateBody),
        headers: { "Content-Type": "application/json" },
      });
      expect(kept.status).toBe(200);
      expect(
        fake.tables.agent.find((a) => a.id === "parent")?.subAgentIds,
      ).toEqual(["agent-arch"]);

      const added = await app.request(`${wsBase}/agent-2`, {
        method: "PUT",
        body: JSON.stringify({ ...updateBody, subAgentIds: ["agent-arch"] }),
        headers: { "Content-Type": "application/json" },
      });
      expect(added.status).toBe(400);
      expect(await added.json()).toEqual({
        error: "One or more sub-agents are not available in this workspace",
      });

      const created = await app.request(wsBase, {
        method: "POST",
        body: JSON.stringify({ ...updateBody, subAgentIds: ["agent-arch"] }),
        headers: { "Content-Type": "application/json" },
      });
      expect(created.status).toBe(400);
      expect(await created.json()).toEqual({
        error: "One or more sub-agents are not available in this workspace",
      });
    });

    it("locks an attached Shared Agent on the Workspace route", async () => {
      mockSession();
      world({
        rows: {
          agent: [sharedRow({ archivedAt: new Date("2026-01-01") })],
          attachment: [
            {
              id: "att-1",
              workspaceId,
              resourceType: "agent",
              resourceId: "shared-1",
            },
          ],
        },
      });

      const res = await request("PUT", `${wsBase}/shared-1/archive`);
      expect(res.status).toBe(403);
    });
  });

  describe("Organization:", () => {
    it("archives, lists and restores Shared Agents for Org Admins", async () => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: {
          agent: [
            sharedRow({
              id: "shared-1",
              name: "Zeta",
              archivedAt: new Date("2026-01-01"),
            }),
            sharedRow({
              id: "shared-2",
              name: "Alpha",
              archivedAt: new Date("2026-01-02"),
            }),
            sharedRow({ id: "shared-3", name: "Active" }),
          ],
        },
      });

      const list = await request("GET", `${orgBase}?archived=true`);
      const body = (await list.json()) as { results: Row[] };
      expect(body.results.map((a) => [a.id, a.name])).toEqual([
        ["shared-2", "Alpha"],
        ["shared-1", "Zeta"],
      ]);
      expect(keysOf(body.results[0])).toEqual([
        "avatarColor",
        "id",
        "name",
        "reason",
      ]);

      expect((await request("PUT", `${orgBase}/shared-2/archive`)).status).toBe(
        200,
      );
      expect(
        fake.tables.agent.find((a) => a.id === "shared-2")?.archivedAt,
      ).toEqual(new Date("2026-01-02"));

      expect(
        (await request("DELETE", `${orgBase}/shared-2/archive`)).status,
      ).toBe(200);
      expect(
        fake.tables.agent.find((a) => a.id === "shared-2")?.archivedAt,
      ).toBeNull();

      const active = (await (await request("GET", orgBase)).json()) as {
        results: Row[];
      };
      expect(active.results.map((a) => a.id).sort()).toEqual([
        "shared-2",
        "shared-3",
      ]);
    });

    it("refuses archiving an attached or blueprint-listed Shared Agent with the delete wording", async () => {
      for (const row of [
        {
          rows: {
            attachment: [
              {
                id: "att-1",
                workspaceId,
                resourceType: "agent",
                resourceId: "shared-1",
              },
            ],
          },
          error:
            "Cannot archive: this agent is attached to one or more workspaces. Detach it first.",
        },
        {
          rows: {
            attachment: [],
            blueprint_item: [
              { id: "bpi-1", resourceType: "agent", resourceId: "shared-1" },
            ],
          },
          error:
            "Cannot archive: this agent is listed in one or more blueprints. Remove it from them first.",
        },
      ]) {
        mockSession();
        const fake = world({
          role: "admin",
          rows: {
            ...(row.rows as Store),
            agent: [sharedRow()],
            trigger: [
              { id: "t1", workspaceId, agentId: "shared-1", name: "Digest" },
            ],
            agent_session: [
              {
                id: "s1",
                workspaceId,
                agentId: "shared-1",
                status: "running",
                runHeartbeatAt: new Date(),
              },
            ],
          },
        });

        const res = await request("PUT", `${orgBase}/shared-1/archive`);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: row.error });
        expect(fake.tables.agent[0]?.archivedAt).toBeNull();
      }
    });

    it("refuses a Shared Agent used by a Trigger, then one replying", async () => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: {
          agent: [sharedRow()],
          attachment: [],
          trigger: [
            { id: "t1", workspaceId, agentId: "shared-1", name: "Nightly" },
          ],
          agent_session: [
            {
              id: "s1",
              workspaceId,
              agentId: "shared-1",
              status: "running",
              runHeartbeatAt: new Date(),
            },
          ],
        },
      });

      const withTrigger = await request("PUT", `${orgBase}/shared-1/archive`);
      expect(withTrigger.status).toBe(409);
      expect(await withTrigger.json()).toEqual({
        error:
          'Cannot archive: this agent is used by 1 trigger ("Nightly"). Delete it or switch it to another agent first.',
      });

      fake.tables.trigger = [];
      const replying = await request("PUT", `${orgBase}/shared-1/archive`);
      expect(replying.status).toBe(409);
      expect(await replying.json()).toEqual({
        error:
          "This Agent is replying. Stop it or wait until it finishes, then archive it",
      });
    });

    it("404s reads, edits and avatar changes for an archived Shared Agent", async () => {
      mockSession();
      world({
        role: "admin",
        rows: {
          agent: [sharedRow({ archivedAt: new Date("2026-01-01") })],
        },
      });

      for (const [method, url] of [
        ["GET", `${orgBase}/shared-1`],
        ["PUT", `${orgBase}/shared-1`],
        ["POST", `${orgBase}/shared-1/avatar`],
        ["DELETE", `${orgBase}/shared-1/avatar`],
      ] as const) {
        const res =
          method === "PUT"
            ? await app.request(url, {
                method,
                body: JSON.stringify({
                  name: "Changed",
                  description: "Changed",
                  providerId: "p1",
                  modelId: "m1",
                }),
                headers: { "Content-Type": "application/json" },
              })
            : await request(method as never, url);
        expect([method, url, res.status]).toEqual([method, url, 404]);
      }
    });

    it("returns 403 for a non-admin, and 404 for a Workspace or foreign Agent", async () => {
      mockSession();
      let fake = world({ role: "member", rows: { agent: [sharedRow()] } });
      expect((await request("PUT", `${orgBase}/shared-1/archive`)).status).toBe(
        403,
      );
      expect(
        (await request("DELETE", `${orgBase}/shared-1/archive`)).status,
      ).toBe(403);
      expect(fake.tables.agent[0]?.archivedAt).toBeNull();

      mockSession();
      fake = world({
        role: "admin",
        rows: {
          agent: [
            agentRow({ id: "ws-agent" }),
            sharedRow({ id: "foreign", organizationId: "org-2" }),
          ],
        },
      });
      expect((await request("PUT", `${orgBase}/ws-agent/archive`)).status).toBe(
        404,
      );
      expect((await request("PUT", `${orgBase}/foreign/archive`)).status).toBe(
        404,
      );
      expect(fake.tables.agent.every((a) => !a.archivedAt)).toBe(true);
    });
  });
});
