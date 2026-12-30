import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import OrgHomeLayout from "./layout";

vi.mock("@/components/settings-shell", () => ({
  SettingsShell: ({ headerLeft }: { headerLeft?: React.ReactNode }) => (
    <header>{headerLeft}</header>
  ),
}));

vi.mock("@/components/org-list-sidebar", () => ({
  OrgListSidebar: () => null,
}));

it("keeps Home in the current organization, not the first one", async () => {
  render(
    await OrgHomeLayout({
      children: null,
      params: Promise.resolve({ orgId: "org2" }),
    }),
  );

  expect(
    screen.getByRole("link", { name: "Organization home" }),
  ).toHaveAttribute("href", "/org2");
});
