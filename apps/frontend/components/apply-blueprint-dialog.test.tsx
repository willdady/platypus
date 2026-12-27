import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
} from "@/test/list-test-harness";
import { selectOption, stubPendingSave } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ApplyBlueprintDialog } from "./apply-blueprint-dialog";

beforeEach(resetListHarness);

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
