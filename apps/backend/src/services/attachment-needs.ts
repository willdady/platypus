import { inArray } from "drizzle-orm";
import type { AttachmentNeed, AttachmentResourceType } from "@platypus/schemas";
import type { Executor } from "../index.ts";
import {
  agent as agentTable,
  attachment as attachmentTable,
  mcp as mcpTable,
  provider as providerTable,
  skill as skillTable,
} from "../db/schema.ts";
import { hasToolSet } from "../tools/index.ts";
import { orgScopedWhereIn } from "./scoped-resource.ts";

export type AttachmentRoot = {
  resourceType: AttachmentResourceType;
  resourceId: string;
};

const keyOf = (type: AttachmentResourceType, id: string): string =>
  `${type}:${id}`;

const pushUnique = (
  ids: string[],
  seen: Set<string>,
  id: string | null | undefined,
): void => {
  if (!id || seen.has(id)) return;
  seen.add(id);
  ids.push(id);
};

const resolveNames = async (
  exec: Executor,
  orgId: string,
  resourceType: AttachmentResourceType,
  ids: string[],
): Promise<AttachmentNeed[]> => {
  if (ids.length === 0) return [];
  const rows =
    resourceType === "provider"
      ? await exec
          .select({ id: providerTable.id, name: providerTable.name })
          .from(providerTable)
          .where(orgScopedWhereIn("provider", ids, orgId))
      : resourceType === "skill"
        ? await exec
            .select({ id: skillTable.id, name: skillTable.name })
            .from(skillTable)
            .where(orgScopedWhereIn("skill", ids, orgId))
        : resourceType === "mcp"
          ? await exec
              .select({ id: mcpTable.id, name: mcpTable.name })
              .from(mcpTable)
              .where(orgScopedWhereIn("mcp", ids, orgId))
          : await exec
              .select({ id: agentTable.id, name: agentTable.name })
              .from(agentTable)
              .where(orgScopedWhereIn("agent", ids, orgId));
  const names = new Map(rows.map((row) => [row.id, row.name]));
  return ids.flatMap((id) => {
    const name = names.get(id);
    return name === undefined
      ? []
      : [{ resourceType, resourceId: id, name } satisfies AttachmentNeed];
  });
};

// why: a root is never its own need, so a Sub-Agent cycle terminates with each need listed once
export const attachmentNeeds = async (
  exec: Executor,
  orgId: string,
  roots: readonly AttachmentRoot[],
): Promise<AttachmentNeed[]> => {
  const rootAgentIds = roots
    .filter((root) => root.resourceType === "agent")
    .map((root) => root.resourceId);
  const visitedAgents = new Set(rootAgentIds);
  let frontier = [...visitedAgents];

  const providerIds: string[] = [];
  const skillIds: string[] = [];
  const mcpIds: string[] = [];
  const subAgentIds: string[] = [];
  const seenProviders = new Set<string>();
  const seenSkills = new Set<string>();
  const seenMcps = new Set<string>();
  const seenSubAgents = new Set<string>();

  while (frontier.length > 0) {
    const rows = await exec
      .select({
        id: agentTable.id,
        providerId: agentTable.providerId,
        fallbackProviderId: agentTable.fallbackProviderId,
        skillIds: agentTable.skillIds,
        toolSetIds: agentTable.toolSetIds,
        subAgentIds: agentTable.subAgentIds,
      })
      .from(agentTable)
      .where(orgScopedWhereIn("agent", frontier, orgId));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const next: string[] = [];

    for (const id of frontier) {
      const agent = byId.get(id);
      if (!agent) continue;
      pushUnique(providerIds, seenProviders, agent.providerId);
      pushUnique(providerIds, seenProviders, agent.fallbackProviderId);
      const skillIdsOfAgent = agent.skillIds as string[] | undefined;
      for (const skillId of skillIdsOfAgent ?? []) {
        pushUnique(skillIds, seenSkills, skillId);
      }
      const toolSetIdsOfAgent = agent.toolSetIds as string[] | undefined;
      for (const toolSetId of toolSetIdsOfAgent ?? []) {
        if (!hasToolSet(toolSetId)) {
          pushUnique(mcpIds, seenMcps, toolSetId);
        }
      }
      const subAgentIdsOfAgent = agent.subAgentIds as string[] | undefined;
      for (const subAgentId of subAgentIdsOfAgent ?? []) {
        if (!subAgentId || visitedAgents.has(subAgentId)) continue;
        visitedAgents.add(subAgentId);
        pushUnique(subAgentIds, seenSubAgents, subAgentId);
        next.push(subAgentId);
      }
    }
    frontier = next;
  }

  return [
    ...(await resolveNames(exec, orgId, "provider", providerIds)),
    ...(await resolveNames(exec, orgId, "skill", skillIds)),
    ...(await resolveNames(exec, orgId, "mcp", mcpIds)),
    ...(await resolveNames(exec, orgId, "agent", subAgentIds)),
  ];
};

export const missingNeedsByWorkspace = async (
  exec: Executor,
  orgId: string,
  workspaceIds: string[],
  root: AttachmentRoot,
): Promise<Map<string, AttachmentNeed[]>> => {
  const uniqueWorkspaceIds = [...new Set(workspaceIds)];
  const missingByWorkspace = new Map<string, AttachmentNeed[]>();
  for (const workspaceId of uniqueWorkspaceIds) {
    missingByWorkspace.set(workspaceId, []);
  }
  if (uniqueWorkspaceIds.length === 0) return missingByWorkspace;

  const needs = await attachmentNeeds(exec, orgId, [root]);
  if (needs.length === 0) return missingByWorkspace;

  const attached = await exec
    .select({
      workspaceId: attachmentTable.workspaceId,
      resourceType: attachmentTable.resourceType,
      resourceId: attachmentTable.resourceId,
    })
    .from(attachmentTable)
    .where(inArray(attachmentTable.workspaceId, uniqueWorkspaceIds));
  const attachedByWorkspace = new Map<string, Set<string>>();
  for (const row of attached) {
    const set = attachedByWorkspace.get(row.workspaceId) ?? new Set<string>();
    set.add(keyOf(row.resourceType, row.resourceId));
    attachedByWorkspace.set(row.workspaceId, set);
  }

  for (const workspaceId of uniqueWorkspaceIds) {
    const attachedKeys = attachedByWorkspace.get(workspaceId) ?? new Set();
    missingByWorkspace.set(
      workspaceId,
      needs.filter(
        (need) => !attachedKeys.has(keyOf(need.resourceType, need.resourceId)),
      ),
    );
  }
  return missingByWorkspace;
};

export const missingNeedsFor = async (
  exec: Executor,
  scope: { orgId: string; workspaceId: string },
  root: AttachmentRoot,
): Promise<AttachmentNeed[]> => {
  const byWorkspace = await missingNeedsByWorkspace(
    exec,
    scope.orgId,
    [scope.workspaceId],
    root,
  );
  return byWorkspace.get(scope.workspaceId) ?? [];
};

export const describeNeeds = (needs: readonly AttachmentNeed[]): string => {
  const titles: Record<AttachmentResourceType, string> = {
    mcp: "MCP server",
    provider: "Provider",
    skill: "Skill",
    agent: "Agent",
  };
  return needs
    .map((need) => `${titles[need.resourceType]} "${need.name}"`)
    .join(", ");
};
