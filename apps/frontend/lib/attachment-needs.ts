import type { AttachmentNeed, AttachmentResourceType } from "@platypus/schemas";
import { errorMessage, scopedUrl, type WorkspaceScope } from "./api-write";

export type MissingNeedsOutcome =
  | { readonly outcome: "success"; readonly needs: AttachmentNeed[] }
  | { readonly outcome: "error"; readonly message: string };

// why: the server owns which dependencies an Agent needs; this reads its worked-out list before a confirm
export async function loadMissingNeeds(
  backendUrl: string,
  scope: WorkspaceScope,
  resourceType: AttachmentResourceType,
  resourceId: string,
): Promise<MissingNeedsOutcome> {
  const query = new URLSearchParams({ resourceType, resourceId });
  const url = scopedUrl(
    backendUrl,
    `attachments/missing?${query.toString()}`,
    scope,
  );
  try {
    const response = await fetch(url, { credentials: "include" });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        outcome: "error",
        message:
          errorMessage(body) ??
          "Could not load the resources this needs in this Workspace.",
      };
    }
    const results = (body as { results?: AttachmentNeed[] } | null)?.results;
    if (!Array.isArray(results)) {
      return {
        outcome: "error",
        message:
          "The server's answer about what this needs could not be read. Try again.",
      };
    }
    return { outcome: "success", needs: results };
  } catch {
    return { outcome: "error", message: "Network request failed" };
  }
}
