import { describe, expect, it } from "vitest";
import { hideAgent } from "./hide";
import { stubAcceptedSave } from "@/test/test-utils";

const BACKEND_URL = "http://localhost:4000";
const SCOPE = { orgId: "org1", workspaceId: "ws1" } as const;

describe("hideAgent", () => {
  it("hides an Agent through the PUT hidden sub-resource", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await hideAgent(BACKEND_URL, SCOPE, "a1", true);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/hidden",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("unhides an Agent through DELETE on the hidden sub-resource", async () => {
    const fetchMock = stubAcceptedSave({ id: "x" });
    await hideAgent(BACKEND_URL, SCOPE, "a1", false);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:4000/organizations/org1/workspaces/ws1/agents/a1/hidden",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
