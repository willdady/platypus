"use client";

import { useIsHydrating } from "@/hooks/use-is-hydrating";

// why: until React takes over and removes the script, heights settle in steps and a Send would reload the page
const OPEN_AT_END = `(() => {
  const script = document.currentScript;
  const holdSubmit = (event) => {
    if (script.isConnected) event.preventDefault();
    else removeEventListener("submit", holdSubmit, true);
  };
  addEventListener("submit", holdSubmit, true);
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
