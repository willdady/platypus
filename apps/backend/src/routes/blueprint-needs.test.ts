import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
  type Store,
} from "../test-utils.ts";
import app from "../server.ts";

const orgId = "org-1";
const workspaceId = "ws-1";

const sharedAgent = (id: string, name: string, over: Row = {}): Row => ({
  id,
  name,
  organizationId: orgId,
  workspaceId: null,
  providerId: "p1",
  fallbackProviderId: null,
  modelId: "m1",
  skillIds: [],
  toolSetIds: [],
  subAgentIds: [],
  archivedAt: null,
  ...over,
});

const world = (rows: Store = {}) =>
  seedDb(
    {
      organization_member: [
        { id: "m1", userId: "user-1", organizationId: orgId, role: "admin" },
      ],
      workspace: [
        {
          id: workspaceId,
          name: "Alpha",
          organizationId: orgId,
          ownerId: "user-1",
        },
      ],
      provider: [
        {
          id: "p1",
          name: "Primary",
          organizationId: orgId,
          workspaceId: null,
        },
        {
          id: "p2",
          name: "Fallback",
          organizationId: orgId,
          workspaceId: null,
        },
      ],
      skill: [
        {
          id: "s1",
          name: "Research",
          organizationId: orgId,
          workspaceId: null,
        },
      ],
      mcp: [
        {
          id: "m1",
          name: "Docs",
          slug: "docs",
          authType: "None",
          organizationId: orgId,
          workspaceId: null,
        },
      ],
      agent: [
        sharedAgent("root", "Root", {
          fallbackProviderId: "p2",
          skillIds: ["s1"],
          toolSetIds: ["m1"],
          subAgentIds: ["child"],
        }),
        sharedAgent("child", "Child", {
          subAgentIds: ["root"],
        }),
      ],
      blueprint: [
        {
          id: "bp-1",
          organizationId: orgId,
          name: "Starter",
          description: null,
          memoryExtractionProviderId: null,
          memoryEmbeddingProviderId: null,
          context: null,
        },
      ],
      blueprint_item: [
        {
          id: "bi-1",
          blueprintId: "bp-1",
          resourceType: "agent",
          resourceId: "root",
        },
      ],
      attachment: [],
      ...rows,
    },
    {
      unique: {
        attachment: [
          {
            name: "unique_attachment",
            columns: ["workspaceId", "resourceType", "resourceId"],
          },
        ],
      },
    },
  );

const needsUrl = (items: string) =>
  `/organizations/${orgId}/blueprints/needs?items=${encodeURIComponent(items)}`;

describe("Blueprint needs routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("lists what selected Agents need beyond the explicitly selected items", async () => {
    mockSession();
    world();

    const res = await app.request(needsUrl("agent:root,provider:p1"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { resourceType: "provider", resourceId: "p2", name: "Fallback" },
        { resourceType: "skill", resourceId: "s1", name: "Research" },
        { resourceType: "mcp", resourceId: "m1", name: "Docs" },
        { resourceType: "agent", resourceId: "child", name: "Child" },
      ],
    });
  });

  it.each(["agent", "agent:root:extra"])(
    "400s the malformed items parameter %s",
    async (items) => {
      mockSession();
      world();

      const res = await app.request(needsUrl(items));

      expect(res.status).toBe(400);
    },
  );

  it("applies the Blueprint's Agents with everything they need at that moment", async () => {
    mockSession();
    const fake = world();

    const res = await app.request(
      `/organizations/${orgId}/blueprints/bp-1/apply`,
      {
        method: "POST",
        body: JSON.stringify({ workspaceId }),
        headers: { "Content-Type": "application/json" },
      },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      workspaceId,
      attached: 6,
      skipped: 0,
      total: 6,
    });
    expect(
      fake.tables.attachment
        .map((row) => `${String(row.resourceType)}:${String(row.resourceId)}`)
        .sort(),
    ).toEqual([
      "agent:child",
      "agent:root",
      "mcp:m1",
      "provider:p1",
      "provider:p2",
      "skill:s1",
    ]);
  });
});
