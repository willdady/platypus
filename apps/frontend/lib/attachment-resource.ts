import type { AttachmentResourceType } from "@platypus/schemas";

export const ATTACHMENT_RESOURCE_LABELS: Record<
  AttachmentResourceType,
  string
> = {
  mcp: "MCP server",
  provider: "provider",
  skill: "skill",
  agent: "agent",
};

export const ATTACHMENT_RESOURCE_TITLES: Record<
  AttachmentResourceType,
  string
> = {
  mcp: "MCP server",
  provider: "Provider",
  skill: "Skill",
  agent: "Agent",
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
