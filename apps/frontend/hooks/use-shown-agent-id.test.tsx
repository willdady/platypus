import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { useShownAgentId } from "./use-shown-agent-id";

const state = vi.hoisted(() => ({
  session: undefined as { agentId: string } | undefined,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/org1/workspace/ws1/sessions/s1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: () => ({ data: state.session }),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

function ShownAgent() {
  const agentId = useShownAgentId({ orgId: "org1", workspaceId: "ws1" });
  return (
    <button type="button" aria-current={agentId === "a1" ? "page" : undefined}>
      Agent
    </button>
  );
}

it("matches the server's HTML when the Session loads first, then names its Agent", () => {
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(<ShownAgent />);
  state.session = { agentId: "a1" };
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  act(() => {
    root = hydrateRoot(container, <ShownAgent />);
  });

  expect(consoleError).not.toHaveBeenCalled();
  expect(screen.getByRole("button")).toHaveAttribute("aria-current", "page");
});
