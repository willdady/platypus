import type { Agent, ArchivedAgent } from "@platypus/schemas";
import { withSessionsTray, workspaceRoutes } from "@/lib/routes";

export type ArtifactCreator = {
  readonly name: string;
  readonly href?: string;
};

export function resolveArtifactCreator({
  createdByAgentId,
  createdByAgentName,
  activeAgents,
  archivedAgents,
  orgId,
  workspaceId,
}: {
  createdByAgentId?: string | null;
  createdByAgentName?: string | null;
  activeAgents: readonly Pick<Agent, "id" | "name">[];
  archivedAgents: readonly Pick<ArchivedAgent, "id" | "name">[];
  orgId: string;
  workspaceId: string;
}): ArtifactCreator | null {
  const active = createdByAgentId
    ? activeAgents.find((agent) => agent.id === createdByAgentId)
    : undefined;
  const archived = createdByAgentId
    ? archivedAgents.find((agent) => agent.id === createdByAgentId)
    : undefined;
  const name =
    createdByAgentName !== undefined
      ? createdByAgentName
      : (active?.name ?? null);
  if (!name) return null;
  const routes = workspaceRoutes(orgId, workspaceId);
  return {
    name,
    href: active
      ? routes.agents.detail(active.id)
      : archived
        ? withSessionsTray(routes.agents.sessions(archived.id), archived.id)
        : undefined,
  };
}
