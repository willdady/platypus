"use client";

import { useRef, useState } from "react";
import type { ProviderTest, ProviderTestResponse } from "@platypus/schemas";
import { writeAt } from "@/lib/api-write";

export type ModelTestVerdict =
  | { kind: "probe"; result: ProviderTestResponse }
  | { kind: "not-run"; message: string };

// why: one hook keys both model-card verdicts and the single embedding verdict
export type ModelTestKey = number | "embedding";

export type ProviderTestPayload = Omit<ProviderTest, "modelId" | "kind"> & {
  kind?: ProviderTest["kind"];
};

export type ModelTestResults = {
  results: Partial<Record<ModelTestKey, ModelTestVerdict>>;
  pendingKey: ModelTestKey | null;
  run: (
    key: ModelTestKey,
    modelId: string,
    payload: ProviderTestPayload,
  ) => Promise<void>;
  clearAll: () => void;
  clearResult: (key: ModelTestKey) => void;
};

export function useModelTestResults(testUrl: string): ModelTestResults {
  const [results, setResults] = useState<
    Partial<Record<ModelTestKey, ModelTestVerdict>>
  >({});
  const [pendingKey, setPendingKey] = useState<ModelTestKey | null>(null);
  // why: a probe outlives the click, so a config change must discard its verdict
  const epoch = useRef(0);

  const removeResult = (key: ModelTestKey) => {
    setResults((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const clearAll = () => {
    epoch.current += 1;
    setResults({});
  };

  const clearResult = (key: ModelTestKey) => {
    // why: only this card's probe describes the values that just changed
    if (pendingKey === key) epoch.current += 1;
    removeResult(key);
  };

  const run = async (
    key: ModelTestKey,
    modelId: string,
    payload: ProviderTestPayload,
  ) => {
    const startedAt = epoch.current;
    setPendingKey(key);
    removeResult(key);

    const outcome = await writeAt<ProviderTestResponse>(testUrl, {
      method: "POST",
      data: { ...payload, modelId },
    });
    setPendingKey(null);
    if (epoch.current !== startedAt) return;

    setResults((prev) => ({
      ...prev,
      [key]:
        outcome.outcome === "success"
          ? { kind: "probe", result: outcome.data }
          : { kind: "not-run", message: outcome.message },
    }));
  };

  return { results, pendingKey, run, clearAll, clearResult };
}
