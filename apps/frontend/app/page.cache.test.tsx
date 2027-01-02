import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";

const { replace, authState } = vi.hoisted(() => {
  const user: { id: string } | null = { id: "user-b" };
  return {
    replace: vi.fn(),
    authState: { user, actor: "operator", isAuthLoading: false },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/",
  useParams: () => ({}),
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({
    ...authState,
    orgMembership: null,
    accessReadError: null,
    retryAccessReads: vi.fn(),
    isPending: false,
  }),
  useBackendUrl: () => "http://test",
  useAuthClient: () => ({}),
}));

vi.mock("@/components/header", () => ({ Header: () => null }));
vi.mock("@/components/protected-route", () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

import Home from "./page";

const OWN_URL = "http://test/users/me/workspaces";
const ORGANIZATIONS_URL = "http://test/organizations";

type TestCache = Map<
  string,
  { data?: unknown; isLoading?: boolean; isValidating?: boolean }
>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function ownWorkspace(id: string, name: string, organizationId: string) {
  return {
    id,
    name,
    organizationId,
    organizationName: organizationId === "org-a" ? "Org A" : "Org B",
  };
}

function cached(cache: TestCache, url: string, results: unknown[]) {
  cache.set(url, {
    data: { results },
    isLoading: false,
    isValidating: false,
  });
}

function renderHome(cache: TestCache) {
  return render(
    <SWRConfig value={{ provider: () => cache }}>
      <Home />
    </SWRConfig>,
  );
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

beforeEach(() => {
  replace.mockReset();
  authState.user = { id: "user-b" };
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Home reads after a User switches in the same browser", () => {
  it("does not follow the previous User's cached own Workspaces while the fresh list loads", async () => {
    const cache: TestCache = new Map();
    cached(cache, OWN_URL, [ownWorkspace("ws-a", "Alice Workspace", "org-a")]);
    cached(cache, ORGANIZATIONS_URL, [{ id: "org-a", name: "Org A" }]);
    const freshList = deferred<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === OWN_URL) return freshList.promise;
      if (url === ORGANIZATIONS_URL) {
        return Promise.resolve(
          json({ results: [{ id: "org-b", name: "Org B" }] }),
        );
      }
      return Promise.resolve(json({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHome(cache);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(OWN_URL, expect.anything()),
    );
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();

    freshList.resolve(
      json({
        results: [ownWorkspace("ws-b", "Bob Workspace", "org-b")],
      }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/org-b/workspace/ws-b"),
    );
    expect(replace).not.toHaveBeenCalledWith("/org-a/workspace/ws-a");
  });

  it("does not follow the previous User's cached Organizations while the fallback read loads", async () => {
    const cache: TestCache = new Map();
    cached(cache, OWN_URL, []);
    cached(cache, ORGANIZATIONS_URL, [{ id: "org-a", name: "Org A" }]);
    const freshOrganizations = deferred<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === OWN_URL) return Promise.resolve(json({ results: [] }));
      if (url === ORGANIZATIONS_URL) return freshOrganizations.promise;
      return Promise.resolve(json({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHome(cache);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        ORGANIZATIONS_URL,
        expect.anything(),
      ),
    );
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();

    freshOrganizations.resolve(
      json({ results: [{ id: "org-b", name: "Org B" }] }),
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/org-b"));
    expect(replace).not.toHaveBeenCalledWith("/org-a");
  });

  it("shows the Workspace error card when the fresh own Workspaces read fails with an old list cached", async () => {
    const cache: TestCache = new Map();
    cached(cache, OWN_URL, [ownWorkspace("ws-a", "Alice Workspace", "org-a")]);
    cached(cache, ORGANIZATIONS_URL, [{ id: "org-a", name: "Org A" }]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === OWN_URL) {
        return Promise.resolve(json({ error: "Server error" }, 500));
      }
      return Promise.resolve(
        json({ results: [{ id: "org-b", name: "Org B" }] }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHome(cache);

    expect(
      await screen.findByText("Couldn't load workspaces"),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the Organization error card when the fresh fallback read fails with an old list cached", async () => {
    const cache: TestCache = new Map();
    cached(cache, OWN_URL, []);
    cached(cache, ORGANIZATIONS_URL, [{ id: "org-a", name: "Org A" }]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === OWN_URL) return Promise.resolve(json({ results: [] }));
      if (url === ORGANIZATIONS_URL) {
        return Promise.resolve(json({ error: "Server error" }, 500));
      }
      return Promise.resolve(json({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHome(cache);

    expect(
      await screen.findByText("Couldn't load organizations"),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
