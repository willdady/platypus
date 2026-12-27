import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useUnchanged } from "./use-unchanged";

describe("useUnchanged", () => {
  it("keeps the first object while the value stays equal, and takes a changed one at once", () => {
    const first = { id: "u1", name: "Ada" };
    const initialProps: { v: typeof first | null } = { v: first };
    const { result, rerender } = renderHook(({ v }) => useUnchanged(v), {
      initialProps,
    });

    rerender({ v: { ...first } });
    expect(result.current).toBe(first);

    const renamed = { id: "u1", name: "Grace" };
    rerender({ v: renamed });
    expect(result.current).toBe(renamed);

    rerender({ v: null });
    expect(result.current).toBeNull();
  });
});
