import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { SWRConfig } from "swr";
import { AgentSessionDeleteDialog } from "./agent-session-delete-dialog";

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ user: { id: "u1" }, isPending: false }),
  useBackendUrl: () => "http://test",
}));

const SCOPE = { orgId: "org1", workspaceId: "ws1" };

function renderDialog(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  const cache = new Map();
  render(
    <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
      <AgentSessionDeleteDialog
        open
        onOpenChange={vi.fn()}
        scope={SCOPE}
        agentSessionId="c1"
        name="Scout"
        onConfirm={vi.fn()}
      />
    </SWRConfig>,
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

  it("ignores a cached count from an earlier opening until the fresh one arrives", async () => {
    let resolveSecond: (response: Response) => void = () => {};
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ results: [], totalCount: 1 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((done) => {
            resolveSecond = done;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const cache = new Map();
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
          <AgentSessionDeleteDialog
            open={open}
            onOpenChange={setOpen}
            scope={SCOPE}
            agentSessionId="c1"
            name="Scout"
            onConfirm={vi.fn()}
          />
          <button type="button" onClick={() => setOpen(true)}>
            Open again
          </button>
        </SWRConfig>
      );
    }
    render(<Harness />);
    expect(
      await screen.findByText(
        /Its files and the 1 task it delegated are deleted too\./,
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Open again" }));

    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    resolveSecond(Response.json({ results: [], totalCount: 4 }));
    expect(
      await screen.findByText(
        /Its files and the 4 tasks it delegated are deleted too\./,
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
