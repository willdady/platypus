"use client";

import Link from "next/link";
import type { Agent } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

export function ArtifactCreatedBy({
  agent,
  orgId,
  workspaceId,
  className,
}: {
  agent: Pick<Serialized<Agent>, "id" | "name"> | undefined;
  orgId: string;
  workspaceId: string;
  className?: string;
}) {
  if (!agent) return null;
  return (
    <span className={cn("text-muted-foreground text-xs", className)}>
      Created by{" "}
      <Link
        href={workspaceRoutes(orgId, workspaceId).agents.detail(agent.id)}
        className="text-foreground hover:underline"
      >
        {agent.name}
      </Link>
    </span>
  );
}
