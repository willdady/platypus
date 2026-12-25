"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RouteFallback } from "@/components/route-error";
import { workspaceRoutes } from "@/lib/routes";

export function SessionNotFound({
  orgId: orgIdProp,
  workspaceId: workspaceIdProp,
}: {
  orgId?: string;
  workspaceId?: string;
} = {}) {
  const params = useParams<{
    orgId: string;
    workspaceId: string;
  }>() as { orgId: string; workspaceId: string } | null;
  const orgId = orgIdProp ?? params?.orgId;
  const workspaceId = workspaceIdProp ?? params?.workspaceId;
  return (
    <RouteFallback
      icon={<FileQuestion />}
      title="Session not found"
      description="This session doesn't exist. It may have been deleted."
      action={
        <Button asChild>
          <Link
            href={
              orgId && workspaceId
                ? workspaceRoutes(orgId, workspaceId).root
                : "/"
            }
          >
            Back to Workspace
          </Link>
        </Button>
      }
    />
  );
}
