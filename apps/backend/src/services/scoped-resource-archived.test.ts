import { describe, it, expect, beforeEach } from "vitest";
import { resetMockDb, seedDb } from "../test-utils.ts";
import { db } from "../index.ts";
import {
  listOrgScoped,
  listOrgScopedIds,
  listScoped,
  listScopedByIds,
  listScopedByIdsForWorkspaces,
  resolveOrgScoped,
  resolveScoped,
  resolveScopedByName,
} from "./scoped-resource.ts";

const ctx = { orgId: "org-1", workspaceId: "ws-1" };

describe("shared resolvers leave archived Agents out", () => {
  beforeEach(() => {
    resetMockDb();
    seedDb({
      agent: [
        {
          id: "active-ws",
          name: "Helper",
          workspaceId: "ws-1",
          organizationId: null,
        },
        {
          id: "archived-ws",
          name: "Archived Helper",
          workspaceId: "ws-1",
          organizationId: null,
          archivedAt: "2026-01-01",
        },
        {
          id: "active-shared",
          name: "Shared",
          workspaceId: null,
          organizationId: "org-1",
        },
        {
          id: "archived-shared",
          name: "Archived Shared",
          workspaceId: null,
          organizationId: "org-1",
          archivedAt: "2026-01-01",
        },
      ],
      attachment: [
        {
          id: "att-active",
          workspaceId: "ws-1",
          resourceType: "agent",
          resourceId: "active-shared",
        },
        {
          id: "att-archived",
          workspaceId: "ws-1",
          resourceType: "agent",
          resourceId: "archived-shared",
        },
      ],
    });
  });

  it("resolveScoped, resolveScopedByName and the list resolvers skip them", async () => {
    await expect(
      resolveScoped(db, "agent", "archived-ws", ctx),
    ).resolves.toBeNull();
    await expect(
      resolveScoped(db, "agent", "archived-shared", ctx),
    ).resolves.toBeNull();
    await expect(
      resolveScopedByName(db, "agent", "Archived Helper", ctx),
    ).resolves.toBeNull();
    await expect(
      resolveScopedByName(db, "agent", "Archived Shared", ctx),
    ).resolves.toBeNull();
    const listed = await listScoped(db, "agent", ctx);
    expect(listed.map((r) => r.row.id).sort()).toEqual([
      "active-shared",
      "active-ws",
    ]);
    const byIds = await listScopedByIds(
      db,
      "agent",
      ["active-ws", "archived-ws", "active-shared", "archived-shared"],
      ctx,
    );
    expect(byIds.map((r) => r.row.id).sort()).toEqual([
      "active-shared",
      "active-ws",
    ]);
    const byWorkspaces = await listScopedByIdsForWorkspaces(
      db,
      "agent",
      ["active-ws", "archived-ws", "active-shared", "archived-shared"],
      [ctx],
    );
    expect([...byWorkspaces.get("ws-1")!.keys()].sort()).toEqual([
      "active-shared",
      "active-ws",
    ]);
  });

  it("the organization resolvers skip them too", async () => {
    await expect(
      resolveOrgScoped(db, "agent", "archived-shared", "org-1"),
    ).resolves.toBeNull();
    const rows = await listOrgScoped(db, "agent", "org-1");
    expect(rows.map((r) => r.id)).toEqual(["active-shared"]);
    const ids = await listOrgScopedIds(
      db,
      "agent",
      ["active-shared", "archived-shared"],
      "org-1",
    );
    expect([...ids]).toEqual(["active-shared"]);
  });
});
