// why: the AI SDK surfaces a refused turn as an APICallError whose message is the route's raw JSON body
export function displayErrorMessage(error: Error | undefined): string {
  const raw = error?.message.trim() ?? "";
  if (!raw) return "An unknown error occurred.";

  const responseBody = (error as { responseBody?: unknown } | undefined)
    ?.responseBody;
  const source = typeof responseBody === "string" ? responseBody : raw;
  try {
    const body: unknown = JSON.parse(source);
    if (body && typeof body === "object" && "error" in body) {
      const value = (body as { error?: unknown }).error;
      if (typeof value === "string" && value.trim()) return value;
    }
  } catch {
    // why: an ordinary error message is not JSON
  }
  return raw;
}
