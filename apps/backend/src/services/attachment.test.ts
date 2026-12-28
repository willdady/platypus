import { describe, it, expect, vi, beforeEach } from "vitest";
import { nanoid } from "nanoid";
import { mockDb, resetMockDb, seedDb } from "../test-utils.ts";
import type { FakeDbOptions } from "../fake-db.ts";

import { attachResource, detachResource } from "./attachment.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";

vi.mock("nanoid", { spy: true });

const WORKSPACE = { kind: "workspace" } as const;
const ORGANIZATION = { kind: "organization" } as const;

const target = (overrides: Record<string, unknown> = {}) => ({
  resourceType: "mcp",
  resourceId: "mcp-1",
  workspaceId: "ws-1",
  ...overrides,
});

const attachmentRow = (
  id: string,
  workspaceId: string,
  resourceId: string,
) => ({
  id,
  workspaceId,
  resourceType: "mcp",
  resourceId,
});

const world = (options: FakeDbOptions = {}) =>
  seedDb(
    {
      workspace: [
        { id: "ws-1", organizationId: "org-1" },
        { id: "ws-2", organizationId: "org-1" },
        { id: "ws-x", organizationId: "org-2" },
      ],
      mcp: [
        { id: "mcp-1", organizationId: "org-1", workspaceId: null },
        { id: "mcp-ws", organizationId: null, workspaceId: "ws-1" },
        { id: "mcp-foreign", organizationId: "org-2", workspaceId: null },
      ],
      attachment: [attachmentRow("att-ws2", "ws-2", "mcp-1")],
    },
    {
      unique: {
        attachment: [
          {
            name: "unique_attachment",
            columns: ["workspace_id", "resource_type", "resource_id"],
          },
        ],
      },
      ...options,
    },
  );

