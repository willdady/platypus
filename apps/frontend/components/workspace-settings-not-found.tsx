"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RouteFallback } from "@/components/route-error";
import { workspaceRoutes } from "@/lib/routes";

export function WorkspaceSettingsNotFound() {
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  return (
    <RouteFallback
      icon={<FileQuestion />}
      title="Page not found"
      description="This settings page doesn't exist. It may have been deleted."
      action={
        <Button asChild>
          <Link href={workspaceRoutes(orgId, workspaceId).settings.root}>
            Back to settings
          </Link>
        </Button>
      }
    />
  );
}
