import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const { push, cacheMutate } = vi.hoisted(() => ({
  push: vi.fn(),
  cacheMutate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: cacheMutate }),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { AgentSessionDeleteMenu } from "./agent-session-delete-menu";

function openMenu() {
  const trigger = screen.getByRole("button", {
    name: "Actions for 4 Mar 2026 · First line",
  });
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
  fireEvent.click(trigger, { button: 0 });
  return screen.getByRole("menu");
}

function renderMenu() {
  return render(
    <AgentSessionDeleteMenu
      orgId="org1"
      workspaceId="ws1"
      agentSessionId="c1"
      label="4 Mar 2026 · First line"
      agentId="a1"
    />,
  );
}

beforeEach(() => {
  push.mockClear();
  cacheMutate.mockClear();
  cacheMutate.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentSessionDeleteMenu", () => {
  it("deletes the open Session after the consequence text and returns to its Agent's Sessions", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    renderMenu();

    fireEvent.click(
      within(openMenu()).getByRole("menuitem", { name: "Delete" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        /Its files are deleted too\. Artifacts it created are kept\./,
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/c1",
    );
    expect(init.method).toBe("DELETE");
    expect(push).toHaveBeenCalledWith(
      "/org1/workspace/ws1/sessions?agentId=a1",
    );
    const matches = cacheMutate.mock.calls[0]?.[0] as (key: unknown) => boolean;
    expect(
      matches(
        "http://test/organizations/org1/workspaces/ws1/sessions?agentId=a1&kind=interactive&limit=20",
      ),
    ).toBe(true);
    expect(
      matches("http://test/organizations/org1/workspaces/ws1/sessions/c1"),
    ).toBe(false);
    expect(
      matches(
        "http://test/organizations/org1/workspaces/ws1/agents?archived=true",
      ),
    ).toBe(true);
  });

  it("keeps a refused running-Session delete in the dialog with the API's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "A reply is still being written in this Session",
          }),
          { status: 409 },
        ),
      ),
    );
    renderMenu();

    fireEvent.click(
      within(openMenu()).getByRole("menuitem", { name: "Delete" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A reply is still being written in this Session",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
