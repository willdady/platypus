import { describe, expect, it, vi } from "vitest";
import { pinEntity } from "./pin";
import { jsonResponse } from "@/test/test-utils";

const BACKEND_URL = "http://localhost:4000";
const SCOPE = { orgId: "org1", workspaceId: "ws1" } as const;

function respondOk() {
  const fetchMock =
    vi.fn<(input: RequestInfo | URL, init: RequestInit) => Promise<Response>>();
  fetchMock.mockResolvedValue(jsonResponse(200, { id: "x" }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("pinEntity — one helper for both pin contracts", () => {
  it("pins a Chat by PATCHing isPinned on the chat", async () => {
    const fetchMock = respondOk();
    await pinEntity(BACKEND_URL, SCOPE, "chat", "c1", true);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/chat/c1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ isPinned: true }),
      }),
    );
  });

  it("unpins a Chat by PATCHing isPinned false", async () => {
    const fetchMock = respondOk();
    await pinEntity(BACKEND_URL, SCOPE, "chat", "c1", false);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/chat/c1"),
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ isPinned: false }),
      }),
    );
  });

  it("pins an Agent through the PUT pin sub-resource", async () => {
    const fetchMock = respondOk();
    await pinEntity(BACKEND_URL, SCOPE, "agents", "a1", true);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("unpins an Agent through DELETE on the pin sub-resource", async () => {
    const fetchMock = respondOk();
    await pinEntity(BACKEND_URL, SCOPE, "agents", "a1", false);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
