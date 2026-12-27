"use client";

import { useIsHydrating } from "@/hooks/use-is-hydrating";

// why: heights settle in steps as the page arrives; React removes the script when it takes over, which ends this
const OPEN_AT_END = `(() => {
  const script = document.currentScript;
  const view = document.querySelector("[data-conversation]")?.firstElementChild;
  if (!view) return;
  const stop = () => sizes.disconnect();
  const sizes = new ResizeObserver(() => {
    if (script.isConnected) view.scrollTop = view.scrollHeight;
    else stop();
  });
  sizes.observe(view);
  sizes.observe(view.firstElementChild);
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
    addEventListener(type, stop, { once: true, passive: true });
})()`;

// why: server HTML would show the start of the transcript until React loads and scrolls
export function ConversationOpenAtEnd() {
  return useIsHydrating() ? (
    <script dangerouslySetInnerHTML={{ __html: OPEN_AT_END }} />
  ) : null;
}
