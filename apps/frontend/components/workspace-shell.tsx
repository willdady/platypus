import { type ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { BackButton } from "@/components/back-button";
import { CommandMenu } from "@/components/command-menu";
import { CommandShortcutHint } from "@/components/command-shortcut-hint";
import { Header } from "@/components/header";
import {
  HeaderActionsProvider,
  HeaderActionsSlot,
} from "@/components/header-actions";
import { HeaderHomeButton } from "@/components/header-home-button";
import { OpeningAgentSkeleton } from "@/components/opening-agent-skeleton";
import { MAIN_CONTENT_ID } from "@/components/skip-link";
import { WorkspaceBackButton } from "@/components/workspace-back-button";
import { WorkspaceMenu } from "@/components/workspace-menu";
import { WorkspaceRail } from "@/components/workspace-rail";
import { WorkspaceScrollContainer } from "@/components/workspace-scroll-container";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

type WorkspaceShellProps = {
  orgId: string;
  workspaceId?: string;
  sidebar?: boolean;
  children: ReactNode;
};

export function WorkspaceShell({
  orgId,
  workspaceId,
  sidebar = false,
  children,
}: WorkspaceShellProps) {
  const home = workspaceId
    ? {
        href: workspaceRoutes(orgId, workspaceId).root,
        label: "Workspace home",
      }
    : { href: orgRoutes(orgId).root, label: "Organization home" };

  return (
    <HeaderActionsProvider>
      <SidebarProvider className="min-h-0 h-dvh">
        {workspaceId && (
          <WorkspaceRail orgId={orgId} workspaceId={workspaceId} />
        )}
        {sidebar && <AppSidebar />}
        <SidebarInset
          id={MAIN_CONTENT_ID}
          // why: the inset clears the fixed rail's column, so content starts right of it
          className={cn(
            "min-w-0",
            workspaceId && "md:pl-(--workspace-rail-width)",
          )}
        >
          <Header
            leftContent={
              <div className="flex min-w-0 grow items-center gap-1 md:gap-2">
                {sidebar ? (
                  <SidebarTrigger />
                ) : workspaceId ? (
                  <>
                    <WorkspaceMenu orgId={orgId} workspaceId={workspaceId} />
                    <WorkspaceBackButton
                      orgId={orgId}
                      workspaceId={workspaceId}
                    />
                  </>
                ) : (
                  <BackButton variant="header" fallbackHref={home.href} />
                )}
                {workspaceId ? (
                  <>
                    <div className="md:hidden">
                      <HeaderHomeButton href={home.href} label={home.label} />
                    </div>
                    <div
                      // why: on a tight row this gives way before the open Agent's name does
                      className="hidden min-w-0 shrink-[9999] md:block"
                    >
                      <WorkspaceSwitcher
                        orgId={orgId}
                        workspaceId={workspaceId}
                        presentation="bar"
                      />
                    </div>
                  </>
                ) : (
                  <HeaderHomeButton href={home.href} label={home.label} />
                )}
                <HeaderActionsSlot side="start" />
              </div>
            }
            rightContent={<HeaderActionsSlot />}
            endContent={<CommandShortcutHint />}
            scope={workspaceId ? { orgId, workspaceId } : { orgId }}
          />
          {children}
        </SidebarInset>
      </SidebarProvider>
    </HeaderActionsProvider>
  );
}

export function workspaceGroupLayout({ sidebar }: { sidebar: boolean }) {
  return async function WorkspaceGroupLayout({
    children,
    params,
  }: Readonly<{
    children: ReactNode;
    params: Promise<{ orgId: string; workspaceId: string }>;
  }>) {
    const { orgId, workspaceId } = await params;

    return (
      <WorkspaceShell orgId={orgId} workspaceId={workspaceId} sidebar={sidebar}>
        <WorkspaceScrollContainer>
          {sidebar ? (
            <OpeningAgentSkeleton orgId={orgId} workspaceId={workspaceId}>
              {children}
            </OpeningAgentSkeleton>
          ) : (
            children
          )}
        </WorkspaceScrollContainer>
        <CommandMenu orgId={orgId} workspaceId={workspaceId} />
      </WorkspaceShell>
    );
  };
}
