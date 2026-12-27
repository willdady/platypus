"use client";

import type { ReactNode } from "react";
import { useOpenAgent } from "@/hooks/use-open-agent";
import { OpenAgentContext } from "@/hooks/use-workspace-open-agent";

export function OpenAgentProvider({
  orgId,
  workspaceId,
  children,
}: {
  orgId: string;
  workspaceId: string;
  children: ReactNode;
}) {
  const value = useOpenAgent({ orgId, workspaceId });
  return <OpenAgentContext value={value}>{children}</OpenAgentContext>;
}
