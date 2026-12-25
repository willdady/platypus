"use client";

import { AgentCardsSkeleton, AgentsList } from "@/components/agents-list";
import { SkillCardsSkeleton, SkillsList } from "@/components/skills-list";
import {
  TriggerCardsSkeleton,
  TriggerList,
  hasFired,
} from "@/components/trigger-list";
import { CollapsibleSection } from "@/components/collapsible-section";
import { useSectionOpen } from "@/hooks/use-section-open";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Bot,
  MessageSquare,
  FileText,
  FolderOpen,
  Sparkles,
  Zap,
  KanbanSquare,
  AlertCircle,
  type LucideIcon,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ButtonRowSkeleton,
  LoadingRegion,
  SkeletonLine,
} from "@/components/list-skeletons";
import { NoProvidersEmptyState } from "@/components/no-providers-empty-state";
import { ListError } from "@/components/list-state";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { WorkspaceNotFound } from "@/components/workspace-not-found";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { agentSessionListEntity, triggerListEntity } from "@/lib/api-write";
import { useParams } from "next/navigation";
import { orgRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { useOrganization } from "@/hooks/use-organization";
import { useWorkspace } from "@/hooks/use-workspace";
import type { Trigger } from "@platypus/schemas";

const SECTION_KEYS = {
  skills: "section:skills:open",
  triggers: "section:triggers:open",
} as const;

function SectionHeaderSkeleton({
  titleWidth,
  descriptionWidth,
}: {
  titleWidth: string;
  descriptionWidth: string;
}) {
  return (
    <div className="flex flex-col">
      <SkeletonLine lineClassName="h-7" className={cn("h-6", titleWidth)} />
      <SkeletonLine className={cn("h-4 max-w-full", descriptionWidth)} />
    </div>
  );
}

function CollapsibleSectionSkeleton({
  storageKey,
  titleWidth,
  descriptionWidth,
  children,
}: {
  storageKey: string;
  titleWidth: string;
  descriptionWidth: string;
  children: React.ReactNode;
}) {
  const open = useSectionOpen(storageKey);
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <SectionHeaderSkeleton
          titleWidth={titleWidth}
          descriptionWidth={descriptionWidth}
        />
        <Skeleton className="mt-1 size-5 shrink-0" />
      </div>
      {open && <div className="flex flex-col gap-4 pt-4">{children}</div>}
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <LoadingRegion
      label="Loading workspace"
      className="flex flex-col gap-8 px-4 md:px-8 py-8 pb-32 max-w-6xl mx-auto"
    >
      <div className="flex flex-col">
        <SkeletonLine lineClassName="h-5 mb-1" className="w-24" />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Skeleton className="size-8 rounded" />
            <Skeleton className="h-9 w-48" />
          </div>
          <div className="flex size-9 shrink-0 items-center justify-center">
            <Skeleton className="size-5" />
          </div>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-1 lg:hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[46px] w-24 shrink-0 rounded-xl" />
        ))}
      </div>
      <div className="hidden lg:grid gap-4 grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[106px] w-full rounded-xl" />
        ))}
      </div>

      <div className="flex flex-col gap-4">
        <SectionHeaderSkeleton titleWidth="w-28" descriptionWidth="w-80" />
        <div>
          <AgentCardsSkeleton cards={2} />
          <ButtonRowSkeleton className="mt-4" widths={["w-32"]} />
        </div>
      </div>

      <Separator decorative={false} />

      <CollapsibleSectionSkeleton
        storageKey={SECTION_KEYS.skills}
        titleWidth="w-24"
        descriptionWidth="w-96"
      >
        <SkillCardsSkeleton cards={2} agentLine />
        <ButtonRowSkeleton widths={["w-32"]} />
      </CollapsibleSectionSkeleton>

      <Separator decorative={false} />

      <CollapsibleSectionSkeleton
        storageKey={SECTION_KEYS.triggers}
        titleWidth="w-28"
        descriptionWidth="w-80"
      >
        <TriggerCardsSkeleton cards={2} />
        <ButtonRowSkeleton className="flex-wrap" widths={["w-36", "w-32"]} />
      </CollapsibleSectionSkeleton>
    </LoadingRegion>
  );
}

type Stat = {
  label: string;
  description: string;
  icon: LucideIcon;
  read: { error?: unknown; isLoading: boolean };
  count: number | undefined;
};

function listCount<T>(
  list: { data?: unknown; results: T[] },
  counted?: (row: T) => boolean,
) {
  return list.data
    ? (counted ? list.results.filter(counted) : list.results).length
    : undefined;
}

function StatValue({ stat, className }: { stat: Stat; className: string }) {
  if (stat.count !== undefined) {
    return <span className={cn("block", className)}>{stat.count}</span>;
  }
  if (stat.read.isLoading) {
    return (
      <Skeleton className="h-7 w-8" aria-label={`Loading ${stat.label}`} />
    );
  }
  return (
    <span
      className={cn("flex items-center", className)}
      title={`Couldn't load ${stat.label.toLowerCase()}`}
    >
      <AlertCircle
        className="size-5 text-destructive"
        aria-label={`Couldn't load ${stat.label.toLowerCase()}`}
      />
    </span>
  );
}

