import Link from "next/link";
import { Bot, Plus } from "lucide-react";
import { EmptyCard } from "@/components/empty-card";
import { Button } from "@/components/ui/button";
import { workspaceRoutes } from "@/lib/routes";

export function NoAgentsEmptyState({
  orgId,
  workspaceId,
  description,
}: {
  orgId: string;
  workspaceId: string;
  description: string;
}) {
  return (
    <EmptyCard
      icon={<Bot />}
      title="No agents yet"
      description={description}
      action={
        <Button asChild>
          <Link href={workspaceRoutes(orgId, workspaceId).agents.create}>
            <Plus /> Create agent
          </Link>
        </Button>
      }
    />
  );
}
