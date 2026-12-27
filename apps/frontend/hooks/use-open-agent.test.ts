import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  pathname: "/org1/workspace/ws1/sessions/s1",
  push: vi.fn(),
  mutate: vi.fn(),
  ownsWorkspace: true,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push }),
  usePathname: () => h.pathname,
}));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: h.mutate }) }));
vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ ownsWorkspace: h.ownsWorkspace }),
}));

import { useOpenAgent } from "./use-open-agent";

const BASE = "http://test/organizations/org1/workspaces/ws1";
const fetchMock = vi.fn();
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function answer(latestSessionId: string | null) {
  fetchMock.mockImplementation((url: string) =>
    Promise.resolve(
      url.includes("?")
        ? respond({ results: latestSessionId ? [{ id: latestSessionId }] : [] })
        : respond({ id: latestSessionId, messages: [] }),
    ),
  );
}
function open() {
  return renderHook(() => useOpenAgent({ orgId: "org1", workspaceId: "ws1" }));
}

beforeEach(() => {
  h.pathname = "/org1/workspace/ws1/sessions/s1";
  h.ownsWorkspace = true;
  h.push.mockReset();
  h.mutate.mockReset();
  h.mutate.mockImplementation((_key: string, data: unknown) => data);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("useOpenAgent", () => {
  it("loads the latest Session before going straight to it", async () => {
    answer("s2");
    let landed: (value: unknown) => void = () => {};
    h.mutate.mockReturnValue(new Promise((resolve) => (landed = resolve)));
    const { result } = open();

    act(() => void result.current.openAgent("a2"));
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toBe(`${BASE}/sessions/s2`);
    expect(result.current.openingAgentId).toBe("a2");
    expect(h.push).not.toHaveBeenCalled();

    await act(async () => landed(null));
    expect(h.push).toHaveBeenCalledWith("/org1/workspace/ws1/sessions/s2");
  });

  it("stays put when the latest Session is already open", async () => {
    answer("s1");
    const { result } = open();
    await act(() => result.current.openAgent("a1"));

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.openingAgentId).toBeNull();
  });

  it("starts a Session with an unused Agent, or shows its Sessions screen to a non-owner", async () => {
    answer(null);
    const owner = open();
    await act(() => owner.result.current.openAgent("a2"));
    expect(h.push).toHaveBeenLastCalledWith(
      "/org1/workspace/ws1/sessions?agentId=a2",
    );

    h.ownsWorkspace = false;
    const admin = open();
    await act(() => admin.result.current.openAgent("a2"));
    expect(h.push).toHaveBeenLastCalledWith(
      "/org1/workspace/ws1/agents/a2/sessions",
    );
  });

  it("ends the open when only the query changes, between two unused Agents", async () => {
    answer(null);
    h.pathname = "/org1/workspace/ws1/sessions";
    const { result } = open();
    await act(() => result.current.openAgent("a2"));

    expect(h.push).toHaveBeenCalledWith(
      "/org1/workspace/ws1/sessions?agentId=a2",
    );
    expect(result.current.openingAgentId).toBeNull();
  });

  it("falls back to the Agent's Sessions screen when the read fails", async () => {
    fetchMock.mockResolvedValue(respond({ error: "no" }, 500));
    const { result } = open();
    await act(() => result.current.openAgent("a2"));

    expect(h.push).toHaveBeenCalledWith(
      "/org1/workspace/ws1/agents/a2/sessions",
    );
  });

  it("drops an open still loading once the User goes elsewhere", async () => {
    let respondLate: (value: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((resolve) => (respondLate = resolve)),
    );
    const { result, rerender } = open();
    let opened: Promise<void> = Promise.resolve();
    act(() => {
      opened = result.current.openAgent("a2");
    });
    h.pathname = "/org1/workspace/ws1/sessions/s9";
    rerender();
    await act(async () => {
      respondLate(respond({ results: [{ id: "s2" }] }));
      await opened;
    });

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.openingAgentId).toBeNull();
  });
});
