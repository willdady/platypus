"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { AgentResponse } from "@platypus/schemas";
import { AgentSessionSkeleton } from "@/components/agent-session-skeleton";
import { useAuth } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useShownAgentId } from "@/hooks/use-shown-agent-id";
import { useWorkspaceOpenAgent } from "@/hooks/use-workspace-open-agent";
import { cn } from "@/lib/utils";

// why: a Session that opens sooner than this replaces the old one directly, without a flash of skeleton
export const SKELETON_DELAY_MS = 100;

// why: covers the page while the next Session loads, so a slow switch between Agents doesn't look stuck
export function OpeningAgentSkeleton({
  orgId,
  workspaceId,
  children,
}: {
  orgId: string;
  workspaceId: string;
  children: ReactNode;
}) {
  const scope = { orgId, workspaceId };
  const openingAgentId = useWorkspaceOpenAgent()?.openingAgentId ?? null;
  const shownAgentId = useShownAgentId(scope);
  const { ownsWorkspace } = useAuth();
  const { results: agents } = useScopedList<AgentResponse>("agents", scope);
  // why: opening the Agent already on screen usually changes nothing, so it must not flash
  const covered = openingAgentId !== null && openingAgentId !== shownAgentId;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!covered) return;
    const timer = setTimeout(() => setWaited(true), SKELETON_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [covered]);
  const skeletonShown = covered && waited;
  const neverUsed =
    agents.find((agent) => agent.id === openingAgentId)?.lastActiveAt === null;

  return (
    <div className="relative h-full">
      <div
        // why: only under the skeleton; always isolated, a full-screen Artifact would sit below the sidebar and rail
        className={cn("h-full", skeletonShown && "isolate")}
        inert={covered}
      >
        {children}
      </div>
      {skeletonShown && (
        <div className="absolute inset-0 bg-background">
          <AgentSessionSkeleton
            transcript={!neverUsed}
            readOnly={!ownsWorkspace}
          />
        </div>
      )}
    </div>
  );
}
