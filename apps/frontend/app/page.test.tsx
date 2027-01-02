import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

type Read = {
  data?: unknown;
  error?: { status: number; message: string };
  isLoading?: boolean;
  mutate: ReturnType<typeof vi.fn>;
};

const state = vi.hoisted(() => {
  const user: { id: string } | null = { id: "u1" };
  const reads: Record<string, Read> = {};
  return {
    isAuthLoading: false,
    user,
    actor: "operator",
    router: { replace: vi.fn() },
    reads,
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  usePathname: () => "/",
  useParams: () => ({}),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({
    user: state.user,
    actor: state.actor,
    isAuthLoading: state.isAuthLoading,
    orgMembership: null,
    accessReadError: null,
    retryAccessReads: vi.fn(),
  }),
  useAuthClient: () => ({}),
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (entity: string) => {
    const read = state.reads[entity];
    return {
      data: read?.data,
      error: read?.error,
      isLoading: read?.isLoading ?? false,
      mutate: read?.mutate,
    };
  },
}));

import Home from "./page";

const OWN_ENTITY = "users/me/workspaces";

function ownWorkspace(
  id: string,
  name: string,
  organizationId = "org1",
  organizationName = "Acme",
) {
  return { id, name, organizationId, organizationName };
}

function setOwn(
  results: ReturnType<typeof ownWorkspace>[],
  overrides: Partial<Read> = {},
) {
  state.reads[OWN_ENTITY] = {
    data: { results },
    isLoading: false,
    mutate: vi.fn(),
    ...overrides,
  };
}

function setOrganizations(
  results: { id: string; name: string }[],
  overrides: Partial<Read> = {},
) {
  state.reads.organizations = {
    data: { results },
    isLoading: false,
    mutate: vi.fn(),
    ...overrides,
  };
}

const OWN_MUTATE = vi.fn();
const ORGANIZATIONS_MUTATE = vi.fn();

beforeEach(() => {
  localStorage.clear();
  state.isAuthLoading = false;
  state.user = { id: "u1" };
  state.actor = "operator";
  state.reads = {};
  state.router.replace.mockReset();
  OWN_MUTATE.mockReset();
  ORGANIZATIONS_MUTATE.mockReset();
  setOwn([], { mutate: OWN_MUTATE });
  setOrganizations([], { mutate: ORGANIZATIONS_MUTATE });
});

afterEach(() => {
  state.isAuthLoading = false;
  state.user = { id: "u1" };
  state.actor = "operator";
});

function expectThemedSpinner() {
  const spinner = screen.getByRole("status", { name: "Loading" });
  expect(spinner).toHaveClass("text-muted-foreground");
  expect(spinner.outerHTML).not.toContain("gray-");
}

async function renderHome() {
  // eslint-disable-next-line testing-library/no-unnecessary-act
  await act(async () => {
    render(<Home />);
  });
}

describe("Home", () => {
  it("shows a themed spinner while auth loads", async () => {
    state.isAuthLoading = true;
    await renderHome();
    expectThemedSpinner();
  });

  it("shows a themed spinner while deciding which Workspace to open", async () => {
    setOwn([ownWorkspace("ws1", "Alpha")]);
    await renderHome();

    expectThemedSpinner();
    expect(screen.queryByText("No organizations yet")).not.toBeInTheDocument();
    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("replaces to the remembered Workspace while it is still among the User's own", async () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    setOwn([
      ownWorkspace("ws1", "Alpha", "org1", "Acme"),
      ownWorkspace("ws2", "Beta", "org2", "Globex"),
    ]);

    await renderHome();

    expect(state.router.replace).toHaveBeenCalledWith("/org2/workspace/ws2");
  });

  it("opens the first own Workspace by name when none is remembered", async () => {
    setOwn([
      ownWorkspace("ws2", "Beta", "org2", "Globex"),
      ownWorkspace("ws1", "Alpha", "org1", "Acme"),
    ]);

    await renderHome();

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("falls back to the first own Workspace by name when the remembered one is gone", async () => {
    localStorage.setItem("last-workspace:u1", "ws-gone");
    setOwn([ownWorkspace("ws2", "Beta"), ownWorkspace("ws1", "Alpha")]);

    await renderHome();

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("keeps each User's remembered Workspace separate in one browser", async () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    const workspaces = [
      ownWorkspace("ws1", "Alpha"),
      ownWorkspace("ws2", "Beta"),
    ];
    setOwn(workspaces);

    state.user = { id: "u2" };
    await renderHome();

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("uses the remembered Workspace for the User who set it", async () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    setOwn([ownWorkspace("ws1", "Alpha"), ownWorkspace("ws2", "Beta")]);

    await renderHome();

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws2");
  });

  it("shows the Workspace error card with a retry when the own Workspaces read fails", async () => {
    setOwn([], {
      data: undefined,
      error: { status: 500, message: "Server error" },
      mutate: OWN_MUTATE,
    });
    setOrganizations([{ id: "org1", name: "Acme" }], {
      mutate: ORGANIZATIONS_MUTATE,
    });

    await renderHome();

    expect(screen.getByText("Couldn't load workspaces")).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load organizations"),
    ).not.toBeInTheDocument();
    expect(state.router.replace).not.toHaveBeenCalled();

    OWN_MUTATE.mockClear();
    ORGANIZATIONS_MUTATE.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(OWN_MUTATE).toHaveBeenCalledOnce();
    expect(ORGANIZATIONS_MUTATE).not.toHaveBeenCalled();
  });

  it("shows a themed spinner while redirecting to the first organization", async () => {
    setOrganizations([{ id: "org1", name: "Acme" }]);
    await renderHome();
    expectThemedSpinner();
    expect(state.router.replace).toHaveBeenCalledWith("/org1");
  });

  it("says there are no organizations yet when the user has none", async () => {
    await renderHome();
    const title = screen.getByText("No organizations yet");
    expect(title).toBeInTheDocument();
    /* eslint-disable testing-library/no-node-access */
    expect(title.closest("[data-slot='empty']")).toHaveClass(
      "flex-none",
      "max-w-md",
    );
    /* eslint-enable testing-library/no-node-access */
    expect(
      screen.getByRole("link", { name: "Create organization" }),
    ).toHaveAttribute("href", "/create");
  });

  it("offers a non-Super Admin no Create organization and says who can", async () => {
    state.actor = "org-admin";
    await renderHome();

    expect(
      screen.getByText(/Only a Super Admin can create an Organization/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Create organization" }),
    ).not.toBeInTheDocument();
  });

  it("shows a failed organization read with a retry, not an empty page", async () => {
    setOrganizations([], {
      data: undefined,
      error: { status: 500, message: "Server error" },
      mutate: ORGANIZATIONS_MUTATE,
    });

    await renderHome();

    expect(screen.getByText("Couldn't load organizations")).toBeInTheDocument();
    expect(screen.queryByText("No organizations yet")).not.toBeInTheDocument();
    ORGANIZATIONS_MUTATE.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(ORGANIZATIONS_MUTATE).toHaveBeenCalledOnce();
  });
});
