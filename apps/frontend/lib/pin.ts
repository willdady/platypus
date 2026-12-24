import { scopedUrl, writeAt, type Scope, type WriteOutcome } from "./api-write";

export function pinAgent(
  backendUrl: string,
  scope: Scope,
  id: string,
  pinned: boolean,
): Promise<WriteOutcome<unknown>> {
  return writeAt(scopedUrl(backendUrl, `agents/${id}/pin`, scope), {
    method: pinned ? "PUT" : "DELETE",
  });
}
