"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { rememberWorkspace } from "@/lib/last-workspace";

export function RememberWorkspace({ workspaceId }: { workspaceId: string }) {
  const { user, ownsWorkspace } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    if (userId && ownsWorkspace) {
      rememberWorkspace(userId, workspaceId);
    }
  }, [userId, ownsWorkspace, workspaceId]);

  return null;
}
