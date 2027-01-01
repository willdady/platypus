import { describe, it, expect, vi, beforeEach } from "vitest";
import { nanoid } from "nanoid";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";

vi.mock("nanoid", { spy: true });

vi.mock("./sub-agent-validation.ts", () => ({
  validateSubAgentAssignment: vi.fn(),
  SUB_AGENT_SELF_ASSIGNMENT_ERROR:
    "An agent cannot assign itself as a sub-agent",
}));

vi.mock("./agent-scope-validation.ts", () => ({
  findNonSharedReferences: vi.fn(),
}));

const { storageDelete } = vi.hoisted(() => ({ storageDelete: vi.fn() }));
vi.mock("../storage/index.ts", () => ({
  getStorage: () => ({ delete: storageDelete }),
}));

vi.mock("./avatar.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./avatar.ts")>()),
  storeAvatar: vi.fn(),
}));

import {
  createAgent,
  updateAgent,
  setAgentAvatar,
  clearAgentAvatar,
} from "./agent.ts";
import { storeAvatar } from "./avatar.ts";
import { validateSubAgentAssignment } from "./sub-agent-validation.ts";
import { findNonSharedReferences } from "./agent-scope-validation.ts";
import { LockedError, NotFoundError, ValidationError } from "../errors.ts";

const ctx = { orgId: "org-1", workspaceId: "ws-1" };
const workspaceScope = { kind: "workspace" as const, ctx };
const orgScope = { kind: "organization" as const, orgId: "org-1" };

const agentRow = (
  id: string,
  workspaceId: string | null,
  organizationId: string | null,
  extra: Row = {},
): Row => ({
  id,
  name: id,
  workspaceId,
  organizationId,
  avatarKey: null,
  avatarColor: 0,
  ...extra,
});

const world = () =>
  seedDb({
    agent: [
      agentRow("a1", "ws-1", null, { avatarKey: "agents/a1/avatar.webp" }),
      agentRow("other", "ws-2", null),
      agentRow("shared", null, "org-1"),
      agentRow("loose", null, "org-1", {
        avatarKey: "agents/loose/avatar.webp",
      }),
      agentRow("foreign", null, "org-2"),
    ],
    provider: [
      {
        id: "p1",
        organizationId: "org-1",
        modelIds: [{ id: "m1", passthroughFileTypes: [] }],
      },
      {
        id: "p-org",
        workspaceId: null,
        organizationId: "org-1",
        modelIds: [{ id: "m1", passthroughFileTypes: [] }],
      },
    ],
    skill: [{ id: "s1", workspaceId: "ws-1", organizationId: null }],
    mcp: [{ id: "t1", workspaceId: "ws-1", organizationId: null }],
    attachment: [
      {
        id: "att-1",
        workspaceId: "ws-1",
        resourceType: "agent",
        resourceId: "shared",
      },
      {
        id: "att-provider-p1",
        workspaceId: "ws-1",
        resourceType: "provider",
        resourceId: "p1",
      },
    ],
  });

const createFields = {
  name: "New Agent",
  description: "desc",
  providerId: "p1",
  modelId: "m1",
  search: false,
};

const find = (fake: ReturnType<typeof world>, id: string) =>
  fake.tables.agent.find((row) => row.id === id);

