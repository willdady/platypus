import { describe, expect, it } from "vitest";
import { writeEntity } from "./api-write";
import { entityUpdateVerb } from "./write-verbs";
import { stubAcceptedSave } from "@/test/test-utils";

const BACKEND_URL = "http://localhost:4000";
const SCOPE = { orgId: "org1", workspaceId: "ws1" } as const;

const agentData = {
  name: "Bot",
  description: "A test Agent",
  providerId: "p1",
  modelId: "gpt-4o",
};

describe("entityUpdateVerb — the route contract", () => {
  it.each([
    "chat",
    "triggers",
    "webhooks",
    "a2a-endpoints",
    "artifacts",
    "members",
  ])("marks the %s family PATCH-only", (entity) => {
    expect(entityUpdateVerb(entity)).toBe("PATCH");
  });

  it("classifies templated kanban card and comment entities as PATCH", () => {
    expect(entityUpdateVerb("boards/b1/cards")).toBe("PATCH");
    expect(entityUpdateVerb("boards/b1/cards/c1")).toBe("PATCH");
    expect(entityUpdateVerb("boards/b1/cards/c1/comments")).toBe("PATCH");
    expect(entityUpdateVerb("boards/b1/cards/c1/comments/cm1")).toBe("PATCH");
  });

  it("keeps PUT entities on PUT and ignores query strings", () => {
    expect(entityUpdateVerb("agents")).toBe("PUT");
    expect(entityUpdateVerb("boards")).toBe("PUT");
    expect(entityUpdateVerb("triggers?includeFired=true")).toBe("PATCH");
    expect(entityUpdateVerb("chat?limit=100")).toBe("PATCH");
  });
});

describe("writeEntity — entity-derived update verb", () => {
  it("defaults a chat update (PATCH-only) to PATCH when method is omitted on a dynamic entity", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    const entity: string = "chat";
    await writeEntity(BACKEND_URL, entity, SCOPE, {
      id: "c1",
      data: { title: "Renamed" },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/chat/c1"),
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("defaults a trigger update to PATCH when method is omitted on a dynamic entity", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    const entity: string = "triggers";
    await writeEntity(BACKEND_URL, entity, SCOPE, {
      id: "t1",
      data: { name: "T" },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/triggers/t1"),
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("still defaults an agent update to PUT when method is omitted", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await writeEntity(BACKEND_URL, "agents", SCOPE, {
      id: "a1",
      data: agentData,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/agents/a1"),
      expect.objectContaining({ method: "PUT" }),
    );
  });
});

export function verbTypeProbes(): void {
  void writeEntity(BACKEND_URL, "chat", SCOPE, {
    id: "c1",
    data: { title: "x" },
    // @ts-expect-error the verb comes from the route table; a call site cannot override it
    method: "PUT",
  });
  const entity: string = "chat";
  void writeEntity(BACKEND_URL, entity, SCOPE, {
    id: "c1",
    data: { title: "x" },
    // @ts-expect-error a dynamic entity cannot override the verb either
    method: "PUT",
  });
}
