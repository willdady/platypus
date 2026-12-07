import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Actor } from "@/lib/authorization";
import UsersPage from "./page";
import LegacyUsersPage from "../../settings/users/page";

const { auth, replace, permanentRedirect } = vi.hoisted(() => {
  const auth: { user: { id: string } | null; actor: Actor } = {
    user: { id: "u1" },
    actor: "operator",
  };
  return { auth, replace: vi.fn(), permanentRedirect: vi.fn() };
});

vi.mock("@/components/auth-provider", () => ({ useAuth: () => auth }));
vi.mock("@/components/header", () => ({ Header: () => null }));
vi.mock("@/components/users-list", () => ({
  UsersList: () => <p>Users list</p>,
}));
vi.mock("next/navigation", () => ({
  permanentRedirect,
  useParams: () => ({}),
  usePathname: () => "/admin/users",
  useRouter: () => ({ replace }),
}));

beforeEach(() => {
  auth.user = { id: "u1" };
  auth.actor = "operator";
});

describe("Instance administration", () => {
  it("shows the deployment-wide Users list to an Operator", () => {
    render(<UsersPage />);

    expect(
      screen.getByRole("heading", { name: "Instance administration" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Users list")).toBeInTheDocument();
  });

  it("denies an Org Admin who opens the page directly", () => {
    auth.actor = "org-admin";
    render(<UsersPage />);

    expect(screen.getByText("Super Admin Access Required")).toBeInTheDocument();
    expect(screen.queryByText("Users list")).not.toBeInTheDocument();
  });

  it("returns a signed-out visitor to the page after sign-in", () => {
    auth.user = null;
    render(<UsersPage />);

    expect(replace).toHaveBeenCalledWith("/sign-in?next=%2Fadmin%2Fusers");
    expect(screen.queryByText("Users list")).not.toBeInTheDocument();
  });

  it("redirects the previous Users URL to the new page", () => {
    LegacyUsersPage();

    expect(permanentRedirect).toHaveBeenCalledWith("/admin/users");
  });
});
