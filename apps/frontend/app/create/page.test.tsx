import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/protected-route", () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/components/resource-page", () => ({
  ResourcePage: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/components/organization-form", () => ({
  OrganizationForm: () => null,
}));

import OrganizationCreatePage from "./page";

describe("OrganizationCreatePage", () => {
  it("owns its scroll container under the fixed-viewport layout", () => {
    render(<OrganizationCreatePage />);

    expect(screen.getByRole("main")).toHaveClass(
      "h-dvh",
      "overflow-y-auto",
      "pb-4",
    );
  });
});
