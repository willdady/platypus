import {
  scopedUrl,
  writeAt,
  writeEntity,
  type Scope,
  type WriteOutcome,
} from "./api-write";

export function pinChat(
  backendUrl: string,
  scope: Scope,
  id: string,
  pinned: boolean,
): Promise<WriteOutcome<unknown>> {
  return writeEntity(backendUrl, "chat", scope, {
    id,
    data: { isPinned: pinned },
  });
}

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
