import { useState } from "react";

// why: a repeated read hands over an equal value as a new object, and everything that reads it would render again
export function useUnchanged<T>(next: T): T {
  const [kept, setKept] = useState(next);
  if (kept === next || JSON.stringify(kept) === JSON.stringify(next)) {
    return kept;
  }
  setKept(next);
  return next;
}
