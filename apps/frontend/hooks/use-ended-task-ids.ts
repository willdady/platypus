"use client";

import { useEffect, useRef, useState } from "react";

export type EndedTaskIds = {
  ids: readonly string[];
  sequence: number;
};

export function useEndedTaskIds(
  taskIds: readonly string[],
  resetKey: string,
): EndedTaskIds {
  const idsKey = taskIds.join("\n");
  const previous = useRef<{ key: string; ids: Set<string> } | null>(null);
  const [ended, setEnded] = useState<EndedTaskIds>({ ids: [], sequence: 0 });

  useEffect(() => {
    const current = new Set(idsKey ? idsKey.split("\n") : []);
    const before = previous.current;
    previous.current = { key: resetKey, ids: current };
    if (!before || before.key !== resetKey) return;
    const endedIds = [...before.ids].filter((id) => !current.has(id));
    if (endedIds.length === 0) return;
    // why: the ids are known only after comparing with the previous render
    setEnded((prior) => ({
      ids: endedIds,
      sequence: prior.sequence + 1,
    }));
  }, [idsKey, resetKey]);

  return ended;
}
