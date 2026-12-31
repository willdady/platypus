"use client";

import { useParams, usePathname } from "next/navigation";
import { SettingsShell } from "@/components/settings-shell";
import { BackButton } from "@/components/back-button";
import { HeaderHomeButton } from "@/components/header-home-button";
import { OrgHome } from "@/components/org-home";
import { OrgListSidebar } from "@/components/org-list-sidebar";
import { resourcePageLayout } from "@/components/resource-page";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { orgSettingsLinks } from "@/lib/settings-links";
import { Skeleton } from "@/components/ui/skeleton";
import { orgRoutes } from "@/lib/routes";
import WorkspaceLoading from "./workspace/loading";

function MenuSkeleton({ orgId }: { orgId: string }) {
  return (
    <SidebarGroup>
      <SkeletonLine lineClassName="h-8 px-2" className="w-28" />
      <SidebarSeparator className="mx-0 my-1" />
      <SidebarMenu>
        {orgSettingsLinks(orgId).map(({ href }) => (
          <SidebarMenuItem key={href}>
            <div className="flex h-8 items-center gap-2 px-2">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-4 w-24" />
            </div>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function ContentSkeleton() {
  return (
    <LoadingRegion label="Loading organization" className="flex flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </LoadingRegion>
  );
}

function AddWorkspaceSkeleton() {
  return (
    <div data-testid="workspace-setup" className="h-dvh overflow-y-auto pb-4">
      <LoadingRegion
        label="Loading workspace setup"
        className={resourcePageLayout.wide.outer}
      >
        <div
          data-testid="workspace-setup-body"
          className={resourcePageLayout.wide.inner}
        >
          <Skeleton className="mb-8 h-8 w-20" />
          <Skeleton className="mb-4 h-8 w-56" />
          <div className="mb-8 flex flex-wrap gap-x-6 gap-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div
                key={i}
                data-testid="step-placeholder"
                className="flex items-center gap-2"
              >
                <Skeleton className="size-6 rounded-full" />
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>
          <div className="mb-6 flex flex-col gap-7">
            {[false, true].map((described, i) => (
              <div key={i} className="flex flex-col gap-3">
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-9 w-full" />
                {described && <Skeleton className="h-5 w-3/4" />}
              </div>
            ))}
            <div className="flex flex-col gap-3">
              <div className="flex flex-col">
                <div className="mb-2 flex items-center justify-between">
                  <Skeleton className="h-5 w-20" />
                  <Skeleton className="size-6" />
                </div>
                <Skeleton className="h-16 w-full" />
                <Skeleton className="mt-1 h-4 w-12 self-end" />
              </div>
              <Skeleton className="h-10 w-full" />
            </div>
          </div>
          <Skeleton className="h-9 w-16" />
        </div>
      </LoadingRegion>
    </div>
  );
}

// why: a segment's own loading can't cover its layout, so this sits one segment up
export default function OrganizationLoading() {
  const pathname = usePathname();
  const { orgId } = useParams<{ orgId: string }>();
  const [, , section] = pathname.split("/");

  if (section === "settings") {
    return (
      <SettingsShell
        menu={<MenuSkeleton orgId={orgId} />}
        headerLeft={
          <div className="flex items-center gap-2">
            <BackButton
              variant="header"
              fallbackHref={orgRoutes(orgId).settings.root}
            />
            <HeaderHomeButton
              href={orgRoutes(orgId).root}
              label="Organization home"
            />
          </div>
        }
        contentClassName="p-2"
      >
        <ContentSkeleton />
      </SettingsShell>
    );
  }

  if (section === "workspace") {
    return <WorkspaceLoading />;
  }

  if (section === "create") {
    return <AddWorkspaceSkeleton />;
  }

  return (
    <SettingsShell
      menu={<OrgListSidebar currentOrgId={orgId} />}
      headerLeft={
        <HeaderHomeButton
          href={orgRoutes(orgId).root}
          label="Organization home"
        />
      }
      columnWidth="narrow"
      menuWidth="wide"
      contentClassName="px-3"
    >
      <OrgHome orgId={orgId} />
    </SettingsShell>
  );
}