function Workspace() {
  const params = useParams();
  const orgId = params.orgId as string;
  const workspaceId = params.workspaceId as string;
  const { user } = useAuth();
  const backendUrl = useBackendUrl();

  const {
    data: workspaceData,
    error: workspaceError,
    isLoading: isLoadingWorkspace,
    mutate: mutateWorkspace,
  } = useWorkspace(orgId, workspaceId);

  const scope = { orgId, workspaceId };

  const {
    data: providersData,
    results: providers,
    error: providersError,
    isLoading: isLoadingProviders,
    mutate: mutateProviders,
  } = useScopedList<unknown>("providers", scope);

  const { data: orgData, isLoading: isLoadingOrg } = useOrganization(orgId);

  // why: each count reads the same key as its list, so the two share one request
  const agentSessions = useScopedSWR<{ results: []; totalCount: number }>(
    agentSessionListEntity({ limit: 1 }),
    scope,
  );
  const agents = useScopedList<unknown>("agents", scope);
  const skills = useScopedList<unknown>("skills", scope);
  const boards = useScopedList<unknown>("boards", scope);
  const artifacts = useScopedSWR<{ results: []; totalCount: number }>(
    "artifacts?limit=1",
    scope,
  );
  const triggers = useScopedList<Trigger>(
    triggerListEntity({ includeFired: true }),
    scope,
  );

  if (
    !backendUrl ||
    !user ||
    isLoadingWorkspace ||
    isLoadingProviders ||
    isLoadingOrg
  ) {
    return <WorkspaceSkeleton />;
  }

  if (workspaceError && !workspaceData) {
    return (
      <div className="px-4 md:px-8 py-8 max-w-6xl mx-auto">
        <FetchErrorNotice
          error={workspaceError}
          subject="workspace"
          backHref={orgRoutes(orgId).root}
          backLabel="Back to Organization"
          onRetry={() => mutateWorkspace()}
        />
      </div>
    );
  }

  if (!workspaceData) {
    return <WorkspaceNotFound />;
  }

  const workspace = workspaceData;
  const providerCount = providers.length;

  const stats: Stat[] = [
    {
      label: "Sessions",
      description: "Conversations started",
      icon: MessageSquare,
      read: agentSessions,
      count: agentSessions.data?.totalCount,
    },
    {
      label: "Agents",
      description: "Active AI assistants",
      icon: Bot,
      read: agents,
      count: listCount(agents),
    },
    {
      label: "Skills",
      description: "Agent instructions",
      icon: Sparkles,
      read: skills,
      count: listCount(skills),
    },
    {
      label: "Triggers",
      description: "Automated agent runs",
      icon: Zap,
      read: triggers,
      count: listCount(triggers, (trigger) => !hasFired(trigger)),
    },
    {
      label: "Boards",
      description: "Kanban boards",
      icon: KanbanSquare,
      read: boards,
      count: listCount(boards),
    },
    {
      label: "Artifacts",
      description: "Versioned content",
      icon: FileText,
      read: artifacts,
      count: artifacts.data?.totalCount,
    },
  ];

  return (
    <div className="flex flex-col gap-8 px-4 md:px-8 py-8 pb-32 max-w-6xl mx-auto">
      <div className="flex flex-col">
        <span className="text-sm font-medium text-muted-foreground mb-1">
          {orgData?.name}
        </span>
        <div className="flex items-center gap-3">
          <FolderOpen className="size-8" />
          <h1 className="text-3xl font-bold tracking-tight">
            {workspace.name}
          </h1>
        </div>
      </div>

      {providersError && !providersData ? (
        <ListError
          error={providersError}
          subject="providers"
          onRetry={() => mutateProviders()}
        />
      ) : providerCount === 0 ? (
        <NoProvidersEmptyState orgId={orgId} workspaceId={workspaceId} />
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-1 lg:hidden">
            {stats.map((stat) => (
              <Card
                key={stat.label}
                className="flex flex-row items-center gap-2 px-3 py-2 min-w-fit"
              >
                <stat.icon className="size-4 text-muted-foreground shrink-0" />
                <StatValue stat={stat} className="text-lg font-bold" />
                <span className="text-xs text-muted-foreground whitespace-nowrap">
                  {stat.label}
                </span>
              </Card>
            ))}
          </div>
          <div className="hidden lg:grid gap-4 grid-cols-6">
            {stats.map((stat) => (
              <Card
                key={stat.label}
                role="group"
                aria-label={stat.label}
                className="gap-2 py-4"
              >
                <CardHeader className="flex flex-row items-center justify-between pb-0 px-4">
                  <CardTitle className="text-sm font-medium">
                    {stat.label}
                  </CardTitle>
                  <stat.icon className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent className="px-4">
                  <StatValue stat={stat} className="text-2xl font-bold" />
                  <p className="text-xs text-muted-foreground">
                    {stat.description}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <h2 className="text-xl font-semibold tracking-tight flex items-center gap-2">
                  <Bot className="size-5" /> Agents
                </h2>
                <p className="text-sm text-muted-foreground">
                  Active AI assistants configured for this workspace.
                </p>
              </div>
            </div>
            <AgentsList orgId={orgId} workspaceId={workspaceId} />
          </div>

          <Separator />

          <CollapsibleSection
            title={
              <>
                <Sparkles className="size-5" /> Skills
              </>
            }
            description="Reusable instruction sets that help agents perform specific tasks."
            storageKey={SECTION_KEYS.skills}
          >
            <SkillsList orgId={orgId} workspaceId={workspaceId} />
          </CollapsibleSection>

          <Separator />

          <CollapsibleSection
            title={
              <>
                <Zap className="size-5" /> Triggers
              </>
            }
            description="Automated agent runs configured for this workspace."
            storageKey={SECTION_KEYS.triggers}
          >
            <TriggerList orgId={orgId} workspaceId={workspaceId} />
          </CollapsibleSection>
        </>
      )}
    </div>
  );
}

export default Workspace;
