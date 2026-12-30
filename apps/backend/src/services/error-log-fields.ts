export type ErrorLogFields = {
  errorName: string;
  errorCode?: string;
  httpStatus?: number;
};

export const errorLogFields = (error: unknown): ErrorLogFields => {
  const fields: ErrorLogFields = {
    errorName: error instanceof Error ? error.name : typeof error,
  };
  if (typeof error !== "object" || error === null) return fields;
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === "number") fields.httpStatus = status;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const code = (cause as { code?: unknown }).code;
    if (typeof code === "string") fields.errorCode = code;
  }
  return fields;
};