describe("attachment module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
  });

  describe.each([
    ["attachResource", attachResource],
    ["detachResource", detachResource],
  ])("%s input validation", (_name, fn) => {
    it("throws ValidationError for an invalid resourceType, before any query", async () => {
      await expect(
        fn(WORKSPACE, "org-1", target({ resourceType: "garbage" })),
      ).rejects.toThrow(new ValidationError("Invalid resourceType"));
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each(["resourceId", "workspaceId"])(
      "throws ValidationError when %s is empty, before any query",
      async (field) => {
        await expect(
          fn(ORGANIZATION, "org-1", target({ [field]: "" })),
        ).rejects.toThrow(
          new ValidationError("resourceId and workspaceId are required"),
        );
        expect(mockDb.select).not.toHaveBeenCalled();
      },
    );

    it("reports an invalid resourceType before an out-of-org workspace", async () => {
      await expect(
        fn(
          ORGANIZATION,
          "org-1",
          target({ resourceType: "garbage", workspaceId: "ws-x" }),
        ),
      ).rejects.toThrow(ValidationError);
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });

  describe("attachResource", () => {
    it("attaches a Shared resource of the org", async () => {
      vi.mocked(nanoid).mockReturnValueOnce("att-new");
      const fake = world();

      const row = await attachResource(WORKSPACE, "org-1", target());

      const record = attachmentRow("att-new", "ws-1", "mcp-1");
      expect(row).toEqual(record);
      expect(fake.tables.attachment).toContainEqual(record);
    });

    it("skips the workspace-in-org check at workspace scope", async () => {
      const fake = world();

      await attachResource(
        WORKSPACE,
        "org-1",
        target({ workspaceId: "ws-new" }),
      );

      expect(fake.tables.attachment).toHaveLength(2);
    });

    it("attaches into any workspace of the org at org scope", async () => {
      const fake = world();

      await attachResource(ORGANIZATION, "org-1", target());

      expect(fake.tables.attachment).toHaveLength(2);
    });

    it("throws NotFoundError at org scope when the workspace is outside the org", async () => {
      const fake = world();

      await expect(
        attachResource(ORGANIZATION, "org-1", target({ workspaceId: "ws-x" })),
      ).rejects.toThrow(
        new NotFoundError("Workspace not found in this organization"),
      );
      expect(fake.tables.attachment).toHaveLength(1);
    });

    it.each([
      ["a Workspace-private resource", "mcp-ws"],
      ["another organization's Shared resource", "mcp-foreign"],
      ["a missing resource", "mcp-gone"],
    ])("throws NotFoundError for %s", async (_label, resourceId) => {
      const fake = world();

      await expect(
        attachResource(WORKSPACE, "org-1", target({ resourceId })),
      ).rejects.toThrow(
        new NotFoundError("Org-scoped resource not found in this organization"),
      );
      expect(fake.tables.attachment).toHaveLength(1);
    });

    it("throws ConflictError when already attached (unique violation)", async () => {
      world();

      await expect(
        attachResource(WORKSPACE, "org-1", target({ workspaceId: "ws-2" })),
      ).rejects.toThrow(ConflictError);
    });

    it("re-throws non-unique insert errors", async () => {
      const boom = new Error("boom");
      world({
        onInsert: () => {
          throw boom;
        },
      });

      await expect(attachResource(WORKSPACE, "org-1", target())).rejects.toBe(
        boom,
      );
    });
  });

  describe("detachResource", () => {
    it("deletes only the matching workspace's attachment", async () => {
      const fake = world();
      fake.tables.attachment.push(attachmentRow("att-ws1", "ws-1", "mcp-1"));

      await expect(
        detachResource(WORKSPACE, "org-1", target()),
      ).resolves.toBeUndefined();

      expect(fake.tables.attachment).toEqual([
        attachmentRow("att-ws2", "ws-2", "mcp-1"),
      ]);
    });

    it("throws NotFoundError at org scope when the workspace is outside the org", async () => {
      const fake = world();
      fake.tables.attachment.push(attachmentRow("att-x", "ws-x", "mcp-1"));

      await expect(
        detachResource(ORGANIZATION, "org-1", target({ workspaceId: "ws-x" })),
      ).rejects.toThrow(NotFoundError);
      expect(fake.tables.attachment).toHaveLength(2);
    });

    it("throws NotFoundError when no such attachment exists", async () => {
      world();

      await expect(
        detachResource(WORKSPACE, "org-1", target()),
      ).rejects.toThrow(new NotFoundError("Attachment not found"));
    });
  });
});

const needsAttachment = (
  id: string,
  workspaceId: string,
  resourceType: string,
  resourceId: string,
) => ({ id, workspaceId, resourceType, resourceId });

const needsWorld = (
  attachments: Record<string, unknown>[] = [],
  onInsert?: (table: string, values: Record<string, unknown>) => void,
) =>
  seedDb(
    {
      workspace: [
        { id: "ws-1", organizationId: "org-1" },
        { id: "ws-2", organizationId: "org-1" },
      ],
      provider: [
        {
          id: "p1",
          name: "Primary",
          organizationId: "org-1",
          workspaceId: null,
        },
        {
          id: "p2",
          name: "Fallback",
          organizationId: "org-1",
          workspaceId: null,
        },
      ],
      skill: [
        {
          id: "s1",
          name: "Research",
          organizationId: "org-1",
          workspaceId: null,
        },
      ],
      mcp: [
        {
          id: "m1",
          name: "Docs",
          slug: "docs",
          authType: "None",
          organizationId: "org-1",
          workspaceId: null,
        },
      ],
      agent: [
        {
          id: "root",
          name: "Root",
          organizationId: "org-1",
          workspaceId: null,
          providerId: "p1",
          fallbackProviderId: "p2",
          modelId: "m1",
          skillIds: ["s1"],
          toolSetIds: ["m1"],
          subAgentIds: ["child"],
          archivedAt: null,
        },
        {
          id: "child",
          name: "Child",
          organizationId: "org-1",
          workspaceId: null,
          providerId: "p1",
          fallbackProviderId: null,
          modelId: "m1",
          skillIds: [],
          toolSetIds: [],
          subAgentIds: ["root"],
          archivedAt: null,
        },
      ],
      attachment: attachments,
    },
    {
      unique: {
        attachment: [
          {
            name: "unique_attachment",
            columns: ["workspace_id", "resource_type", "resource_id"],
          },
        ],
      },
      ...(onInsert ? { onInsert } : {}),
    },
  );

const agentTarget = {
  resourceType: "agent",
  resourceId: "root",
  workspaceId: "ws-1",
};

describe("attachResource needs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
  });

  it("refuses an Agent whose needs are unattached, naming them, and writes nothing", async () => {
    const fake = needsWorld();

    await expect(
      attachResource(WORKSPACE, "org-1", agentTarget),
    ).rejects.toThrow(ConflictError);
    await expect(
      attachResource(WORKSPACE, "org-1", agentTarget),
    ).rejects.toThrow(/Primary.*Fallback.*Research.*Docs.*Child/);
    expect(fake.tables.attachment).toEqual([]);
  });

  it("attaches the Agent and every nested or circular need once each when asked", async () => {
    const fake = needsWorld();

    const row = await attachResource(WORKSPACE, "org-1", agentTarget, {
      includeNeeds: true,
    });

    expect(row).toMatchObject({
      workspaceId: "ws-1",
      resourceType: "agent",
      resourceId: "root",
    });
    expect(
      fake.tables.attachment
        .map((a) => `${String(a.resourceType)}:${String(a.resourceId)}`)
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

  it("rolls back every Attachment when one insert fails", async () => {
    const boom = new Error("insert failed");
    const fake = needsWorld([], (_table, values) => {
      if (values.resourceId === "s1") throw boom;
    });

    await expect(
      attachResource(WORKSPACE, "org-1", agentTarget, { includeNeeds: true }),
    ).rejects.toBe(boom);
    expect(fake.tables.attachment).toEqual([]);
  });

  it("repairs an already-attached Agent's missing needs without duplicating its Attachment", async () => {
    const fake = needsWorld([
      needsAttachment("att-root", "ws-1", "agent", "root"),
      needsAttachment("att-p1", "ws-1", "provider", "p1"),
    ]);

    const row = await attachResource(WORKSPACE, "org-1", agentTarget, {
      includeNeeds: true,
    });

    expect(row).toMatchObject({
      id: "att-root",
      resourceType: "agent",
      resourceId: "root",
    });
    expect(
      fake.tables.attachment
        .map((a) => `${String(a.resourceType)}:${String(a.resourceId)}`)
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

  it("leaves the Agent's needs attached when the Agent is detached", async () => {
    const fake = needsWorld([
      needsAttachment("att-root", "ws-1", "agent", "root"),
      needsAttachment("att-p1", "ws-1", "provider", "p1"),
      needsAttachment("att-s1", "ws-1", "skill", "s1"),
    ]);

    await detachResource(WORKSPACE, "org-1", agentTarget);

    expect(
      fake.tables.attachment.map(
        (a) => `${String(a.resourceType)}:${String(a.resourceId)}`,
      ),
    ).toEqual(["provider:p1", "skill:s1"]);
  });
});
