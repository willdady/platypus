"use client";

import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { EllipsisVertical, Trash2 } from "lucide-react";
import { useBackendUrl } from "@/components/auth-provider";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { scopedUrl, writeEntity } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";

type SessionTarget = {
  id: string;
  label: string;
  agentId?: string;
};

export function AgentSessionDeleteMenu({
  orgId,
  workspaceId,
  agentSessionId,
  label,
  agentId,
}: {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  label: string;
  agentId?: string;
}) {
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);

  const deleteFlow = useDeleteFlow<SessionTarget>({
    delete: (target, url) =>
      writeEntity(url, "sessions", scope, { id: target.id }),
    mutate: () => {
      if (!backendUrl) return;
      const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
      return mutate(
        (key) =>
          typeof key === "string" &&
          (key === sessionsUrl || key.startsWith(`${sessionsUrl}?`)),
      );
    },
    onSuccess: (target) => {
      router.push(
        target.agentId
          ? routes.sessions.forAgent(target.agentId)
          : routes.sessions.root,
      );
    },
  });

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label={`Actions for ${label}`}
          >
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            variant="destructive"
            onSelect={() =>
              deleteFlow.request({
                id: agentSessionId,
                label,
                agentId,
              })
            }
          >
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteConfirmDialog
        noun="session"
        name={deleteFlow.target?.label}
        consequence="Its files are deleted too. Artifacts it created are kept."
        {...deleteFlow.dialogProps}
      />
    </>
  );
}
