import { errorFiles } from "./api-write";

// why: the AI SDK surfaces a refused turn as an APICallError carrying the route's raw JSON body
export function fileRefusalOf(error: unknown): string[] | undefined {
  const responseBody = (error as { responseBody?: unknown } | null)
    ?.responseBody;
  if (typeof responseBody !== "string") return undefined;
  let body: unknown;
  try {
    body = JSON.parse(responseBody);
  } catch {
    return undefined;
  }
  const files = errorFiles(body);
  return files?.length ? files : undefined;
}
