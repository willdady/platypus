"use client";

import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Building, Plus } from "lucide-react";
import Link from "next/link";
import { preload } from "swr";
import { useEffect } from "react";
import { fetcher, sortByName } from "@/lib/utils";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { scopedUrl } from "@/lib/api-write";
import { isOperator } from "@/lib/authorization";
import { ListError } from "@/components/list-state";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import type { Organization } from "@platypus/schemas";
import { appRoutes, orgRoutes } from "@/lib/routes";

type OrgListSidebarProps = {
  currentOrgId: string;
};

export function OrgListSidebar({ currentOrgId }: OrgListSidebarProps) {
  const backendUrl = useBackendUrl();
  const { actor } = useAuth();
  const canCreateOrganization = isOperator(actor);

  const { data, results, error, mutate } = useScopedList<Organization>(
    "organizations",
    {},
  );

  // why: a failed read settles too, or the list pulses forever
  const isReady = !!data || !!error;

  const organizations = sortByName(results);

  // why: preload every org's workspaces, so switching Organizations feels instant
  useEffect(() => {
    if (!backendUrl) return;
    for (const org of results) {
      // why: swallow it — a failed prefetch resurfaces as the list's own error
      preload(
        scopedUrl(backendUrl, "workspaces", { orgId: org.id }),
        fetcher,
      ).catch(() => {});
    }
  }, [backendUrl, results]);

  return (
    <SidebarContent>
      <nav aria-label="Organizations" className="flex flex-1 flex-col gap-2">
        <SidebarGroup>
          <SidebarGroupContent>
            {!isReady ? (
              <LoadingRegion label="Loading organizations">
                <SidebarMenu>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <SidebarMenuItem key={i}>
                      <div className="flex h-8 items-center gap-2 rounded-md px-2">
                        <Skeleton className="size-4 shrink-0" />
                        <Skeleton className="h-4 flex-1" />
                      </div>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </LoadingRegion>
            ) : (
              <SidebarMenu>
                {error && !data ? (
                  <SidebarMenuItem>
                    <ListError
                      error={error}
                      subject="organizations"
                      onRetry={() => void mutate()}
                    />
                  </SidebarMenuItem>
                ) : (
                  organizations.map((org) => (
                    <SidebarMenuItem key={org.id}>
                      <SidebarMenuButton
                        asChild
                        isActive={currentOrgId === org.id}
                        aria-current={
                          currentOrgId === org.id ? "page" : undefined
                        }
                      >
                        <Link href={orgRoutes(org.id).root}>
                          <Building className="size-4" />
                          <span>{org.name}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))
                )}
              </SidebarMenu>
            )}
          </SidebarGroupContent>
        </SidebarGroup>

        {canCreateOrganization && (
          <SidebarGroup>
            <SidebarGroupContent>
              {isReady ? (
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild>
                      <Link href={appRoutes.createOrganization}>
                        <Plus className="size-4" />
                        <span>Create organization</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              ) : (
                <LoadingRegion label="Loading create organization">
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <div className="flex h-8 items-center gap-2 rounded-md px-2">
                        <Skeleton className="size-4 shrink-0" />
                        <Skeleton className="h-4 w-28" />
                      </div>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </LoadingRegion>
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </nav>
    </SidebarContent>
  );
}
