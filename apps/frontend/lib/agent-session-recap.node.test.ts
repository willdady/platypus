import { describe, expect, it, vi } from "vitest";
import { startSessionRecap } from "./agent-session-recap";

describe("startSessionRecap", () => {
  it("POSTs without waiting and keeps the request alive across navigation", () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);

    startSessionRecap(
      "http://test",
      { orgId: "org1", workspaceId: "ws1" },
      "session-1",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/sessions/session-1/recap",
      {
        method: "POST",
        credentials: "include",
        keepalive: true,
      },
    );
  });

  it("swallows a network failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);

    startSessionRecap(
      "http://test",
      { orgId: "org1", workspaceId: "ws1" },
      "session-1",
    );

    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a backend URL", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    startSessionRecap(
      undefined,
      { orgId: "org1", workspaceId: "ws1" },
      "session-1",
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
