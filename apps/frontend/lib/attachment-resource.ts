import {
  ATTACHMENT_RESOURCE_TITLES,
  type AttachmentResourceType,
} from "@platypus/schemas";

export { ATTACHMENT_RESOURCE_TITLES };

export const ATTACHMENT_RESOURCE_LABELS: Record<
  AttachmentResourceType,
  string
> = {
  mcp: "MCP server",
  provider: "provider",
  skill: "skill",
  agent: "agent",
};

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
