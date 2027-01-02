"use client";

import Link from "next/link";
import {
  ArrowLeftRight,
  ChevronsUpDown,
  FolderClosed,
  FolderOpen,
  Plus,
  Settings,
} from "lucide-react";
import type { OwnWorkspace } from "@platypus/schemas";
import { useAuth } from "@/components/auth-provider";
import { canCreateWorkspace, canOpenOrgSettings } from "@/lib/authorization";
import { ownWorkspacesEntity } from "@/lib/api-write";
import { sortByName } from "@/lib/utils";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useOrganization } from "@/hooks/use-organization";
import { useWorkspace } from "@/hooks/use-workspace";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type SwitcherPresentation = "bar" | "sheet";

type WorkspaceSwitcherProps = {
  orgId: string;
  workspaceId: string;
  presentation: SwitcherPresentation;
  onNavigate?: () => void;
};

type OrganizationGroup = {
  organizationId: string;
  organizationName: string;
  workspaces: OwnWorkspace[];
};

function groupByOrganization(
  workspaces: readonly OwnWorkspace[],
): OrganizationGroup[] {
  const groups = new Map<string, OrganizationGroup>();
  for (const workspace of workspaces) {
    let group = groups.get(workspace.organizationId);
    if (!group) {
      group = {
        organizationId: workspace.organizationId,
        organizationName: workspace.organizationName,
        workspaces: [],
      };
      groups.set(workspace.organizationId, group);
    }
    group.workspaces.push(workspace);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      workspaces: sortByName(group.workspaces),
    }))
    .sort((a, b) => a.organizationName.localeCompare(b.organizationName));
}

function WorkspaceListSkeleton() {
  return (
    <LoadingRegion label="Loading workspaces" className="p-1">
      {Array.from({ length: 3 }).map((_, index) => (
        <div
          key={index}
          data-testid="workspace-skeleton"
          className="flex items-center gap-2 px-2 py-1.5"
        >
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className="h-4 w-28" />
        </div>
      ))}
    </LoadingRegion>
  );
}

export function WorkspaceSwitcher({
  orgId,
  workspaceId,
  presentation,
  onNavigate,
}: WorkspaceSwitcherProps) {
  const { actor } = useAuth();
  const org = orgRoutes(orgId);
  const canAddWorkspace = canCreateWorkspace(actor);
  const canManageOrg = canOpenOrgSettings(actor);
  const hasActions = canAddWorkspace || canManageOrg;

  const {
    data: ownWorkspacesData,
    results: ownWorkspaces,
    error: ownWorkspacesError,
    isLoading: isOwnWorkspacesLoading,
    mutate: mutateOwnWorkspaces,
  } = useScopedList<OwnWorkspace>(ownWorkspacesEntity, {});
  const { data: workspaceData, isLoading: isWorkspaceLoading } = useWorkspace(
    orgId,
    workspaceId,
  );
  const { data: orgData, isLoading: isOrgLoading } = useOrganization(orgId);

  // why: placeholders keep each trigger steady until the names land
  const orgLoading = !orgData && isOrgLoading;
  const workspaceLoading = !workspaceData && isWorkspaceLoading;

  const trigger =
    presentation === "bar" ? (
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-full min-w-0 max-w-[min(24rem,50vw)] gap-1 px-2 font-normal"
      >
        {orgLoading ? (
          <Skeleton
            data-testid="org-name-skeleton"
            className="h-3 w-16 shrink-0"
          />
        ) : (
          <span className="min-w-0 truncate text-muted-foreground">
            {orgData?.name}
          </span>
        )}
        <span className="shrink-0 text-muted-foreground">/</span>
        {workspaceLoading ? (
          <Skeleton
            data-testid="workspace-name-skeleton"
            className="h-3.5 w-20 shrink-0"
          />
        ) : (
          <span className="min-w-0 truncate font-medium">
            {workspaceData?.name}
          </span>
        )}
        <ChevronsUpDown className="size-4 shrink-0" />
      </Button>
    ) : (
      <SidebarMenuButton className="h-auto py-2">
        <div className="flex flex-col flex-1 items-start leading-none">
          {orgLoading ? (
            <Skeleton
              data-testid="org-name-skeleton"
              className="mt-0.5 mb-1.5 h-3 w-24"
            />
          ) : (
            <span className="text-xs text-muted-foreground mb-1">
              {orgData?.name}
            </span>
          )}
          <div className="flex items-center gap-2 w-full">
            <FolderOpen className="size-4 shrink-0" />
            {workspaceLoading ? (
              <Skeleton
                data-testid="workspace-name-skeleton"
                className="h-3.5 w-28"
              />
            ) : (
              <span className="font-medium">{workspaceData?.name}</span>
            )}
            <ChevronsUpDown className="ml-auto size-4 shrink-0" />
          </div>
        </div>
      </SidebarMenuButton>
    );

  // why: only the Workspace list scrolls inside the available height, so the actions stay in view below it
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-56 bg-sidebar-panel flex max-h-(--radix-dropdown-menu-content-available-height) flex-col overflow-hidden p-0"
        align="start"
        side="bottom"
      >
        <div
          data-testid="workspace-switcher-list"
          className="min-h-0 flex-1 overflow-y-auto p-1 max-h-(--radix-dropdown-menu-content-available-height)"
        >
          {ownWorkspacesError && !ownWorkspacesData ? (
            <ListError
              error={ownWorkspacesError}
              subject="workspaces"
              onRetry={() => void mutateOwnWorkspaces()}
            />
          ) : isOwnWorkspacesLoading || !ownWorkspacesData ? (
            <WorkspaceListSkeleton />
          ) : ownWorkspaces.length === 0 ? (
            <DropdownMenuItem disabled>
              You don&apos;t own any workspaces.
            </DropdownMenuItem>
          ) : (
            groupByOrganization(ownWorkspaces).map((group) => (
              <DropdownMenuGroup key={group.organizationId}>
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  {group.organizationName}
                </DropdownMenuLabel>
                {group.workspaces.map((workspace) => {
                  const href = workspaceRoutes(
                    workspace.organizationId,
                    workspace.id,
                  ).root;
                  const isCurrent = workspace.id === workspaceId;
                  return (
                    <DropdownMenuItem key={workspace.id} asChild>
                      <Link
                        href={href}
                        onClick={onNavigate}
                        aria-current={isCurrent ? "page" : undefined}
                      >
                        {isCurrent ? <FolderOpen /> : <FolderClosed />}{" "}
                        {workspace.name}
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            ))
          )}
        </div>
        {hasActions && (
          <>
            <DropdownMenuSeparator className="m-0" />
            <DropdownMenuGroup className="p-1">
              {canAddWorkspace && (
                <DropdownMenuItem asChild>
                  <Link href={org.createWorkspace} onClick={onNavigate}>
                    <Plus /> Add workspace
                  </Link>
                </DropdownMenuItem>
              )}
              {canManageOrg && (
                <>
                  <DropdownMenuItem asChild>
                    <Link href={org.root} onClick={onNavigate}>
                      <ArrowLeftRight /> All workspaces
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href={org.settings.root} onClick={onNavigate}>
                      <Settings /> Organization settings
                    </Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
