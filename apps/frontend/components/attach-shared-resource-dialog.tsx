"use client";

import { useSWRConfig } from "swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { attachResource } from "../lib/api-write";
import { refreshAgentScope } from "@/lib/agent-scope-refresh";
import { ATTACHMENT_RESOURCE_LABELS } from "@/lib/attachment-resource";
import { useBackendUrl } from "@/components/auth-provider";
import type { AttachmentResourceType } from "@platypus/schemas";
import { Button } from "./ui/button";
import { Alert, AlertDescription } from "./ui/alert";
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
import { ListError, ListState } from "./list-state";
import { Skeleton } from "./ui/skeleton";
import { useState } from "react";

const COLLECTION: Record<AttachmentResourceType, string> = {
  mcp: "mcps",
  provider: "providers",
  skill: "skills",
  agent: "agents",
};

type AttachSharedResourceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  workspaceId: string;
  resourceType: AttachmentResourceType;
  attachedIds: string[];
  onAttached: () => void;
};

function AttachSharedDialogContent({
  orgId,
  workspaceId,
  resourceType,
  attachedIds,
  onAttached,
  onClose,
}: Omit<AttachSharedResourceDialogProps, "open" | "onOpenChange"> & {
  onClose: () => void;
}) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const collection = COLLECTION[resourceType];
  const label = ATTACHMENT_RESOURCE_LABELS[resourceType];

  const {
    data,
    results,
    error: readError,
    isLoading,
    mutate,
  } = useScopedList<{ id: string; name: string }>(collection, { orgId });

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
        await refreshAgentScope(
          backendUrl,
          { orgId, workspaceId },
          mutateCache,
        );
      }
      onAttached();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <DialogHeader className="text-left">
        <DialogTitle>Attach a shared {label}</DialogTitle>
        <DialogDescription>
          Organization {label}s appear in this workspace only where attached.
          Choose one to make it available here.
        </DialogDescription>
      </DialogHeader>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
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
      ) : readError && !data ? (
        <ListError
          error={readError}
          subject={`shared ${label}s`}
          onRetry={() => void mutate()}
        />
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
                    {busyId === r.id ? "Attaching..." : "Attach"}
                  </Button>
                </ItemActions>
              </Item>
            </li>
          ))}
        </ul>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </>
  );
}

function AttachSharedResourceDialog({
  open,
  onOpenChange,
  ...props
}: AttachSharedResourceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && (
          <AttachSharedDialogContent
            {...props}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export { AttachSharedResourceDialog };
