import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";

const { replace, authState } = vi.hoisted(() => ({
  replace: vi.fn(),
  authState: { ownsWorkspace: true },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    isPending: false,
    ownsWorkspace: authState.ownsWorkspace,
  }),
  useBackendUrl: () => "http://test",
}));

import { AgentSessionsEntry } from "./agent-sessions-entry";

const BASE = "http://test/organizations/org1/workspaces/ws1";
const AGENT_URL = `${BASE}/agents/a1`;
const SESSIONS_URL = `${BASE}/sessions?agentId=a1&kind=interactive&limit=1`;
const AGENT = { id: "a1", name: "Agent One" };

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function oldList(ids: string[]) {
  return {
    results: ids.map((id) => ({
      id,
      labelText: id,
      status: "succeeded",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastActiveAt: "2026-01-01T00:00:00.000Z",
    })),
    totalCount: ids.length,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderEntryWithCache(cache: Map<string, { data?: unknown }>) {
  return render(
    <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
      <AgentSessionsEntry orgId="org1" workspaceId="ws1" agentId="a1" />
    </SWRConfig>,
  );
}

async function renderWithFresh(
  oldData: unknown,
): Promise<ReturnType<typeof deferred<Response>>> {
  const cache = new Map<string, { data?: unknown }>();
  cache.set(SESSIONS_URL, { data: oldData });
  const sessions = deferred<Response>();
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url === AGENT_URL) return Promise.resolve(json(AGENT));
    if (url === SESSIONS_URL) return sessions.promise;
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  renderEntryWithCache(cache);
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(SESSIONS_URL, expect.anything()),
  );
  return sessions;
}

beforeEach(() => {
  replace.mockReset();
  authState.ownsWorkspace = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentSessionsEntry with a cached old list", () => {
  it("does not redirect on an old cached Session and opens an empty one after the fresh list says none", async () => {
    const sessions = await renderWithFresh(oldList(["old"]));

    expect(replace).not.toHaveBeenCalled();
    sessions.resolve(json({ results: [], totalCount: 0 }));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions?agentId=a1",
      ),
    );
    expect(replace).not.toHaveBeenCalledWith(
      "/org1/workspace/ws1/sessions/old",
    );
  });

  it("opens the first Session started since the cached list was empty", async () => {
    const sessions = await renderWithFresh(oldList([]));

    expect(replace).not.toHaveBeenCalled();
    sessions.resolve(json(oldList(["first"])));

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(replace.mock.calls).toEqual([
      ["/org1/workspace/ws1/sessions/first"],
    ]);
  });

  it("waits for the fresh list and opens the newer Session instead of the cached older one", async () => {
    const sessions = await renderWithFresh(oldList(["old"]));

    expect(replace).not.toHaveBeenCalled();
    sessions.resolve(json(oldList(["newer"])));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions/newer",
      ),
    );
    expect(replace).not.toHaveBeenCalledWith(
      "/org1/workspace/ws1/sessions/old",
    );
  });
});
