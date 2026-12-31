import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { resolveActor } from "@/lib/authorization";

const { authState } = vi.hoisted(() => ({
  authState: {
    user: null as {
      id: string;
      name: string;
      email: string;
      role?: string;
    } | null,
    isPending: false,
    orgRole: null as "admin" | null,
  },
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({
    ...authState,
    actor: resolveActor({
      isOperator: authState.user?.role === "admin",
      orgRole: authState.orgRole,
      ownsWorkspace: false,
    }),
  }),
  useAuthClient: () => ({ signOut: () => Promise.resolve() }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const theme = vi.hoisted(() => ({ theme: "system", setTheme: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => theme }));

import { UserMenu } from "./user-menu";

beforeEach(() => {
  authState.user = null;
  authState.isPending = false;
  authState.orgRole = null;
});

describe("UserMenu", () => {
  it("holds the trigger's slot while the session resolves", () => {
    authState.isPending = true;
    render(<UserMenu />);

    const placeholder = screen.getByRole("status", {
      name: "Loading account",
    });
    expect(placeholder).toHaveClass("size-7");
  });

  it("renders nothing once the reader is known to be signed out", () => {
    const { container } = render(<UserMenu />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders the menu trigger for a signed-in reader", () => {
    authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
    render(<UserMenu />);

    expect(screen.getByRole("button")).toHaveClass("size-7");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("names the trigger in a tooltip on keyboard focus", async () => {
    authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
    render(<UserMenu />);

    await userEvent.tab();

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Account menu",
    );
  });

  it("shows no tooltip when closing the menu hands focus back to the trigger", async () => {
    authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
    render(<UserMenu />);
    const user = userEvent.setup();

    await user.tab();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account menu" })).toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  const openMenu = () => {
    const trigger = screen.getByRole("button", { name: "Account menu" });
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
    fireEvent.click(trigger, { button: 0 });
  };

  it("links to personal settings for an Org Admin and hides Instance administration", () => {
    authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
    authState.orgRole = "admin";
    render(<UserMenu />);
    openMenu();

    expect(screen.getByRole("menuitem", { name: "Profile" })).toHaveAttribute(
      "href",
      "/settings",
    );
    expect(
      screen.queryByRole("menuitem", { name: "Contexts" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "My invitations" }),
    ).toHaveAttribute("href", "/settings/invitations");
    expect(
      screen.queryByRole("menuitem", { name: "Instance administration" }),
    ).not.toBeInTheDocument();
  });

  it("links to Instance administration outside My settings for an Operator", () => {
    authState.user = {
      id: "u1",
      name: "Ada",
      email: "ada@example.com",
      role: "admin",
    };
    render(<UserMenu />);
    openMenu();

    const settings = screen.getByRole("group", { name: "My settings" });
    expect(
      within(settings)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Profile", "Security", "My invitations"]);
    const administration = screen.getByRole("menuitem", {
      name: "Instance administration",
    });
    expect(administration).toHaveAttribute("href", "/admin/users");
    expect(settings).not.toContainElement(administration);
  });

  it("picks the theme, marking the current one", () => {
    authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
    render(<UserMenu />);
    openMenu();

    const group = screen.getByRole("group", { name: "Theme" });
    expect(
      within(group)
        .getAllByRole("menuitemradio")
        .map((item) => [
          item.textContent?.trim(),
          item.getAttribute("aria-checked"),
        ]),
    ).toEqual([
      ["Light", "false"],
      ["Dark", "false"],
      ["System", "true"],
    ]);

    fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    expect(theme.setTheme).toHaveBeenCalledWith("dark");
  });
});
