import {
  ATTACHMENT_RESOURCE_TITLES,
  type AttachmentResourceType,
} from "@platypus/schemas";

export const ATTACHMENT_RESOURCE_LABELS: Record<
  AttachmentResourceType,
  string
> = {
  mcp: "MCP server",
  provider: "provider",
  skill: "skill",
  agent: "agent",
};

// why: every Provider is shared, so the word says nothing there
export function sharedLabel(label: string): string {
  return /^providers?$/i.test(label) ? label : `shared ${label}`;
}

export function formatAttachmentNeeds(
  needs: readonly { resourceType: AttachmentResourceType; name: string }[],
): string {
  return needs
    .map(
      (need) =>
        `${ATTACHMENT_RESOURCE_TITLES[need.resourceType]} “${need.name}”`,
    )
    .join(", ");
}
