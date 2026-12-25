"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import type { Workspace } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { useMutation } from "@/hooks/use-mutation";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useWorkspace } from "@/hooks/use-workspace";
import { writeEntity } from "@/lib/api-write";
import { canChangeWorkspaceMemory } from "@/lib/authorization";
import { workspaceRoutes } from "@/lib/routes";
import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";

export const MEMORY_OFF_NOTICE_MESSAGE =
  "Memory is off in this workspace, so agents don't remember past sessions.";

export function MemoryOffNotice({
  orgId,
  workspaceId,
}: {
  orgId: string;
  workspaceId: string;
}) {
  const { actor, ownsWorkspace } = useAuth();
  const backendUrl = useBackendUrl();
  const { data: workspace, mutate } = useWorkspace(orgId, workspaceId);
  const [dismissed, setDismissed] = useState(false);
  useResetOnChange(`${orgId}/${workspaceId}`, () => setDismissed(false));

  const { run: dismiss, pending } = useMutation(async () => {
    if (!workspace) return;
    const outcome = await writeEntity<"workspaces", Workspace>(
      backendUrl,
      "workspaces",
      { orgId },
      {
        id: workspaceId,
        data: {
          name: workspace.name,
          context: workspace.context ?? null,
          memoryExtractionProviderId:
            workspace.memoryExtractionProviderId ?? null,
          memoryEmbeddingProviderId:
            workspace.memoryEmbeddingProviderId ?? null,
          memoryNoteDismissed: true,
          providerSelfManagement: workspace.providerSelfManagement ?? false,
          mcpSelfManagement: workspace.mcpSelfManagement ?? false,
          inboundTriggersAllowed: workspace.inboundTriggersAllowed ?? false,
        },
      },
    );
    if (outcome.outcome !== "success") {
      toast.error(outcome.message);
      return;
    }
    setDismissed(true);
    void mutate(outcome.data, { revalidate: false });
  });

  // why: wait for the Workspace read, so the notice never flashes
  if (!workspace) return null;
  if (dismissed || workspace.memoryNoteDismissed) return null;
  if (workspace.memoryExtractionProviderId) return null;
  if (!ownsWorkspace && !canChangeWorkspaceMemory(actor)) return null;

  return (
    <ComposerNotice tone="info" className={COMPOSER_NOTICE_SLOT}>
      {MEMORY_OFF_NOTICE_MESSAGE}{" "}
      <Link
        href={workspaceRoutes(orgId, workspaceId).settings.root}
        className="underline underline-offset-2 hover:text-foreground"
      >
        Turn on
      </Link>{" "}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 underline underline-offset-2 hover:text-foreground"
        onClick={() => void dismiss()}
        disabled={pending}
      >
        Dismiss
      </Button>
    </ComposerNotice>
  );
}
