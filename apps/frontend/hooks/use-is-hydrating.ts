import { useSyncExternalStore } from "react";

function noSubscribe() {
  return () => {};
}

// why: true on the server and while its HTML comes alive, never for a view the browser rendered itself
export function useIsHydrating(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => false,
    () => true,
  );
}
