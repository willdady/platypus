"use client";

import { useEffect, useRef } from "react";
import { documentTitle } from "@/lib/page-title";

export function useDocumentTitle(
  name: string | null | undefined,
  scopeName: string | null | undefined,
): void {
  const titles = useRef<Titles>({ route: null, own: null });

  useEffect(() => {
    if (!name?.trim()) {
      restoreRouteTitle(titles.current);
      return;
    }
    titles.current.route ??= document.title;
    titles.current.own = documentTitle(name, scopeName);
    document.title = titles.current.own;
    // why: Next can put the route's title in after this one, as it does on a full page load
    const observer = new MutationObserver(() => {
      if (document.title === titles.current.own || !titles.current.own) return;
      titles.current.route = document.title;
      document.title = titles.current.own;
    });
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, [name, scopeName]);

  useEffect(() => {
    const current = titles.current;
    return () => restoreRouteTitle(current);
  }, []);
}

type Titles = { route: string | null; own: string | null };

function restoreRouteTitle(titles: Titles) {
  if (titles.route !== null && document.title === titles.own) {
    document.title = titles.route;
  }
  titles.own = null;
}
