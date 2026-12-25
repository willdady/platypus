"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { AgentAvatar } from "@/components/agent-avatar";
import { ArchiveAgentDialog } from "@/components/archive-agent-dialog";
import { EmptyCard } from "@/components/empty-card";
import { EntityCardList } from "@/components/entity-card-list";
import {
  CardGridSkeleton,
  IconButtonSkeleton,
  SkeletonLine,
} from "@/components/list-skeletons";
import { RowActionsMenu } from "@/components/row-actions-menu";
import {
  Bot,
  ChevronRight,
  RotateCcw,
  Share2,
} from "lucide-react";
import { type Agent, type ArchivedAgent } from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";
import {
  AttachmentCount,
  ManageAttachmentsDialog,
  SharedWithBadge,
  UnattachedWarningLine,
} from "@/components/manage-sharing";
import { type Scope, type Serialized } from "@/lib/api-write";
import { matchesUrlKey, scopedUrl } from "@/lib/api-write";
import { ARCHIVED_AGENTS_ENTITY, restoreAgent } from "@/lib/agent-archive";
import { orgRoutes } from "@/lib/routes";
import { sortByName } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export function OrgAgentsList({ orgId }: { orgId: string }) {
  const { actor } = useAuth();
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const canManage = canManageOrgSharedResource(actor);
  const [agentToManage, setAgentToManage] = useState<Serialized<Agent> | null>(
    null,
  );
  const [agentToArchive, setAgentToArchive] =
    useState<Serialized<Agent> | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const scope: Scope = { orgId };

  const {
    data,
    results: rows,
    error,
    isLoading,
    mutate,
  } = useScopedList<Agent>("agents", scope);

  const {
    results: archivedAgents,
    mutate: mutateArchived,
  } = useScopedList<ArchivedAgent>(ARCHIVED_AGENTS_ENTITY, scope);

  const agents = sortByName(rows);

  const restoreArchived = async (agent: Serialized<ArchivedAgent>) => {
    if (!backendUrl) return;
    setRestoringId(agent.id);
    const outcome = await restoreAgent(backendUrl, scope, agent.id);
    if (outcome.outcome === "success") {
      try {
        await mutateCache((key) =>
          matchesUrlKey(key, scopedUrl(backendUrl, "agents", scope)),
        );
      } catch {
        // why: the list mutations below are the source of truth on success
      }
      await Promise.all([mutate(), mutateArchived()]);
    } else {
      toast.error(outcome.message);
    }
    setRestoringId(null);
  };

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
            title="No shared agents yet"
            description="Promote a workspace agent to the organization to share it across workspaces."
          />
        }
        media={(agent) => (
          <AgentAvatar agent={agent} className="size-12 self-start" />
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

      {archivedAgents.length > 0 && (
        <section className="mt-8" aria-label="Archived agents">
          <Button
            variant="ghost"
            size="sm"
            className="mb-2 h-7 p-0! text-muted-foreground hover:bg-transparent"
            aria-expanded={archivedOpen}
            onClick={() => setArchivedOpen((open) => !open)}
          >
            <ChevronRight
              className={
                archivedOpen
                  ? "size-4 rotate-90 transition-transform"
                  : "size-4 transition-transform"
              }
            />
            Archived
          </Button>
          {archivedOpen && (
            <ul className="border rounded-lg divide-y" aria-label="Archived">
              {archivedAgents.map((agent) => (
                <li
                  key={agent.id}
                  className="flex items-center gap-3 px-3 py-2"
                >
                  <AgentAvatar agent={agent} className="size-8 shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {agent.name}
                  </span>
                  {canManage && (
                    <RowActionsMenu
                      name={agent.name}
                      size="icon-xs"
                      actions={[
                        {
                          label: "Restore",
                          icon: <RotateCcw />,
                          disabled: restoringId === agent.id,
                          onSelect: () => void restoreArchived(agent),
                        },
                      ]}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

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
