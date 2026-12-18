import { describe, expect, it } from "vitest";
import { isAbortError, toError } from "./error-message.ts";

describe("toError", () => {
  it("returns an Error unchanged", () => {
    const error = new Error("boom");
    expect(toError(error)).toBe(error);
  });

  it("wraps a non-Error value with its string form", () => {
    expect(toError("boom")).toEqual(new Error("boom"));
    expect(toError(7)).toEqual(new Error("7"));
  });
});

describe("isAbortError", () => {
  it("recognises an Error or other object named AbortError", () => {
    const error = new Error("stopped");
    error.name = "AbortError";
    expect(isAbortError(error)).toBe(true);
    expect(isAbortError({ name: "AbortError" })).toBe(true);
  });

  it("rejects other values", () => {
    expect(isAbortError(new Error("stopped"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
  });
});
