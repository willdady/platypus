import { scopedUrl, writeAt, type Scope, type WriteOutcome } from "./api-write";

export function hideAgent(
  backendUrl: string,
  scope: Scope,
  id: string,
  hidden: boolean,
): Promise<WriteOutcome<unknown>> {
  return writeAt(scopedUrl(backendUrl, `agents/${id}/hidden`, scope), {
    method: hidden ? "PUT" : "DELETE",
  });
}
