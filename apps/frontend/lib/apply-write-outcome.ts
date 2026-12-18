import { toast } from "sonner";
import type { Serialized, WriteOutcome } from "./api-write";

export const FIX_FORM_ERRORS_MESSAGE = "Please fix the errors in the form";

export type KeyPredicate = (key: unknown) => boolean;
export type RevalidateMutator = (key: string | KeyPredicate) => unknown;

// why: lists subscribe with query strings while write keys are the bare collection/item URL, so match the mounted key by boundary
export function matchesRevalidateKey(
  bases: readonly string[],
  key: unknown,
): boolean {
  if (typeof key !== "string") return false;
  return bases.some(
    (base) =>
      key === base || key.startsWith(`${base}?`) || key.startsWith(`${base}/`),
  );
}

export function revalidatePredicate(bases: readonly string[]): KeyPredicate {
  return (key) => matchesRevalidateKey(bases, key);
}

export type ApplyWriteOutcomeOptions<TResult> = {
  readonly mutate: RevalidateMutator;
  readonly setValidationErrors: (errors: Record<string, string>) => void;
  readonly conflictField?: string | null;
  readonly onSuccess?: (data: Serialized<TResult>) => void | Promise<void>;
  readonly onInvalid?: (
    fieldErrors: Record<string, string>,
    message: string,
  ) => void;
  readonly onConflict?: (message: string) => void;
  readonly invalidMessage?: string;
  readonly onError?: (message: string, outcome: WriteOutcome<TResult>) => void;
};

export async function applyWriteOutcome<TResult>(
  result: WriteOutcome<TResult>,
  options: ApplyWriteOutcomeOptions<TResult>,
): Promise<void> {
  const {
    mutate,
    setValidationErrors,
    conflictField = "name",
    onSuccess,
    onInvalid,
    onConflict,
    invalidMessage,
    onError = (message) => toast.error(message),
  } = options;

  switch (result.outcome) {
    case "success":
      if (result.revalidateKeys.length > 0) {
        mutate(revalidatePredicate(result.revalidateKeys));
      }
      await onSuccess?.(result.data);
      return;
    case "invalid":
      if (onInvalid) {
        onInvalid(result.fieldErrors, result.message);
        return;
      }
      setValidationErrors(result.fieldErrors);
      if (Object.keys(result.fieldErrors).length === 0) {
        onError(result.message, result);
      } else if (invalidMessage) {
        toast.error(invalidMessage);
      }
      return;
    case "conflict":
      if (onConflict) {
        onConflict(result.message);
        return;
      }
      if (conflictField === null) {
        onError(result.message, result);
        return;
      }
      setValidationErrors({ [conflictField]: result.message });
      return;
    case "forbidden":
    case "notFound":
    case "error":
      onError(result.message, result);
      return;
  }
}

export type ApplyDeleteOutcomeOptions<TResult> = {
  readonly mutate: RevalidateMutator;
  readonly onSuccess?: (data: Serialized<TResult>) => void | Promise<void>;
  readonly onError?: (message: string, outcome: WriteOutcome<TResult>) => void;
};

export async function applyDeleteOutcome<TResult>(
  result: WriteOutcome<TResult>,
  options: ApplyDeleteOutcomeOptions<TResult>,
): Promise<void> {
  return applyWriteOutcome(result, {
    ...options,
    setValidationErrors: () => {},
    conflictField: null,
    onInvalid: (_fieldErrors, message) => {
      if (options.onError) options.onError(message, result);
      else toast.error(message);
    },
  });
}

export function toastGuidanceOrError(
  message: string,
  outcome: WriteOutcome<unknown>,
): void {
  if (outcome.outcome === "forbidden") {
    toast.info(message);
  } else {
    toast.error(message);
  }
}

export function toOutcome(
  error: { message?: string } | null,
  fallback: string,
): WriteOutcome<unknown> {
  return error
    ? { outcome: "error", message: error.message || fallback }
    : { outcome: "success", data: {}, revalidateKeys: [] };
}
