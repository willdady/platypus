import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  insertTimestamps,
  mockNoSession,
  mockSession,
  resetMockDb,
  seedDb,
  type FakeDb,
  type Row,
} from "../test-utils.ts";
import app from "../server.ts";

describe("Context Routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const baseUrl = "/users/me/contexts";
  const userId = "user-1";
  const now = new Date("2026-01-01T00:00:00.000Z");

  const contextRow = (over: Row = {}): Row => ({
    id: "ctx-1",
    userId,
    content: "Context content",
    createdAt: now,
    updatedAt: now,
    ...over,
  });

  const world = (contexts: Row[] = []): FakeDb =>
    seedDb(
      { context: contexts },
      {
        unique: {
          context: [{ name: "unique_context_user_id", columns: ["userId"] }],
        },
        defaults: { context: insertTimestamps() },
      },
    );

  const post = (body: unknown) =>
    app.request(baseUrl, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });

  describe("GET /", () => {
    it("lists the authenticated user's context without Workspace details", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      world([
        contextRow(),
        contextRow({ id: "ctx-other-user", userId: "user-2" }),
      ]);

      const res = await app.request(baseUrl);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        results: [
          {
            id: "ctx-1",
            userId,
            content: "Context content",
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
        ],
      });
    });

    it("returns 401 if not authenticated", async () => {
      mockNoSession();

      const res = await app.request(baseUrl);
      expect(res.status).toBe(401);
    });
  });

  describe("POST /", () => {
    it("creates the user's context", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      const fake = world();

      const res = await post({ content: "New global context" });

      expect(res.status).toBe(201);
      const created = fake.tables.context.at(-1)!;
      expect(created).toMatchObject({ userId, content: "New global context" });
      expect(await res.json()).toEqual({
        ...created,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    });

    it.each([null, "ws-1"])(
      "refuses a workspaceId in the request body (%s)",
      async (workspaceId) => {
        mockSession({ id: userId, email: "test@example.com" });
        const fake = world();

        const res = await post({
          content: "New context",
          workspaceId,
        });

        expect(res.status).toBe(400);
        expect(fake.queries.some((q) => q.kind === "insert")).toBe(false);
      },
    );

    it("returns 409 when the user already has a context", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      const fake = world([contextRow()]);

      const res = await post({ content: "Another context" });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "You already have a context for this scope",
      });
      expect(fake.tables.context).toHaveLength(1);
    });

    it("should validate content is required", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      world();

      const res = await post({});

      expect(res.status).toBe(400);
    });

    it("should return 401 if not authenticated", async () => {
      mockNoSession();

      const res = await post({ content: "New context" });

      expect(res.status).toBe(401);
    });
  });

  describe("PUT /:contextId", () => {
    const put = (body: unknown) =>
      app.request(`${baseUrl}/ctx-1`, {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      });

    it("should update a context", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      const fake = world([contextRow()]);

      const res = await put({ content: "Updated content" });

      expect(res.status).toBe(200);
      const updated = fake.tables.context[0];
      expect(updated).toMatchObject({
        id: "ctx-1",
        userId,
        content: "Updated content",
        createdAt: now,
      });
      expect(updated.updatedAt).not.toEqual(now);
      expect(await res.json()).toEqual({
        ...updated,
        createdAt: now.toISOString(),
        updatedAt: (updated.updatedAt as Date).toISOString(),
      });
    });

    it("should return 404 if context not found", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      world();

      const res = await app.request(`${baseUrl}/ctx-999`, {
        method: "PUT",
        body: JSON.stringify({ content: "Updated content" }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Context not found" });
    });

    it("should return 404 if context belongs to another user", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      const fake = world([
        contextRow({ id: "ctx-other-user", userId: "user-2" }),
      ]);

      const res = await app.request(`${baseUrl}/ctx-other-user`, {
        method: "PUT",
        body: JSON.stringify({ content: "Updated content" }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Context not found" });
      expect(fake.tables.context[0]).toMatchObject({
        content: "Context content",
      });
    });

    it("should validate content is required", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      world([contextRow()]);

      const res = await put({});

      expect(res.status).toBe(400);
    });

    it("should return 401 if not authenticated", async () => {
      mockNoSession();

      const res = await put({ content: "Updated content" });

      expect(res.status).toBe(401);
    });
  });

  describe("removed endpoints", () => {
    it("has no get-one endpoint", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      world([contextRow()]);

      const res = await app.request(`${baseUrl}/ctx-1`);

      expect(res.status).toBe(404);
    });

    it("has no delete endpoint", async () => {
      mockSession({ id: userId, email: "test@example.com" });
      const fake = world([contextRow()]);

      const res = await app.request(`${baseUrl}/ctx-1`, { method: "DELETE" });

      expect(res.status).toBe(404);
      expect(fake.tables.context).toHaveLength(1);
    });
  });
});
