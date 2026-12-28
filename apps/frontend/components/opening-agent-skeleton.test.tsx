import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { OpenAgentContext } from "@/hooks/use-workspace-open-agent";

const h = vi.hoisted(() => ({
  shownAgentId: "a1",
  agents: [
    { id: "a1", lastActiveAt: "2026-12-01T00:00:00Z" },
    { id: "a2", lastActiveAt: "2026-12-01T00:00:00Z" },
  ],
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ ownsWorkspace: true }),
}));
vi.mock("@/hooks/use-shown-agent-id", () => ({
  useShownAgentId: () => h.shownAgentId,
}));
vi.mock("@/hooks/use-scoped-list", () => ({
  useScopedList: () => ({ results: h.agents }),
}));

import {
  OpeningAgentSkeleton,
  SKELETON_DELAY_MS,
} from "./opening-agent-skeleton";

function view(openingAgentId: string | null) {
  return (
    <OpenAgentContext value={{ openAgent: vi.fn(), openingAgentId }}>
      <OpeningAgentSkeleton orgId="org1" workspaceId="ws1">
        <input aria-label="draft" />
      </OpeningAgentSkeleton>
    </OpenAgentContext>
  );
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers();
  h.shownAgentId = "a1";
});

describe("OpeningAgentSkeleton", () => {
  it("covers the open Session once another Agent has been opening for a moment", () => {
    const { rerender } = render(view(null));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const page = screen.getByLabelText("draft");

    rerender(view("a2"));
    wait(SKELETON_DELAY_MS - 1);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    wait(1);
    expect(
      screen.getByRole("status", { name: "Loading session" }),
    ).toBeInTheDocument();

    rerender(view(null));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("draft")).toBe(page);
  });

  it("starts the delay again for each switch, but not when the User changes their mind mid-switch", () => {
    const { rerender } = render(view("a2"));
    wait(SKELETON_DELAY_MS);
    rerender(view("a3"));
    expect(screen.getByRole("status")).toBeInTheDocument();

    rerender(view(null));
    rerender(view("a2"));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("draws no skeleton when the Agent opening is the one on screen", () => {
    render(view("a1"));
    wait(SKELETON_DELAY_MS);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  // why: isolation traps a full-screen Artifact's z-index below the sidebar and rail
  it("isolates the page only while the skeleton covers it", () => {
    const { rerender } = render(view(null));
    // eslint-disable-next-line testing-library/no-node-access
    const page = screen.getByLabelText("draft").parentElement;
    expect(page).not.toHaveClass("isolate");

    rerender(view("a2"));
    wait(SKELETON_DELAY_MS);
    expect(page).toHaveClass("isolate");

    rerender(view(null));
    expect(page).not.toHaveClass("isolate");
  });
});
