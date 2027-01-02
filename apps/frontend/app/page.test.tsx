import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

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

describe("Home", () => {
  it("shows a themed spinner while auth loads", () => {
    state.isAuthLoading = true;
    render(<Home />);
    expectThemedSpinner();
  });

  it("shows a themed spinner while deciding which Workspace to open", () => {
    setOwn([ownWorkspace("ws1", "Alpha")]);
    render(<Home />);

    expectThemedSpinner();
    expect(screen.queryByText("No organizations yet")).not.toBeInTheDocument();
    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("replaces to the remembered Workspace while it is still among the User's own", () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    setOwn([
      ownWorkspace("ws1", "Alpha", "org1", "Acme"),
      ownWorkspace("ws2", "Beta", "org2", "Globex"),
    ]);

    render(<Home />);

    expect(state.router.replace).toHaveBeenCalledWith("/org2/workspace/ws2");
  });

  it("opens the first own Workspace by name when none is remembered", () => {
    setOwn([
      ownWorkspace("ws2", "Beta", "org2", "Globex"),
      ownWorkspace("ws1", "Alpha", "org1", "Acme"),
    ]);

    render(<Home />);

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("falls back to the first own Workspace by name when the remembered one is gone", () => {
    localStorage.setItem("last-workspace:u1", "ws-gone");
    setOwn([ownWorkspace("ws2", "Beta"), ownWorkspace("ws1", "Alpha")]);

    render(<Home />);

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("keeps each User's remembered Workspace separate in one browser", () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    const workspaces = [
      ownWorkspace("ws1", "Alpha"),
      ownWorkspace("ws2", "Beta"),
    ];
    setOwn(workspaces);

    state.user = { id: "u2" };
    render(<Home />);

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("uses the remembered Workspace for the User who set it", () => {
    localStorage.setItem("last-workspace:u1", "ws2");
    setOwn([ownWorkspace("ws1", "Alpha"), ownWorkspace("ws2", "Beta")]);

    render(<Home />);

    expect(state.router.replace).toHaveBeenCalledWith("/org1/workspace/ws2");
  });

  it("shows the Workspace error card with a retry when the own Workspaces read fails", () => {
    setOwn([], {
      data: undefined,
      error: { status: 500, message: "Server error" },
      mutate: OWN_MUTATE,
    });
    setOrganizations([{ id: "org1", name: "Acme" }], {
      mutate: ORGANIZATIONS_MUTATE,
    });

    render(<Home />);

    expect(screen.getByText("Couldn't load workspaces")).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load organizations"),
    ).not.toBeInTheDocument();
    expect(state.router.replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(OWN_MUTATE).toHaveBeenCalledOnce();
    expect(ORGANIZATIONS_MUTATE).not.toHaveBeenCalled();
  });

  it("shows a themed spinner while redirecting to the first organization", () => {
    setOrganizations([{ id: "org1", name: "Acme" }]);
    render(<Home />);
    expectThemedSpinner();
    expect(state.router.replace).toHaveBeenCalledWith("/org1");
  });

  it("says there are no organizations yet when the user has none", () => {
    render(<Home />);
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

  it("offers a non-Super Admin no Create organization and says who can", () => {
    state.actor = "org-admin";
    render(<Home />);

    expect(
      screen.getByText(/Only a Super Admin can create an Organization/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Create organization" }),
    ).not.toBeInTheDocument();
  });

  it("shows a failed organization read with a retry, not an empty page", () => {
    setOrganizations([], {
      data: undefined,
      error: { status: 500, message: "Server error" },
      mutate: ORGANIZATIONS_MUTATE,
    });

    render(<Home />);

    expect(screen.getByText("Couldn't load organizations")).toBeInTheDocument();
    expect(screen.queryByText("No organizations yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(ORGANIZATIONS_MUTATE).toHaveBeenCalledOnce();
  });
});
