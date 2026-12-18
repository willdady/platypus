export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(errorMessage(error));

export const isAbortError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { name?: unknown }).name === "AbortError";
