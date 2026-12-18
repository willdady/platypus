import {
  scopedUrl,
  writeAt,
  writeEntity,
  type Scope,
  type WriteOutcome,
} from "./api-write";

export type PinEntityName = "chat" | "agents";

export function pinEntity(
  backendUrl: string,
  scope: Scope,
  entity: PinEntityName,
  id: string,
  pinned: boolean,
): Promise<WriteOutcome<unknown>> {
  if (entity === "chat") {
    return writeEntity(backendUrl, "chat", scope, {
      id,
      data: { isPinned: pinned },
      method: "PATCH",
    });
  }
  return writeAt(scopedUrl(backendUrl, `agents/${id}/pin`, scope), {
    method: pinned ? "PUT" : "DELETE",
  });
}
