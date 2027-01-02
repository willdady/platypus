import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockNoSession,
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
} from "../test-utils.ts";
import app from "../server.ts";

const baseUrl = "/users/me/workspaces";

const caller = { id: "u1", email: "caller@example.com", role: "user" };

function seedWorld({
  workspaces = [],
  members = [],
}: {
  workspaces?: Row[];
  members?: Row[];
} = {}) {
  return seedDb({
    organization: [
      { id: "org-acme", name: "Acme" },
      { id: "org-globex", name: "Globex" },
    ],
    user: [
      { id: "u1", name: "Caller" },
      { id: "u2", name: "Other" },
    ],
    organization_member: members,
    workspace: workspaces,
  });
}

const workspace = (over: Row = {}): Row => ({
  id: "ws-1",
  organizationId: "org-acme",
  ownerId: "u1",
  name: "Alpha",
  ...over,
});

const member = (over: Row = {}): Row => ({
  id: "m-1",
  organizationId: "org-acme",
  userId: "u1",
  role: "member",
  ...over,
});

describe("GET /users/me/workspaces", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("requires a session", async () => {
    mockNoSession();

    const res = await app.request(baseUrl);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("lists only the caller's own Workspaces, sorted by Organization then Workspace", async () => {
    mockSession(caller);
    seedWorld({
      members: [
        member({ id: "m-acme", organizationId: "org-acme" }),
        member({ id: "m-globex", organizationId: "org-globex" }),
      ],
      workspaces: [
        workspace({
          id: "ws-globex-b",
          organizationId: "org-globex",
          name: "Beta",
        }),
        workspace({
          id: "ws-acme-b",
          organizationId: "org-acme",
          name: "Beta",
        }),
        workspace({
          id: "ws-globex-a",
          organizationId: "org-globex",
          name: "Alpha",
        }),
        workspace({
          id: "ws-acme-a",
          organizationId: "org-acme",
          name: "Alpha",
        }),
        workspace({
          id: "ws-other",
          organizationId: "org-acme",
          ownerId: "u2",
          name: "Theirs",
        }),
      ],
    });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        {
          id: "ws-acme-a",
          name: "Alpha",
          organizationId: "org-acme",
          organizationName: "Acme",
        },
        {
          id: "ws-acme-b",
          name: "Beta",
          organizationId: "org-acme",
          organizationName: "Acme",
        },
        {
          id: "ws-globex-a",
          name: "Alpha",
          organizationId: "org-globex",
          organizationName: "Globex",
        },
        {
          id: "ws-globex-b",
          name: "Beta",
          organizationId: "org-globex",
          organizationName: "Globex",
        },
      ],
    });
  });

  it("does not include Workspaces an Org Admin does not own", async () => {
    mockSession({ ...caller, role: "user" });
    seedWorld({
      members: [
        member({ id: "m-admin", organizationId: "org-acme", role: "admin" }),
      ],
      workspaces: [
        workspace({ id: "ws-mine", name: "Mine" }),
        workspace({
          id: "ws-theirs",
          ownerId: "u2",
          name: "Theirs",
        }),
      ],
    });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        {
          id: "ws-mine",
          name: "Mine",
          organizationId: "org-acme",
          organizationName: "Acme",
        },
      ],
    });
  });

  it("leaves out Workspaces in an Organization the caller is no longer a member of", async () => {
    mockSession(caller);
    seedWorld({
      members: [
        member({ id: "m-acme", organizationId: "org-acme" }),
        member({
          id: "m-globex",
          organizationId: "org-globex",
          userId: "u2",
        }),
      ],
      workspaces: [
        workspace({
          id: "ws-acme",
          organizationId: "org-acme",
          name: "Acme WS",
        }),
        workspace({
          id: "ws-globex",
          organizationId: "org-globex",
          name: "Globex WS",
        }),
      ],
    });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        {
          id: "ws-acme",
          name: "Acme WS",
          organizationId: "org-acme",
          organizationName: "Acme",
        },
      ],
    });
  });

  it("includes a Super Admin's own Workspaces without an Organization membership", async () => {
    mockSession({ ...caller, role: "admin" });
    seedWorld({
      members: [],
      workspaces: [
        workspace({
          id: "ws-acme",
          organizationId: "org-acme",
          name: "Acme WS",
        }),
      ],
    });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        {
          id: "ws-acme",
          name: "Acme WS",
          organizationId: "org-acme",
          organizationName: "Acme",
        },
      ],
    });
  });
});
