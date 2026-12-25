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

function touchPoint(clientY: number) {
  return { clientX: 0, clientY };
}

// why: use the real pull-to-refresh, settle period included
async function pullDown(container: HTMLElement) {
  fireEvent.touchStart(container, { touches: [touchPoint(0)] });
  fireEvent.touchMove(container, { touches: [touchPoint(10)] });
  await new Promise((resolve) => setTimeout(resolve, 120));
  fireEvent.touchMove(container, { touches: [touchPoint(10)] });
  fireEvent.touchMove(container, { touches: [touchPoint(200)] });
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

  it("does not attach pull-to-refresh on Session routes", () => {
    pathname = "/workspaces/test/sessions/123";
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <WorkspaceScrollContainer>AgentSession</WorkspaceScrollContainer>
      </SWRConfig>,
    );
    expect(screen.getByTestId("workspace-scroll-container")).not.toHaveClass(
      "relative",
    );
    expect(screen.getByText("AgentSession")).toBeInTheDocument();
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

  function scrollContainerTo(element: HTMLElement, top: number) {
    element.scrollTop = top;
    fireEvent.scroll(element);
  }

  const container = () => screen.getByTestId("workspace-scroll-container");

  function saveScroll(top: number, url = pathname) {
    window.history.replaceState(null, "", url);
    const first = renderHome();
    scrollContainerTo(container(), top);
    first.unmount();
  }

  // why: in the browser the page renders inside Next's popstate listener, before ours runs
  function renderAfterBack(url: string) {
    window.history.replaceState(null, "", url);
    renderHome();
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  afterEach(() => {
    pathname = "/workspaces/test";
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.unstubAllEnvs();
  });

  const nextFrame = () =>
    act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

  it("restores the position when the page is reached with Back", async () => {
    saveScroll(640);
    renderAfterBack(pathname);

    await waitFor(() => expect(container().scrollTop).toBe(640));
  });

  it("restores the position under a base path", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/base");
    saveScroll(640, `/base${pathname}`);
    renderAfterBack(`/base${pathname}`);

    await waitFor(() => expect(container().scrollTop).toBe(640));
  });

  it("stops restoring on a key press outside the container", async () => {
    saveScroll(640);
    renderAfterBack(pathname);
    await waitFor(() => expect(container().scrollTop).toBe(640));

    fireEvent.keyDown(document.body, { key: "PageDown" });
    container().scrollTop = 100;
    await nextFrame();
    await nextFrame();

    expect(container().scrollTop).toBe(100);
  });

  it("restores the saved position when the page first lands short", async () => {
    saveScroll(640);
    renderAfterBack(pathname);
    // why: the browser clamps scrollTop while the page is still short and fires scroll before our frame
    scrollContainerTo(container(), 120);

    await waitFor(() => expect(container().scrollTop).toBe(640));
  });

  it("keeps the old page's position when the URL has already moved on", () => {
    window.history.replaceState(null, "", pathname);
    const view = renderHome();
    scrollContainerTo(container(), 640);
    // why: Next pushes the new URL before React swaps the page, so a late scroll still reaches the old listener
    window.history.pushState(null, "", "/workspaces/test/triggers");
    scrollContainerTo(container(), 0);
    view.unmount();

    expect(sessionStorage.getItem(`workspace-scroll:${pathname}`)).toBe("640");
  });

  it("opens at the top when the page is reached with a link", async () => {
    pathname = "/workspaces/other";
    saveScroll(640);

    renderHome();
    await nextFrame();
    await nextFrame();

    expect(container().scrollTop).toBe(0);
  });
});
