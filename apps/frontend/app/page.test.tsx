import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const state = vi.hoisted(() => ({
  isAuthLoading: false,
  actor: "operator",
  organizations: [] as { id: string; name: string }[],
  error: undefined as { status: number; message: string } | undefined,
  mutate: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({
    user: { id: "u1" },
    actor: state.actor,
    isAuthLoading: state.isAuthLoading,
  }),
  useAuthClient: () => ({}),
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: () => ({
    data: state.error ? undefined : { results: state.organizations },
    error: state.error,
    isLoading: false,
    mutate: state.mutate,
  }),
}));

import Home from "./page";

beforeEach(() => {
  state.error = undefined;
  state.mutate.mockReset();
  state.actor = "operator";
});

afterEach(() => {
  state.isAuthLoading = false;
  state.organizations = [];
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

  it("shows a themed spinner while redirecting to the first organization", () => {
    state.organizations = [{ id: "org1", name: "Acme" }];
    render(<Home />);
    expectThemedSpinner();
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
    state.error = { status: 500, message: "Server error" };

    render(<Home />);

    expect(screen.getByText("Couldn't load organizations")).toBeInTheDocument();
    expect(screen.queryByText("No organizations yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.mutate).toHaveBeenCalledOnce();
  });
});
