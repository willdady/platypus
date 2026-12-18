import { describe, it, expect, vi } from "vitest";
import { toast } from "sonner";
import {
  applyWriteOutcome,
  applyDeleteOutcome,
  toastGuidanceOrError,
  toOutcome,
} from "./apply-write-outcome";
import type { WriteOutcome } from "./api-write";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

describe("applyWriteOutcome", () => {
  it("revalidates every key by predicate and calls onSuccess with the data on success", async () => {
    const mutate = vi.fn();
    const onSuccess = vi.fn();
    const result: WriteOutcome<{ id: string }> = {
      outcome: "success",
      data: { id: "a1" },
      revalidateKeys: ["/a", "/b"],
    };

    await applyWriteOutcome(result, {
      mutate,
      setValidationErrors: vi.fn(),
      onSuccess,
    });

    expect(mutate).toHaveBeenCalledTimes(1);
    const predicate = mutate.mock.calls[0][0] as (key: unknown) => boolean;
    expect(predicate("/a")).toBe(true);
    expect(predicate("/b")).toBe(true);
    expect(predicate("/a?limit=100")).toBe(true);
    expect(predicate("/a/child")).toBe(true);
    expect(predicate("/ac")).toBe(false);
    expect(predicate(42)).toBe(false);
    expect(onSuccess).toHaveBeenCalledWith({ id: "a1" });
  });

  it("matches a query-string list key for a PATCH-only collection like triggers", async () => {
    const mutate = vi.fn();
    const collection =
      "http://localhost:4000/organizations/o/workspaces/w/triggers";
    const item = `${collection}/t1`;
    const mountedIncludeFired = `${collection}?includeFired=true`;
    const result: WriteOutcome<{ id: string }> = {
      outcome: "success",
      data: { id: "t1" },
      revalidateKeys: [collection, item],
    };

    await applyWriteOutcome(result, {
      mutate,
      setValidationErrors: vi.fn(),
    });

    const predicate = mutate.mock.calls[0][0] as (key: unknown) => boolean;
    expect(predicate(mountedIncludeFired)).toBe(true);
    expect(predicate(item)).toBe(true);
  });

  it("awaits an async onSuccess before returning", async () => {
    const order: string[] = [];
    const onSuccess = vi.fn(async () => {
      order.push("start");
      await Promise.resolve();
      order.push("end");
    });

    await applyWriteOutcome(
      { outcome: "success", data: null, revalidateKeys: [] },
      { mutate: vi.fn(), setValidationErrors: vi.fn(), onSuccess },
    );
    order.push("after");

    expect(order).toEqual(["start", "end", "after"]);
  });

  it("sets field errors on invalid and does not toast when field errors exist", async () => {
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      {
        outcome: "invalid",
        message: "Validation failed",
        fieldErrors: { name: "Required" },
      },
      { mutate: vi.fn(), setValidationErrors },
    );

    expect(setValidationErrors).toHaveBeenCalledWith({ name: "Required" });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("toasts the shared copy when invalidMessage is given and a field was rejected", async () => {
    await applyWriteOutcome(
      {
        outcome: "invalid",
        message: "Validation failed",
        fieldErrors: { name: "Required" },
      },
      {
        mutate: vi.fn(),
        setValidationErrors: vi.fn(),
        invalidMessage: "Please fix the errors in the form",
      },
    );

    expect(toast.error).toHaveBeenCalledWith(
      "Please fix the errors in the form",
    );
  });

  it("falls back to onError when invalid carries no field errors", async () => {
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      { outcome: "invalid", message: "Bad request", fieldErrors: {} },
      { mutate: vi.fn(), setValidationErrors },
    );

    expect(setValidationErrors).toHaveBeenCalledWith({});
    expect(toast.error).toHaveBeenCalledWith("Bad request");
  });

  it("lets onInvalid fully override the default invalid handling", async () => {
    const onInvalid = vi.fn();
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      {
        outcome: "invalid",
        message: "Bad request",
        fieldErrors: { name: "Required" },
      },
      { mutate: vi.fn(), setValidationErrors, onInvalid },
    );

    expect(onInvalid).toHaveBeenCalledWith({ name: "Required" }, "Bad request");
    expect(setValidationErrors).not.toHaveBeenCalled();
  });

  it("keys a conflict's message to the default 'name' field", async () => {
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      { outcome: "conflict", message: "Already exists" },
      { mutate: vi.fn(), setValidationErrors },
    );

    expect(setValidationErrors).toHaveBeenCalledWith({
      name: "Already exists",
    });
  });

  it("keys a conflict's message to a custom field", async () => {
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      { outcome: "conflict", message: "Already exists" },
      { mutate: vi.fn(), setValidationErrors, conflictField: "email" },
    );

    expect(setValidationErrors).toHaveBeenCalledWith({
      email: "Already exists",
    });
  });

  it("routes a conflict through onError when there's no field to key it to", async () => {
    const onError = vi.fn();

    await applyWriteOutcome(
      { outcome: "conflict", message: "Agent is in use" },
      {
        mutate: vi.fn(),
        setValidationErrors: vi.fn(),
        conflictField: null,
        onError,
      },
    );

    expect(onError).toHaveBeenCalledWith("Agent is in use", {
      outcome: "conflict",
      message: "Agent is in use",
    });
  });

  it("lets onConflict fully override the default conflict handling", async () => {
    const onConflict = vi.fn();
    const setValidationErrors = vi.fn();

    await applyWriteOutcome(
      { outcome: "conflict", message: "Already exists" },
      { mutate: vi.fn(), setValidationErrors, onConflict },
    );

    expect(onConflict).toHaveBeenCalledWith("Already exists");
    expect(setValidationErrors).not.toHaveBeenCalled();
  });

  it.each(["forbidden", "notFound", "error"] as const)(
    "toasts the message by default for a %s outcome",
    async (outcome) => {
      await applyWriteOutcome(
        { outcome, message: "Nope" },
        { mutate: vi.fn(), setValidationErrors: vi.fn() },
      );

      expect(toast.error).toHaveBeenCalledWith("Nope");
    },
  );

  it("passes the full outcome to onError so a caller can special-case forbidden", async () => {
    const onError = vi.fn();

    await applyWriteOutcome(
      { outcome: "forbidden", message: "Locked" },
      { mutate: vi.fn(), setValidationErrors: vi.fn(), onError },
    );

    expect(onError).toHaveBeenCalledWith("Locked", {
      outcome: "forbidden",
      message: "Locked",
    });
  });
});

