type ReadError = {
  readonly message?: string;
  readonly info?: { readonly error?: unknown };
};

export function readErrorReason(error: unknown): string | undefined {
  const { message, info } = (error ?? {}) as ReadError;
  return typeof info?.error === "string" ? info.error : message;
}
