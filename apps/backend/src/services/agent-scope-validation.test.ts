import { describe, it, expect, beforeEach } from "vitest";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";
import { findNonSharedReferences } from "./agent-scope-validation.ts";
import { SANDBOX_TOOLSET_ID } from "../tools/index.ts";

const orgId = "org-1";

const rowsFor = (prefix: string): Row[] => [
  {
    id: `shared-${prefix}`,
    name: `Shared ${prefix}`,
    organizationId: orgId,
    workspaceId: null,
  },
  {
    id: `ws-${prefix}`,
    name: `WS ${prefix}`,
    organizationId: null,
    workspaceId: "ws-1",
  },
  {
    id: `foreign-${prefix}`,
    name: `Foreign ${prefix}`,
    organizationId: "org-2",
    workspaceId: null,
  },
];

describe("findNonSharedReferences (no-cascade rule)", () => {
  beforeEach(() => {
    resetMockDb();
    seedDb({
      provider: rowsFor("p"),
      skill: rowsFor("s"),
      agent: rowsFor("a"),
      mcp: rowsFor("m"),
      workspace: [{ id: "ws-1", organizationId: orgId }],
    });
  });

  it("returns no blockers when every reference is Shared in this organization", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "shared-p",
      skillIds: ["shared-s"],
      subAgentIds: ["shared-a"],
      toolSetIds: ["shared-m"],
    });

    expect(blockers).toEqual([]);
  });

  it("flags every ws reference as a blocker, named by its row", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "ws-p",
      skillIds: ["shared-s", "ws-s"],
      subAgentIds: ["ws-a", "shared-a"],
      toolSetIds: ["ws-m"],
    });

    expect(blockers).toEqual([
      { type: "skill", id: "ws-s", name: "WS s" },
      { type: "subAgent", id: "ws-a", name: "WS a" },
      { type: "mcp", id: "ws-m", name: "WS m" },
    ]);
  });

  it("never flags a Provider: Organization-only Providers no longer block a promote", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "missing-provider",
      fallbackProviderId: "foreign-p",
    });

    expect(blockers).toEqual([]);
  });

  it("flags every foreign reference by id only, so its name does not leak", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "foreign-p",
      skillIds: ["foreign-s"],
      subAgentIds: ["foreign-a"],
      toolSetIds: ["foreign-m"],
    });

    expect(blockers).toEqual([
      { type: "skill", id: "foreign-s", name: "foreign-s" },
      { type: "subAgent", id: "foreign-a", name: "foreign-a" },
      { type: "mcp", id: "foreign-m", name: "foreign-m" },
    ]);
  });

  it("flags missing references using their id as the name fallback", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "ghost-p",
      skillIds: ["ghost-s"],
      subAgentIds: ["ghost-a"],
      toolSetIds: ["ghost-m"],
    });

    expect(blockers).toEqual([
      { type: "skill", id: "ghost-s", name: "ghost-s" },
      { type: "subAgent", id: "ghost-a", name: "ghost-a" },
      { type: "mcp", id: "ghost-m", name: "ghost-m" },
    ]);
  });

  it("treats statically-registered tool sets (incl. Sandbox) as always allowed", async () => {
    const blockers = await findNonSharedReferences(orgId, {
      providerId: "shared-p",
      skillIds: null,
      toolSetIds: [SANDBOX_TOOLSET_ID],
    });

    expect(blockers).toEqual([]);
  });
});
