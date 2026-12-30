"use client";

import { useEffect, useRef, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { useSWRConfig } from "swr";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { stripBasePath } from "@/lib/routes";

const CONTENT_CLASSES =
  "flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden";

const SCROLL_KEY_PREFIX = "workspace-scroll:";
const POPSTATE_WINDOW_MS = 2000;
const RESTORE_WINDOW_MS = 2000;
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

// why: Back and Forward fire popstate before the page renders, a link click doesn't; a time, not a flag, so Strict Mode's second effect run still sees it
let lastPopState: { path: string | null; at: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    // why: usePathname() has no base path, window.location does
    lastPopState = {
      path: stripBasePath(window.location.pathname),
      at: Date.now(),
    };
  });
}

// why: storage can be unavailable (private mode); then nothing is saved or restored
function readStoredScroll(key: string): number {
  try {
    return Number(sessionStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function writeStoredScroll(key: string, top: number) {
  try {
    sessionStorage.setItem(key, String(top));
  } catch {
    // why: see readStoredScroll
  }
}

// why: the page scrolls this element, not the window, so the browser cannot restore it on Back
function useBackScrollRestore(
  ref: RefObject<HTMLDivElement | null>,
  pathname: string,
  enabled: boolean,
) {
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    const key = SCROLL_KEY_PREFIX + pathname;
    // why: read now; while the page is still short the browser clamps scrollTop and its scroll event overwrites the key before the frame below
    const saved = readStoredScroll(key);

    const save = () => {
      // why: Next pushes the next page's URL before this listener is removed, and a scroll then is not this page's
      if (stripBasePath(window.location.pathname) !== pathname) return;
      writeStoredScroll(key, element.scrollTop);
    };
    element.addEventListener("scroll", save, { passive: true });

    let frame = 0;
    const cancelRestore = () => cancelAnimationFrame(frame);
    // why: on window, since after Back focus is usually on body, not in the container
    for (const type of USER_SCROLL_EVENTS) {
      window.addEventListener(type, cancelRestore, { passive: true });
    }
    // why: React renders a Back navigation synchronously inside Next's popstate listener, before ours records it, so look a frame later
    frame = requestAnimationFrame(() => {
      const isBack =
        lastPopState?.path === pathname &&
        Date.now() - lastPopState.at < POPSTATE_WINDOW_MS;
      const target = isBack ? saved : 0;
      if (target <= 0) return;
      // why: lists load after the page, so re-apply each frame for 2 s unless the user scrolls; a slower page lands short
      const until = performance.now() + RESTORE_WINDOW_MS;
      const apply = () => {
        element.scrollTop = target;
        if (performance.now() < until) frame = requestAnimationFrame(apply);
      };
      apply();
    });

    return () => {
      cancelRestore();
      element.removeEventListener("scroll", save);
      for (const type of USER_SCROLL_EVENTS) {
        window.removeEventListener(type, cancelRestore);
      }
    };
  }, [ref, pathname, enabled]);
}

export function WorkspaceScrollContainer({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { mutate } = useSWRConfig();
  const scrollRef = useRef<HTMLDivElement>(null);

  // why: pull-to-refresh's overscroll hides the input when the keyboard opens
  const isAgentSessionRoute = /\/sessions(\/|$)/.test(pathname);

  useBackScrollRestore(scrollRef, pathname, !isAgentSessionRoute);

  if (isAgentSessionRoute) {
    return (
      <div data-testid="workspace-scroll-container" className={CONTENT_CLASSES}>
        {children}
      </div>
    );
  }

  async function handleRefresh() {
    await mutate(() => true);
  }

  return (
    <PullToRefresh
      ref={scrollRef}
      onRefresh={handleRefresh}
      data-testid="workspace-scroll-container"
      className={CONTENT_CLASSES}
    >
      {children}
    </PullToRefresh>
  );
}
