import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  MESSAGES_SHOWN_FIRST,
  useFirstShownMessage,
} from "./use-first-shown-message";

describe("useFirstShownMessage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
  });
  afterEach(() => vi.useRealTimers());

  const settle = async () => {
    for (let step = 0; step < 30; step++) {
      await act(() => vi.advanceTimersByTimeAsync(50));
    }
  };
  const show = (id: string, count: number) =>
    renderHook((props) => useFirstShownMessage(props.id, props.count), {
      initialProps: { id, count },
    });

  it("shows a short transcript whole", () => {
    expect(show("s1", MESSAGES_SHOWN_FIRST).result.current).toBe(0);
  });

  it("shows the end of a long transcript first, then all of it", async () => {
    const { result } = show("s1", 200);
    expect(result.current).toBe(200 - MESSAGES_SHOWN_FIRST);
    await settle();
    expect(result.current).toBe(0);
  });

  it("starts from the end when the transcript arrives after the first render", () => {
    const { result, rerender } = show("s1", 0);
    rerender({ id: "s1", count: 200 });
    expect(result.current).toBe(200 - MESSAGES_SHOWN_FIRST);
  });

  it("never leaves the end out when the transcript gets shorter", () => {
    const { result, rerender } = show("s1", 200);
    rerender({ id: "s1", count: 20 });
    expect(result.current).toBe(20 - MESSAGES_SHOWN_FIRST);
  });

  it("keeps every message shown as new ones arrive", async () => {
    const { result, rerender } = show("s1", 200);
    await settle();
    rerender({ id: "s1", count: 230 });
    expect(result.current).toBe(0);
  });

  it("starts again for another Session", async () => {
    const { result, rerender } = show("s1", 200);
    await settle();
    rerender({ id: "s2", count: 100 });
    expect(result.current).toBe(100 - MESSAGES_SHOWN_FIRST);
  });
});