describe("agent module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockDb();
    vi.mocked(validateSubAgentAssignment).mockResolvedValue({ valid: true });
    vi.mocked(findNonSharedReferences).mockResolvedValue([]);
    storageDelete.mockResolvedValue(undefined);
  });

  describe("createAgent", () => {
    it("inserts a workspace-scoped agent under a generated id, deduping id arrays", async () => {
      vi.mocked(nanoid).mockReturnValueOnce("new-agent");
      const fake = world();

      const result = await createAgent(ctx, {
        ...createFields,
        toolSetIds: ["t1", "t1"],
        skillIds: ["s1", "s1"],
        subAgentIds: ["sub1", "sub1"],
      });

      const stored = {
        id: "new-agent",
        ...createFields,
        avatarColor: 1,
        toolSetIds: ["t1"],
        skillIds: ["s1"],
        subAgentIds: ["sub1"],
        workspaceId: "ws-1",
        organizationId: null,
      };
      expect(result).toEqual({ row: stored });
      expect(find(fake, "new-agent")).toEqual(stored);
      expect(validateSubAgentAssignment).toHaveBeenCalledWith(
        ctx,
        "new-agent",
        ["sub1"],
      );
    });

    it("skips sub-agent validation when none are assigned", async () => {
      world();
      await createAgent(ctx, { ...createFields, subAgentIds: [] });
      expect(validateSubAgentAssignment).not.toHaveBeenCalled();
    });

    it("returns an error and does not insert when sub-agent validation fails", async () => {
      const fake = world();
      vi.mocked(validateSubAgentAssignment).mockResolvedValueOnce({
        valid: false,
        error: "One or more sub-agents are not available in this workspace",
      });

      const result = await createAgent(ctx, {
        ...createFields,
        subAgentIds: ["missing"],
      });

      expect(result).toEqual({
        error: "One or more sub-agents are not available in this workspace",
      });
      expect(fake.tables.agent).toHaveLength(5);
    });
  });

  describe("updateAgent (workspace scope)", () => {
    it("throws NotFoundError when the agent is deleted before the write", async () => {
      const fake = world();
      vi.mocked(validateSubAgentAssignment).mockImplementationOnce(() => {
        fake.tables.agent = fake.tables.agent.filter((row) => row.id !== "a1");
        return Promise.resolve({ valid: true });
      });

      await expect(
        updateAgent(workspaceScope, "a1", { subAgentIds: ["sub1"] }),
      ).rejects.toThrow(NotFoundError);
    });

    it("updates only this Workspace's agent", async () => {
      const fake = world();

      const result = await updateAgent(workspaceScope, "a1", {
        name: "Renamed",
      });

      expect(result).toEqual({
        row: expect.objectContaining({ id: "a1", name: "Renamed" }) as unknown,
      });
      expect(find(fake, "a1")).toMatchObject({
        name: "Renamed",
        updatedAt: expect.any(Date) as unknown,
      });
      expect(find(fake, "other")?.name).toBe("other");
    });

    it("persists a cleared sampling param as null (#263)", async () => {
      const fake = world();
      find(fake, "a1")!.temperature = 0.7;

      await updateAgent(workspaceScope, "a1", { temperature: null });

      expect(find(fake, "a1")?.temperature).toBeNull();
    });

    it.each(["other", "loose", "foreign", "missing"])(
      "throws NotFoundError for %s, which is not visible here",
      async (id) => {
        const fake = world();
        const before = structuredClone(fake.tables.agent);

        await expect(
          updateAgent(workspaceScope, id, { name: "x" }),
        ).rejects.toThrow(NotFoundError);
        expect(fake.tables.agent).toEqual(before);
      },
    );

    it("throws LockedError for an attached Shared agent", async () => {
      const fake = world();

      await expect(
        updateAgent(workspaceScope, "shared", { name: "x" }),
      ).rejects.toThrow(LockedError);
      expect(find(fake, "shared")?.name).toBe("shared");
    });

    it("dedupes subAgentIds before validating and updating", async () => {
      const fake = world();

      await updateAgent(workspaceScope, "a1", {
        subAgentIds: ["sub1", "sub1"],
      });

      expect(validateSubAgentAssignment).toHaveBeenCalledWith(ctx, "a1", [
        "sub1",
      ]);
      expect(find(fake, "a1")?.subAgentIds).toEqual(["sub1"]);
    });

    it("returns an error and does not update when sub-agent validation fails", async () => {
      const fake = world();
      vi.mocked(validateSubAgentAssignment).mockResolvedValueOnce({
        valid: false,
        error: "An agent cannot assign itself as a sub-agent",
      });

      const result = await updateAgent(workspaceScope, "a1", {
        name: "x",
        subAgentIds: ["a1"],
      });

      expect(result).toEqual({
        error: "An agent cannot assign itself as a sub-agent",
      });
      expect(find(fake, "a1")?.name).toBe("a1");
    });
  });

  describe("updateAgent (organization scope)", () => {
    it("updates this organization's Shared agent after checking its references (#605)", async () => {
      const fake = world();

      const result = await updateAgent(orgScope, "loose", {
        providerId: "p-org",
        modelId: "m1",
        name: "Renamed",
        skillIds: ["s1", "s1"],
      });

      expect(result).toEqual({
        row: expect.objectContaining({
          id: "loose",
          name: "Renamed",
        }) as unknown,
      });
      expect(find(fake, "loose")).toMatchObject({
        name: "Renamed",
        skillIds: ["s1"],
      });
      expect(findNonSharedReferences).toHaveBeenCalledWith("org-1", {
        skillIds: ["s1"],
        subAgentIds: undefined,
        toolSetIds: undefined,
      });
    });

    it("throws NotFoundError when the agent is deleted before the write", async () => {
      const fake = world();
      vi.mocked(findNonSharedReferences).mockImplementationOnce(() => {
        fake.tables.agent = fake.tables.agent.filter(
          (row) => row.id !== "loose",
        );
        return Promise.resolve([]);
      });

      await expect(
        updateAgent(orgScope, "loose", {
          providerId: "p-org",
          modelId: "m1",
          name: "x",
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it.each(["a1", "foreign", "missing"])(
      "throws NotFoundError for %s, which is not Shared in this organization",
      async (id) => {
        const fake = world();
        const before = structuredClone(fake.tables.agent);

        await expect(
          updateAgent(orgScope, id, { providerId: "p1", name: "x" }),
        ).rejects.toThrow(NotFoundError);
        expect(fake.tables.agent).toEqual(before);
      },
    );

    it("rejects a self-assignment before checking references", async () => {
      const fake = world();

      const result = await updateAgent(orgScope, "loose", {
        providerId: "p1",
        subAgentIds: ["loose"],
      });

      expect(result).toEqual({
        error: "An agent cannot assign itself as a sub-agent",
      });
      expect(findNonSharedReferences).not.toHaveBeenCalled();
      expect(find(fake, "loose")?.subAgentIds).toBeUndefined();
    });

    it("names a workspace sub-agent through the shared-reference blocker", async () => {
      const fake = world();
      vi.mocked(findNonSharedReferences).mockResolvedValueOnce([
        { type: "subAgent", id: "a1", name: "Workspace Agent" },
      ]);

      const result = await updateAgent(orgScope, "loose", {
        providerId: "p-org",
        modelId: "m1",
        subAgentIds: ["a1"],
      });

      expect(result).toEqual({
        error:
          "A shared agent may only reference other shared (organization-scoped) resources",
        blockers: [{ type: "subAgent", id: "a1", name: "Workspace Agent" }],
      });
      expect(find(fake, "loose")?.subAgentIds).toBeUndefined();
    });

    it("refuses an archived Shared sub-agent", async () => {
      const fake = world();
      fake.tables.agent.push(
        agentRow("shared-archived", null, "org-1", {
          archivedAt: new Date("2026-01-01"),
        }),
      );

      const result = await updateAgent(orgScope, "loose", {
        providerId: "p-org",
        modelId: "m1",
        subAgentIds: ["shared-archived"],
      });

      expect(result).toEqual({
        error: "One or more sub-agents are not available in this organization",
      });
      expect(find(fake, "loose")?.subAgentIds).toBeUndefined();
    });

    it("blocks an update that references a workspace-private resource", async () => {
      const fake = world();
      vi.mocked(findNonSharedReferences).mockResolvedValueOnce([
        { type: "skill", id: "s1", name: "WS Skill" },
      ]);

      const result = await updateAgent(orgScope, "loose", {
        providerId: "p1",
        name: "x",
      });

      expect(result).toEqual({
        error:
          "A shared agent may only reference other shared (organization-scoped) resources",
        blockers: [{ type: "skill", id: "s1", name: "WS Skill" }],
      });
      expect(find(fake, "loose")?.name).toBe("loose");
    });
  });

  describe("setAgentAvatar", () => {
    it.each([
      ["workspace", workspaceScope, "a1", "agents/a1/avatar.webp"],
      ["organization", orgScope, "loose", "agents/loose/avatar.webp"],
    ] as const)(
      "stores the upload and persists its key (%s scope)",
      async (_label, scope, id, previousKey) => {
        const fake = world();
        const file = new File(["x"], "a.png", { type: "image/png" });
        vi.mocked(storeAvatar).mockResolvedValueOnce({ ok: true, key: "new" });

        const result = await setAgentAvatar(scope, id, file);

        expect(storeAvatar).toHaveBeenCalledWith(file, id);
        expect(result).toMatchObject({ id, avatarKey: "new" });
        expect(find(fake, id)?.avatarKey).toBe("new");
        expect(storageDelete).toHaveBeenCalledWith(previousKey);
      },
    );

    it("throws ValidationError for a rejected upload, leaving the key", async () => {
      const fake = world();
      vi.mocked(storeAvatar).mockResolvedValueOnce({
        ok: false,
        error: "Invalid file type",
      });

      await expect(setAgentAvatar(workspaceScope, "a1", null)).rejects.toThrow(
        new ValidationError("Invalid file type"),
      );
      expect(find(fake, "a1")?.avatarKey).toBe("agents/a1/avatar.webp");
    });

    it.each([
      [
        "an attached Shared agent at workspace scope",
        workspaceScope,
        "shared",
        LockedError,
      ],
      ["another Workspace's agent", workspaceScope, "other", NotFoundError],
      [
        "a Workspace agent at organization scope",
        orgScope,
        "a1",
        NotFoundError,
      ],
      ["another organization's agent", orgScope, "foreign", NotFoundError],
    ] as const)("rejects %s", async (_label, scope, id, error) => {
      world();

      await expect(setAgentAvatar(scope, id, null)).rejects.toThrow(error);
      expect(storeAvatar).not.toHaveBeenCalled();
    });

    it.each([
      ["workspace", workspaceScope, "a1"],
      ["organization", orgScope, "loose"],
    ] as const)(
      "throws NotFoundError and removes only the stored new avatar when the key save fails (%s scope)",
      async (_label, scope, id) => {
        const fake = world();
        const previousKey = find(fake, id)?.avatarKey;
        vi.mocked(storeAvatar).mockImplementationOnce(() => {
          fake.tables.agent = fake.tables.agent.filter((a) => a.id !== id);
          return Promise.resolve({ ok: true, key: "new" });
        });

        await expect(setAgentAvatar(scope, id, null)).rejects.toThrow(
          NotFoundError,
        );
        expect(storageDelete).toHaveBeenCalledWith("new");
        expect(storageDelete).not.toHaveBeenCalledWith(previousKey);
      },
    );
  });

  describe("clearAgentAvatar", () => {
    it.each([
      ["workspace", workspaceScope, "a1", "agents/a1/avatar.webp"],
      ["organization", orgScope, "loose", "agents/loose/avatar.webp"],
    ] as const)(
      "removes the stored avatar and clears the key (%s scope)",
      async (_label, scope, id, previousKey) => {
        const fake = world();

        const row = await clearAgentAvatar(scope, id);

        expect(storageDelete).toHaveBeenCalledWith(previousKey);
        expect(row).toMatchObject({ id, avatarKey: null });
        expect(find(fake, id)?.avatarKey).toBeNull();
      },
    );

    it.each([
      [
        "an attached Shared agent at workspace scope",
        workspaceScope,
        "shared",
        LockedError,
      ],
      [
        "a Workspace agent at organization scope",
        orgScope,
        "a1",
        NotFoundError,
      ],
    ] as const)("rejects %s", async (_label, scope, id, error) => {
      world();

      await expect(clearAgentAvatar(scope, id)).rejects.toThrow(error);
      expect(storageDelete).not.toHaveBeenCalled();
    });

    it.each([
      ["workspace", workspaceScope, "a1"],
      ["organization", orgScope, "loose"],
    ] as const)(
      "throws NotFoundError when the agent is deleted mid-request (%s scope)",
      async (_label, scope, id) => {
        const fake = world();
        storageDelete.mockImplementationOnce(() => {
          fake.tables.agent = fake.tables.agent.filter((a) => a.id !== id);
          return Promise.resolve();
        });

        await expect(clearAgentAvatar(scope, id)).rejects.toThrow(
          NotFoundError,
        );
      },
    );
  });
});
