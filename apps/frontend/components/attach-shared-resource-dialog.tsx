"use client";

import { useSWRConfig } from "swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { attachResource } from "../lib/api-write";
import { agentScopeKeys } from "@/lib/agent-scope-refresh";
import { ATTACHMENT_RESOURCE_LABELS } from "@/lib/attachment-resource";
import { useBackendUrl } from "@/components/auth-provider";
import type { AttachmentResourceType } from "@platypus/schemas";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Item, ItemActions, ItemContent, ItemTitle } from "./ui/item";
import { LoadingRegion } from "./list-skeletons";
import { ListState } from "./list-state";
import { Skeleton } from "./ui/skeleton";
import { useState } from "react";

const COLLECTION: Record<AttachmentResourceType, string> = {
  mcp: "mcps",
  provider: "providers",
  skill: "skills",
  agent: "agents",
};

function AttachSharedResourceDialog({
  open,
  onOpenChange,
  orgId,
  workspaceId,
  resourceType,
  attachedIds,
  onAttached,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  workspaceId: string;
  resourceType: AttachmentResourceType;
  attachedIds: string[];
  onAttached: () => void;
}) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const collection = COLLECTION[resourceType];
  const label = ATTACHMENT_RESOURCE_LABELS[resourceType];

  const { results, isLoading } = useScopedList<{ id: string; name: string }>(
    collection,
    open ? { orgId } : null,
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const available = results.filter((r) => !attachedIds.includes(r.id));

  const attach = async (resourceId: string) => {
    if (!backendUrl) return;
    setBusyId(resourceId);
    setError(null);
    try {
      const outcome = await attachResource(
        backendUrl,
        { orgId, workspaceId },
        resourceType,
        resourceId,
      );
      if (outcome.outcome !== "success") {
        setError(outcome.message);
        return;
      }
      if (resourceType === "agent") {
        try {
          await mutateCache(agentScopeKeys(backendUrl, { orgId, workspaceId }));
        } catch {
          // why: the parent list mutation is the source of truth on success
        }
      }
      onAttached();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader className="text-left">
          <DialogTitle>Attach a shared {label}</DialogTitle>
          <DialogDescription>
            Organization {label}s appear in this workspace only where attached.
            Choose one to make it available here.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {isLoading ? (
          <LoadingRegion label={`Loading shared ${label}s`}>
            <ul>
              {[0, 1, 2].map((i) => (
                <li key={i} className="mb-2">
                  <Item variant="outline">
                    <ItemContent>
                      <Skeleton className="h-5 w-40" />
                    </ItemContent>
                    <ItemActions>
                      <Skeleton className="h-8 w-[70px]" />
                    </ItemActions>
                  </Item>
                </li>
              ))}
            </ul>
          </LoadingRegion>
        ) : available.length === 0 ? (
          <ListState variant="empty">
            No shared {label}s available to attach.
          </ListState>
        ) : (
          <ul className="max-h-72 overflow-y-auto">
            {available.map((r) => (
              <li key={r.id} className="mb-2">
                <Item variant="outline">
                  <ItemContent>
                    <ItemTitle>{r.name}</ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => attach(r.id)}
                    >
                      Attach
                    </Button>
                  </ItemActions>
                </Item>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { AttachSharedResourceDialog };
