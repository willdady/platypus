import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  USER_FACT_TEXT_MAX_LENGTH,
} from "@platypus/schemas";
import {
  mockNoSession,
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
} from "../test-utils.ts";
import app from "../server.ts";

const orgId = "org-1";
const workspaceId = "ws-1";
const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/user-facts`;

const now = new Date("2026-01-01T00:00:00.000Z");

function fact(over: Row = {}): Row {
  return {
    id: "fact-1",
    workspaceId,
    text: "Prefers concise answers",
    author: "user",
    agentSessionId: null,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function world(facts: Row[] = [], ownerId = "owner-1") {
  return seedDb({
    organization: [{ id: orgId, name: "Acme" }],
    workspace: [
      { id: workspaceId, organizationId: orgId, ownerId },
      { id: "ws-2", organizationId: orgId, ownerId: "other-owner" },
    ],
    organization_member: [
      {
        id: "m-owner",
        userId: ownerId,
        organizationId: orgId,
        role: "member",
      },
      {
        id: "m-admin",
        userId: "admin-1",
        organizationId: orgId,
        role: "admin",
      },
      {
        id: "m-member",
        userId: "member-1",
        organizationId: orgId,
        role: "member",
      },
    ],
    user_fact: facts,
  });
}

const post = (body: unknown) =>
  app.request(baseUrl, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

const patch = (id: string, body: unknown) =>
  app.request(`${baseUrl}/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

describe("User fact routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 401 when not authenticated", async () => {
    world();
    mockNoSession();

    const res = await app.request(baseUrl);

    expect(res.status).toBe(401);
  });

  it("lists a Workspace's facts newest updatedAt first, for the Owner", async () => {
    world([
      fact({ id: "fact-old", updatedAt: new Date("2026-01-01T00:00:00.000Z") }),
      fact({
        id: "fact-new",
        text: "Works remotely",
        updatedAt: new Date("2026-01-03T00:00:00.000Z"),
      }),
      fact({ id: "fact-theirs", workspaceId: "ws-2" }),
    ]);
    mockSession({ id: "owner-1" });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { id: string }[] };
    expect(body.results.map((row) => row.id)).toEqual(["fact-new", "fact-old"]);
  });

  it("lets an Org Admin who does not own the Workspace view facts", async () => {
    world([fact()]);
    mockSession({ id: "admin-1" });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(200);
    expect(((await res.json()) as { results: Row[] }).results).toHaveLength(1);
  });

  it.each([
    ["POST", () => post({ text: "Something" })],
    ["PATCH", () => patch("fact-1", { text: "Changed" })],
    ["DELETE", () => app.request(`${baseUrl}/fact-1`, { method: "DELETE" })],
  ])(
    "refuses %s to an Org Admin who does not own the Workspace",
    async (_, request) => {
      world([fact()]);
      mockSession({ id: "admin-1" });

      const res = await request();

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: "Only the workspace owner can perform this action",
      });
    },
  );

  it("refuses a member who is not an Org Admin", async () => {
    world([fact()]);
    mockSession({ id: "member-1" });

    const res = await app.request(baseUrl);

    expect(res.status).toBe(403);
  });

  it("creates a trimmed fact authored by the User", async () => {
    world();
    mockSession({ id: "owner-1" });

    const res = await post({ text: "  Likes tea  " });

    expect(res.status).toBe(201);
    const body = (await res.json()) as Row;
    expect(body).toMatchObject({
      workspaceId,
      text: "Likes tea",
      author: "user",
      agentSessionId: null,
    });
    expect(typeof body.id).toBe("string");
  });

  it("refuses empty text and text over the limit instead of shortening it", async () => {
    world();
    mockSession({ id: "owner-1" });

    const empty = await post({ text: "   " });
    expect(empty.status).toBe(400);

    const long = await post({
      text: "a".repeat(USER_FACT_TEXT_MAX_LENGTH + 1),
    });
    expect(long.status).toBe(400);
  });

  it("rejects unknown request keys", async () => {
    world();
    mockSession({ id: "owner-1" });

    const res = await post({ text: "Likes tea", author: "agent" });

    expect(res.status).toBe(400);
  });

  it("returns 409 with a message naming the way forward at the limit", async () => {
    world(
      Array.from({ length: USER_FACT_MAX_PER_WORKSPACE }, (_, i) =>
        fact({ id: `fact-${i}` }),
      ),
    );
    mockSession({ id: "owner-1" });

    const res = await post({ text: "One more" });

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Delete a fact first");
  });

  it("edits a fact and makes the User its author", async () => {
    world([fact({ author: "agent", agentSessionId: "session-1" })]);
    mockSession({ id: "owner-1" });

    const res = await patch("fact-1", { text: "  Prefers short replies  " });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: "fact-1",
      text: "Prefers short replies",
      author: "user",
      agentSessionId: "session-1",
    });
  });

  it("refuses an edit that matches another fact, leaving both facts as they were", async () => {
    const fake = world([
      fact({ id: "fact-1", text: "Prefers concise answers" }),
      fact({ id: "fact-2", text: "Likes tea" }),
    ]);
    mockSession({ id: "owner-1" });

    const res = await patch("fact-2", { text: "prefers concise answers." });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "You already have this fact." });
    expect(fake.tables.user_fact.map((row) => row.text)).toEqual([
      "Prefers concise answers",
      "Likes tea",
    ]);
  });

  it("lets an edit change only the fact's own case or spacing", async () => {
    world([fact({ id: "fact-1", text: "Prefers concise answers" })]);
    mockSession({ id: "owner-1" });

    const res = await patch("fact-1", {
      text: "  PREFERS   concise answers  ",
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: "fact-1",
      text: "PREFERS   concise answers",
    });
  });

  it("returns 404 for an unknown fact id even when its text matches another fact", async () => {
    world([fact({ id: "fact-1", text: "Prefers concise answers" })]);
    mockSession({ id: "owner-1" });

    const res = await patch("missing-fact", {
      text: "Prefers concise answers",
    });

    expect(res.status).toBe(404);
  });

  it.each([
    ["PATCH", () => patch("fact-1", { text: "Updated" })],
    ["DELETE", () => app.request(`${baseUrl}/fact-1`, { method: "DELETE" })],
  ])("acts as the signed-in Workspace Owner for %s", async (_, request) => {
    world([fact()], "owner-2");
    mockSession({ id: "owner-2" });

    const res = await request();

    expect(res.status).toBe(200);
  });

  it.each([
    ["PATCH", () => patch("fact-theirs", { text: "Changed" })],
    [
      "DELETE",
      () => app.request(`${baseUrl}/fact-theirs`, { method: "DELETE" }),
    ],
  ])("returns 404 for %s on another Workspace's fact", async (_, request) => {
    world([fact({ id: "fact-theirs", workspaceId: "ws-2" })]);
    mockSession({ id: "owner-1" });

    const res = await request();

    expect(res.status).toBe(404);
  });

  it("deletes a fact and returns a success message", async () => {
    world([fact()]);
    mockSession({ id: "owner-1" });

    const res = await app.request(`${baseUrl}/fact-1`, { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "User fact deleted" });
  });
});
