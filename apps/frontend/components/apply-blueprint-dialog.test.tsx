import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  mutate,
} from "@/test/list-test-harness";
import { selectOption, stubPendingSave } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ApplyBlueprintDialog } from "./apply-blueprint-dialog";

function renderDialog() {
  return renderList(
    <ApplyBlueprintDialog
      orgId="org1"
      blueprintId="b1"
      blueprintName="Starter"
      open
      onOpenChange={() => {}}
    />,
  );
}

beforeEach(resetListHarness);

describe("ApplyBlueprintDialog workspace read", () => {
  it("shows a loading placeholder and disables Apply while workspaces load", async () => {
    mockScopedSWR({ "/workspaces": { isLoading: true } });
    await renderDialog();

    expect(
      screen.getByRole("status", { name: "Loading workspaces" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("shows the read failure with a retry instead of an empty select", async () => {
    mockScopedSWR({ "/workspaces": { error: new Error("500") } });
    await renderDialog();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load workspaces/,
    );
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("explains that no workspaces exist when the list loaded empty", async () => {
    mockScopedSWR({ "/workspaces": [] });
    await renderDialog();

    expect(
      screen.getByText("No workspaces in this organization yet."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Create workspace" }),
    ).toHaveAttribute("href", "/org1/create");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });
});

describe("ApplyBlueprintDialog", () => {
  it("shows Applying... while the apply is pending", async () => {
    mockScopedSWR(
      { "/workspaces": [{ id: "ws1", name: "Alpha" }] },
      { strict: true },
    );
    const { resolve } = stubPendingSave({
      attached: 1,
      skipped: 0,
      total: 1,
    });
    await renderList(
      <ApplyBlueprintDialog
        orgId="org1"
        blueprintId="b1"
        blueprintName="Ops"
        open
        onOpenChange={vi.fn()}
      />,
    );

    await selectOption(
      screen.getByRole("combobox", { name: "Workspace" }),
      "Alpha",
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(
      await screen.findByRole("button", { name: "Applying..." }),
    ).toBeDisabled();

    resolve();
    expect(
      await screen.findByText(/Attached 1 of 1 resource/),
    ).toBeInTheDocument();
  });
});
