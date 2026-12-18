import { describe, expect, it } from "vitest";
import { pinAgent, pinChat } from "./pin";
import { stubAcceptedSave } from "@/test/test-utils";

const BACKEND_URL = "http://localhost:4000";
const SCOPE = { orgId: "org1", workspaceId: "ws1" } as const;

describe("pinChat", () => {
  it("pins a Chat by PATCHing isPinned on the chat", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await pinChat(BACKEND_URL, SCOPE, "c1", true);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/chat/c1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ isPinned: true }),
      }),
    );
  });

  it("unpins a Chat by PATCHing isPinned false", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await pinChat(BACKEND_URL, SCOPE, "c1", false);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/chat/c1"),
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ isPinned: false }),
      }),
    );
  });
});

describe("pinAgent", () => {
  it("pins an Agent through the PUT pin sub-resource", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await pinAgent(BACKEND_URL, SCOPE, "a1", true);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("unpins an Agent through DELETE on the pin sub-resource", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await pinAgent(BACKEND_URL, SCOPE, "a1", false);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
