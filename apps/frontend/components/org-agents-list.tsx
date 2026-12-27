"use client";

import { useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { ArchiveAgentDialog } from "@/components/archive-agent-dialog";
import { ArchivedAgentsSection } from "@/components/archived-agents-section";
import { EmptyCard } from "@/components/empty-card";
import { EntityCardList } from "@/components/entity-card-list";
import {
  CardGridSkeleton,
  IconButtonSkeleton,
  SkeletonLine,
} from "@/components/list-skeletons";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { Bot, Share2 } from "lucide-react";
import { type Agent, type ArchivedAgent } from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import { useAuth } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";
import {
  AttachmentCount,
  ManageAttachmentsDialog,
  SharedWithBadge,
  UnattachedWarningLine,
} from "@/components/manage-sharing";
import { type Scope, type Serialized } from "@/lib/api-write";
import { orgRoutes } from "@/lib/routes";
import { sortByName } from "@/lib/utils";

export function OrgAgentsList({ orgId }: { orgId: string }) {
  const { actor } = useAuth();
  const canManage = canManageOrgSharedResource(actor);
  const [agentToManage, setAgentToManage] = useState<Serialized<Agent> | null>(
    null,
  );
  const [agentToArchive, setAgentToArchive] =
    useState<Serialized<Agent> | null>(null);

  const scope: Scope = { orgId };

  const {
    data,
    results: rows,
    error,
    isLoading,
    mutate,
  } = useScopedList<Agent>("agents", scope);

  const agents = sortByName(rows);
  const { results: archivedAgents } = useScopedList<ArchivedAgent>(
    ARCHIVED_AGENTS_ENTITY,
    scope,
  );
  const hasArchived = archivedAgents.length > 0;

  return (
    <>
      <EntityCardList
        singleColumn
        items={agents}
        isLoading={isLoading}
        error={error}
        data={data}
        subject="shared agents"
        onRetry={() => void mutate()}
        skeleton={
          <CardGridSkeleton
            singleColumn
            media
            extra={
              canManage && (
                <>
                  <SkeletonLine lineClassName="mt-1 h-4" className="h-3 w-32" />
                  <div className="mt-1 h-4" />
                </>
              )
            }
            actions={canManage ? <IconButtonSkeleton /> : null}
          />
        }
        empty={
          <EmptyCard
            icon={<Bot />}
            title={
              hasArchived ? "No active shared agents" : "No shared agents yet"
            }
            description={
              hasArchived
                ? "Archived shared agents appear in the Archived section below. Promote a workspace agent to share it across workspaces."
                : "Promote a workspace agent to the organization to share it across workspaces."
            }
          />
        }
        media={(agent) => (
          <AgentAvatar
            agent={agent}
            className="size-12 self-start"
            decorative
          />
        )}
        meta={(agent) =>
          canManage && (
            <div className="mt-1">
              <SharedWithBadge
                orgId={orgId}
                resourceType="agent"
                resourceId={agent.id}
              />
            </div>
          )
        }
        href={(agent) => orgRoutes(orgId).settings.agentDetail(agent.id)}
        menu={
          canManage
            ? (agent) => (
                <RowActionsMenu
                  name={agent.name}
                  edit={{
                    href: orgRoutes(orgId).settings.agentDetail(agent.id),
                  }}
                  actions={[
                    {
                      label: "Manage attachments",
                      icon: <Share2 />,
                      onSelect: () => setAgentToManage(agent),
                    },
                  ]}
                  archive={{
                    onSelect: () => setAgentToArchive(agent),
                  }}
                />
              )
            : undefined
        }
        wrap={(agent, card) => (
          <AttachmentCount
            orgId={canManage ? orgId : null}
            resourceType="agent"
            resourceId={agent.id}
          >
            {(count) =>
              card({
                className: count === 0 ? "border-warning" : undefined,
                meta: canManage && <UnattachedWarningLine count={count} />,
              })
            }
          </AttachmentCount>
        )}
      />

      <ArchivedAgentsSection
        scope={scope}
        canRestore={canManage}
        onRestored={() => mutate()}
      />

      <ManageAttachmentsDialog
        orgId={orgId}
        resourceType="agent"
        resource={agentToManage}
        onClose={() => setAgentToManage(null)}
      />

      <ArchiveAgentDialog
        agent={agentToArchive}
        orgId={orgId}
        onClose={() => setAgentToArchive(null)}
        onArchived={async () => {
          await mutate();
        }}
      />
    </>
  );
}