describe("applyDeleteOutcome", () => {
  it("revalidates and calls onSuccess on success", async () => {
    const mutate = vi.fn();
    const onSuccess = vi.fn();

    await applyDeleteOutcome(
      { outcome: "success", data: null, revalidateKeys: ["/a"] },
      { mutate, onSuccess },
    );

    expect(mutate).toHaveBeenCalledTimes(1);
    const predicate = mutate.mock.calls[0][0] as (key: unknown) => boolean;
    expect(predicate("/a")).toBe(true);
    expect(predicate("/a?includeFired=true")).toBe(true);
    expect(onSuccess).toHaveBeenCalledWith(null);
  });

  it("routes a conflict (e.g. still referenced) through onError, with no field to key it to", async () => {
    const onError = vi.fn();

    await applyDeleteOutcome(
      { outcome: "conflict", message: "Agent is in use" },
      { mutate: vi.fn(), onError },
    );

    expect(onError).toHaveBeenCalledWith("Agent is in use", {
      outcome: "conflict",
      message: "Agent is in use",
    });
  });

  it.each(["forbidden", "notFound", "error"] as const)(
    "routes a %s outcome through onError",
    async (outcome) => {
      const onError = vi.fn();

      await applyDeleteOutcome(
        { outcome, message: "Nope" },
        { mutate: vi.fn(), onError },
      );

      expect(onError).toHaveBeenCalledWith("Nope", {
        outcome,
        message: "Nope",
      });
    },
  );

  it("routes a 400 whose message is mapped to a field through onError", async () => {
    const onError = vi.fn();
    const rejected: WriteOutcome<null> = {
      outcome: "invalid",
      message: "A new token can't be issued yet",
      fieldErrors: { tokenExpiryDays: "Pick a lifetime" },
    };

    await applyDeleteOutcome(rejected, { mutate: vi.fn(), onError });

    expect(onError).toHaveBeenCalledWith(
      "A new token can't be issued yet",
      rejected,
    );
  });

  it("toasts a 400 whose message is mapped to a field when no onError is given", async () => {
    await applyDeleteOutcome(
      {
        outcome: "invalid",
        message: "A new token can't be issued yet",
        fieldErrors: { tokenExpiryDays: "Pick a lifetime" },
      },
      { mutate: vi.fn() },
    );

    expect(toast.error).toHaveBeenCalledWith("A new token can't be issued yet");
  });
});

describe("toastGuidanceOrError", () => {
  it("shows an info toast for a forbidden outcome", () => {
    toastGuidanceOrError("Managed at the organization level", {
      outcome: "forbidden",
      message: "Managed at the organization level",
    });

    expect(toast.info).toHaveBeenCalledWith(
      "Managed at the organization level",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(["notFound", "error"] as const)(
    "shows an error toast for a %s outcome",
    (outcome) => {
      toastGuidanceOrError("Nope", { outcome, message: "Nope" });

      expect(toast.error).toHaveBeenCalledWith("Nope");
      expect(toast.info).not.toHaveBeenCalled();
    },
  );
});

describe("toOutcome", () => {
  it("returns success with empty data and no keys when there is no error", () => {
    expect(toOutcome(null, "Failed")).toEqual({
      outcome: "success",
      data: {},
      revalidateKeys: [],
    });
  });

  it("returns the error's message when present", () => {
    expect(toOutcome({ message: "Nope" }, "Failed")).toEqual({
      outcome: "error",
      message: "Nope",
    });
  });

  it("falls back when the error has no message", () => {
    expect(toOutcome({}, "Failed")).toEqual({
      outcome: "error",
      message: "Failed",
    });
  });
});
