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
const wsBase = `/organizations/${orgId}/workspaces/${workspaceId}/attachments`;
const orgBase = `/organizations/${orgId}/attachments`;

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
        { id: workspaceId, name: "Alpha", organizationId: orgId },
        { id: "ws-2", name: "Beta", organizationId: orgId },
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

const json = (method: string, body: unknown) => ({
  method,
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

const attachedKeys = (
  fake: ReturnType<typeof world>,
  workspace = workspaceId,
) =>
  fake.tables.attachment
    .filter((row) => row.workspaceId === workspace)
    .map((row) => `${String(row.resourceType)}:${String(row.resourceId)}`)
    .sort();

describe("Attachment needs routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("refuses attaching an Agent whose needs are unattached and names them", async () => {
    mockSession();
    const fake = world();

    const res = await app.request(
      wsBase,
      json("POST", { resourceType: "agent", resourceId: "root" }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        'This Agent needs resources that are not attached to this Workspace: Provider "Primary", Provider "Fallback", Skill "Research", MCP server "Docs", Agent "Child". Ask to include them to attach it.',
    });
    expect(fake.tables.attachment).toEqual([]);
  });

  it("attaches the Agent and its needs in one call when it asks to include them", async () => {
    mockSession();
    const fake = world();

    const res = await app.request(
      wsBase,
      json("POST", {
        resourceType: "agent",
        resourceId: "root",
        includeNeeds: true,
      }),
    );

    expect(res.status).toBe(201);
    expect(attachedKeys(fake)).toEqual([
      "agent:child",
      "agent:root",
      "mcp:m1",
      "provider:p1",
      "provider:p2",
      "skill:s1",
    ]);
  });

  it("lists what the Agent still needs for a Workspace", async () => {
    mockSession();
    world({
      attachment: [
        {
          id: "att-p1",
          workspaceId,
          resourceType: "provider",
          resourceId: "p1",
        },
        {
          id: "att-s1",
          workspaceId,
          resourceType: "skill",
          resourceId: "s1",
        },
      ],
    });

    const res = await app.request(
      `${wsBase}/missing?resourceType=agent&resourceId=root`,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { resourceType: "provider", resourceId: "p2", name: "Fallback" },
        { resourceType: "mcp", resourceId: "m1", name: "Docs" },
        { resourceType: "agent", resourceId: "child", name: "Child" },
      ],
    });
  });

  it("marks each attached Workspace in the Organization attachments list with what it lacks", async () => {
    mockSession();
    world({
      attachment: [
        {
          id: "att-root-1",
          workspaceId,
          resourceType: "agent",
          resourceId: "root",
        },
        {
          id: "att-root-2",
          workspaceId: "ws-2",
          resourceType: "agent",
          resourceId: "root",
        },
        {
          id: "att-p1",
          workspaceId,
          resourceType: "provider",
          resourceId: "p1",
        },
      ],
    });

    const res = await app.request(
      `${orgBase}?resourceType=agent&resourceId=root&includeMissing=true`,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      results: Array<{
        workspaceId: string;
        missing: Array<{ resourceId: string }>;
      }>;
    };
    const byWorkspace = new Map(
      body.results.map((row) => [
        row.workspaceId,
        row.missing.map((need) => need.resourceId),
      ]),
    );
    expect(byWorkspace.get(workspaceId)).toEqual(["p2", "s1", "m1", "child"]);
    expect(byWorkspace.get("ws-2")).toEqual(["p1", "p2", "s1", "m1", "child"]);
  });

  it("repairs an attached Agent's gap with includeNeeds and keeps its Attachment", async () => {
    mockSession();
    const fake = world({
      attachment: [
        {
          id: "att-root",
          workspaceId,
          resourceType: "agent",
          resourceId: "root",
        },
      ],
    });

    const res = await app.request(
      wsBase,
      json("POST", {
        resourceType: "agent",
        resourceId: "root",
        includeNeeds: true,
      }),
    );

    expect(res.status).toBe(201);
    expect(attachedKeys(fake)).toEqual([
      "agent:child",
      "agent:root",
      "mcp:m1",
      "provider:p1",
      "provider:p2",
      "skill:s1",
    ]);
  });
});
