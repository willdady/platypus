"use client";

import { EmptyCard } from "@/components/empty-card";
import { Button } from "@/components/ui/button";
import { Plus, Unplug } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";

type NoProvidersEmptyStateProps = {
  orgId: string;
  workspaceId?: string;
  canManage?: boolean;
  action?: ReactNode;
};

export function NoProvidersEmptyState({
  orgId,
  workspaceId,
  canManage,
  action,
}: NoProvidersEmptyStateProps) {
  const { actor } = useAuth();
  const canConfigureProviders =
    canManage ?? (workspaceId ? canManageOrgSharedResource(actor) : false);

  const cta =
    action ??
    (canConfigureProviders && workspaceId && (
      <>
        <Button asChild className="gap-1">
          <Link href={workspaceRoutes(orgId, workspaceId).settings.providers}>
            <Plus />
            Attach a provider
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={orgRoutes(orgId).settings.providers}>
            Organization Providers
          </Link>
        </Button>
      </>
    ));

  return (
    <EmptyCard
      icon={<Unplug />}
      title="No providers configured"
      description={
        workspaceId ? (
          <>
            This Workspace needs at least one attached Provider to use Agents
            and Sessions.
            {!canConfigureProviders &&
              " Ask an organization admin to attach one."}
          </>
        ) : (
          "Add a provider here, then attach it to the workspaces that should use it."
        )
      }
      action={cta}
    />
  );
}
