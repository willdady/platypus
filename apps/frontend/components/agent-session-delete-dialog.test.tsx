import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { AgentSessionDeleteDialog } from "./agent-session-delete-dialog";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
}));

const SCOPE = { orgId: "org1", workspaceId: "ws1" };

function renderDialog(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  render(
    <AgentSessionDeleteDialog
      open
      onOpenChange={vi.fn()}
      scope={SCOPE}
      agentSessionId="c1"
      name="Scout"
      onConfirm={vi.fn()}
    />,
  );
}

function respondWith(totalCount: number) {
  return vi.fn(() =>
    Promise.resolve(Response.json({ results: [], totalCount })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentSessionDeleteDialog", () => {
  it.each([
    [0, /Its files are deleted too\. Artifacts it created are kept\./],
    [
      1,
      /Its files and the 1 task it delegated are deleted too\. Artifacts are kept\./,
    ],
    [
      4,
      /Its files and the 4 tasks it delegated are deleted too\. Artifacts are kept\./,
    ],
  ])("count %i shows the matching consequence", async (count, text) => {
    const fetchMock = respondWith(count);
    renderDialog(fetchMock);

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/sessions?parentAgentSessionId=c1&limit=1",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("keeps Delete disabled while the count loads", async () => {
    let resolve: (response: Response) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    renderDialog(fetchMock);

    expect(
      screen.getByText(
        /Its files are deleted too\. Artifacts it created are kept\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();

    resolve(Response.json({ results: [], totalCount: 0 }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled(),
    );
  });

  it("enables Delete with the generic consequence when the count fails", async () => {
    renderDialog(vi.fn(() => Promise.reject(new Error("network down"))));

    expect(
      await screen.findByText(
        /Its files and any tasks it delegated are deleted too\. Artifacts are kept\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });
});
