import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import useSWR, { SWRConfig } from "swr";
import { WorkspaceScrollContainer } from "./workspace-scroll-container";

let pathname = "/workspaces/test";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

function CachedPage({ fetcher }: { fetcher: () => Promise<string> }) {
  const { data } = useSWR("/page", fetcher, {
    revalidateOnMount: false,
    revalidateOnFocus: false,
  });
  return <div>{data ?? "Loading page"}</div>;
}

function touchAt(clientY: number) {
  return { clientX: 0, clientY };
}

// why: use the real pull-to-refresh, settle period included
async function pullDown(container: HTMLElement) {
  fireEvent.touchStart(container, { touches: [touchAt(0)] });
  fireEvent.touchMove(container, { touches: [touchAt(10)] });
  await new Promise((resolve) => setTimeout(resolve, 120));
  fireEvent.touchMove(container, { touches: [touchAt(10)] });
  fireEvent.touchMove(container, { touches: [touchAt(200)] });
  fireEvent.touchEnd(container);
}

describe("WorkspaceScrollContainer refresh", () => {
  afterEach(() => {
    pathname = "/workspaces/test";
  });

  it("keeps cached content visible until the refresh finishes", async () => {
    let finishFetch!: (value: string) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishFetch = resolve;
        }),
    );
    const cache = new Map<string, { data: string }>();
    cache.set("/page", { data: "Current content" });

    render(
      <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
        <WorkspaceScrollContainer>
          <CachedPage fetcher={fetcher} />
        </WorkspaceScrollContainer>
      </SWRConfig>,
    );
    expect(screen.getByText("Current content")).toBeInTheDocument();

    await act(async () => {
      await pullDown(screen.getByTestId("workspace-scroll-container"));
    });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(cache.get("/page")?.data).toBe("Current content");
    expect(screen.getByText("Current content")).toBeInTheDocument();
    expect(screen.queryByText("Loading page")).not.toBeInTheDocument();

    await act(async () => finishFetch("Updated content"));
    expect(await screen.findByText("Updated content")).toBeInTheDocument();
  });

  it("does not attach pull-to-refresh on chat routes", () => {
    pathname = "/workspaces/test/chat/123";
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <WorkspaceScrollContainer>Chat</WorkspaceScrollContainer>
      </SWRConfig>,
    );
    expect(screen.getByTestId("workspace-scroll-container")).not.toHaveClass(
      "relative",
    );
    expect(screen.getByText("Chat")).toBeInTheDocument();
  });
});

describe("WorkspaceScrollContainer scroll position", () => {
  const scrollTops = new WeakMap<Element, number>();

  // why: jsdom does not lay out, so its scrollTop stays 0; keep what was set
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(
      function (this: HTMLElement) {
        return scrollTops.get(this) ?? 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(
      function (this: HTMLElement, value: number) {
        scrollTops.set(this, value);
      },
    );
  });

  function renderHome() {
    return render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <WorkspaceScrollContainer>Home</WorkspaceScrollContainer>
      </SWRConfig>,
    );
  }

  function scrollTo(element: HTMLElement, top: number) {
    element.scrollTop = top;
    fireEvent.scroll(element);
  }

  afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  const nextFrame = () =>
    act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

  it("restores the position when the page is reached with Back", async () => {
    pathname = "/workspaces/test";
    const first = renderHome();
    scrollTo(screen.getByTestId("workspace-scroll-container"), 640);
    first.unmount();

    // why: in the browser the page renders inside Next's popstate listener, before ours runs
    window.history.replaceState(null, "", pathname);
    renderHome();
    window.dispatchEvent(new PopStateEvent("popstate"));

    await waitFor(() =>
      expect(screen.getByTestId("workspace-scroll-container").scrollTop).toBe(
        640,
      ),
    );
  });

  it("opens at the top when the page is reached with a link", async () => {
    pathname = "/workspaces/other";
    const first = renderHome();
    scrollTo(screen.getByTestId("workspace-scroll-container"), 640);
    first.unmount();

    renderHome();
    await nextFrame();
    await nextFrame();

    expect(screen.getByTestId("workspace-scroll-container").scrollTop).toBe(0);
  });
});
