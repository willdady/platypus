import { describe, it, expect, beforeEach } from "vitest";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";
import { db } from "../index.ts";
import {
  attachmentNeeds,
  missingNeedsByWorkspace,
} from "./attachment-needs.ts";

const orgId = "org-1";
const ws1 = "ws-1";
const ws2 = "ws-2";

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

const sharedProvider = (id: string, name: string): Row => ({
  id,
  name,
  organizationId: orgId,
  workspaceId: null,
});

const sharedSkill = (id: string, name: string): Row => ({
  id,
  name,
  organizationId: orgId,
  workspaceId: null,
});

const sharedMcp = (id: string, name: string): Row => ({
  id,
  name,
  slug: id,
  authType: "None",
  organizationId: orgId,
  workspaceId: null,
});

const world = () =>
  seedDb({
    workspace: [
      { id: ws1, organizationId: orgId },
      { id: ws2, organizationId: orgId },
    ],
    provider: [
      sharedProvider("p1", "Primary"),
      sharedProvider("p2", "Fallback"),
      {
        id: "p-ws",
        name: "Private",
        organizationId: null,
        workspaceId: ws1,
      },
    ],
    skill: [
      sharedSkill("s1", "Research"),
      sharedSkill("s2", "Writing"),
      {
        id: "s-ws",
        name: "Private skill",
        organizationId: null,
        workspaceId: ws1,
      },
    ],
    mcp: [
      sharedMcp("m1", "Docs"),
      {
        id: "m-ws",
        name: "Private MCP",
        organizationId: null,
        workspaceId: ws1,
      },
    ],
    agent: [
      sharedAgent("root", "Root", {
        providerId: "p1",
        fallbackProviderId: "p2",
        skillIds: ["s1", "s1", "s-ws"],
        toolSetIds: ["sandbox", "m1", "m-ws"],
        subAgentIds: ["child-1", "child-2"],
      }),
      sharedAgent("child-1", "Child One", {
        providerId: "p1",
        skillIds: ["s2"],
        subAgentIds: ["root"],
      }),
      sharedAgent("child-2", "Child Two", {
        providerId: "p-ws",
        fallbackProviderId: "p2",
        toolSetIds: ["m1"],
        subAgentIds: ["child-1"],
      }),
      sharedAgent("archived-child", "Archived Child", {
        archivedAt: new Date("2026-01-01"),
      }),
      sharedAgent("root-2", "Second Root", {
        subAgentIds: ["archived-child", "child-2"],
      }),
    ],
    attachment: [],
  });

describe("attachmentNeeds", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("finds nested and circular Sub-Agent needs once each, ignoring private and static refs", async () => {
    world();

    const needs = await attachmentNeeds(db, orgId, [
      { resourceType: "agent", resourceId: "root" },
    ]);

    expect(needs).toEqual([
      { resourceType: "provider", resourceId: "p1", name: "Primary" },
      { resourceType: "provider", resourceId: "p2", name: "Fallback" },
      { resourceType: "skill", resourceId: "s1", name: "Research" },
      { resourceType: "skill", resourceId: "s2", name: "Writing" },
      { resourceType: "mcp", resourceId: "m1", name: "Docs" },
      { resourceType: "agent", resourceId: "child-1", name: "Child One" },
      { resourceType: "agent", resourceId: "child-2", name: "Child Two" },
    ]);
  });

  it("never reports a root item as a need, and skips archived Sub-Agents", async () => {
    world();

    const needs = await attachmentNeeds(db, orgId, [
      { resourceType: "agent", resourceId: "root" },
      { resourceType: "agent", resourceId: "root-2" },
    ]);

    expect(
      needs.map((need) => `${need.resourceType}:${need.resourceId}`),
    ).toEqual([
      "provider:p1",
      "provider:p2",
      "skill:s1",
      "skill:s2",
      "mcp:m1",
      "agent:child-1",
      "agent:child-2",
    ]);
  });

  it("names no needs for a Provider root", async () => {
    world();

    await expect(
      attachmentNeeds(db, orgId, [
        { resourceType: "provider", resourceId: "p1" },
      ]),
    ).resolves.toEqual([]);
  });
});

describe("missingNeedsByWorkspace", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("returns only what each Workspace lacks", async () => {
    const fake = world();
    fake.tables.attachment.push(
      {
        id: "a1",
        workspaceId: ws1,
        resourceType: "provider",
        resourceId: "p1",
      },
      {
        id: "a2",
        workspaceId: ws1,
        resourceType: "skill",
        resourceId: "s1",
      },
    );

    const missing = await missingNeedsByWorkspace(db, orgId, [ws1, ws2], {
      resourceType: "agent",
      resourceId: "root",
    });

    expect(missing.get(ws1)?.map((need) => need.resourceId)).toEqual([
      "p2",
      "s2",
      "m1",
      "child-1",
      "child-2",
    ]);
    expect(missing.get(ws2)?.map((need) => need.resourceId)).toEqual([
      "p1",
      "p2",
      "s1",
      "s2",
      "m1",
      "child-1",
      "child-2",
    ]);
  });
});
