"use client";

import { useSWRConfig } from "swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { attachResource } from "../lib/api-write";
import { refreshAgentScope } from "@/lib/agent-scope-refresh";
import {
  ATTACHMENT_RESOURCE_LABELS,
  sharedLabel,
} from "@/lib/attachment-resource";
import { loadMissingNeeds } from "@/lib/attachment-needs";
import { useBackendUrl } from "@/components/auth-provider";
import { AttachmentNeedsReview } from "@/components/attachment-needs-review";
import type { AttachmentNeed, AttachmentResourceType } from "@platypus/schemas";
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
import { useEffect, useRef, useState } from "react";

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
  const [review, setReview] = useState<{
    resourceId: string;
    needs: AttachmentNeed[];
  } | null>(null);
  const attachButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocusIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (review || !restoreFocusIdRef.current) return;
    const resourceId = restoreFocusIdRef.current;
    restoreFocusIdRef.current = null;
    attachButtonRefs.current.get(resourceId)?.focus();
  }, [review]);

  const available = results.filter((r) => !attachedIds.includes(r.id));

  const postAttach = async (resourceId: string, includeNeeds: boolean) => {
    if (!backendUrl) return;
    setBusyId(resourceId);
    setError(null);
    try {
      const outcome = await attachResource(
        backendUrl,
        { orgId, workspaceId },
        resourceType,
        resourceId,
        { includeNeeds },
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
      setReview(null);
      onAttached();
    } finally {
      setBusyId(null);
    }
  };

  const requestAttach = async (resourceId: string) => {
    if (!backendUrl || resourceType !== "agent") {
      await postAttach(resourceId, false);
      return;
    }
    setBusyId(resourceId);
    setError(null);
    try {
      const preview = await loadMissingNeeds(
        backendUrl,
        { orgId, workspaceId },
        "agent",
        resourceId,
      );
      if (preview.outcome !== "success") {
        setError(preview.message);
        return;
      }
      if (preview.needs.length === 0) {
        await postAttach(resourceId, false);
        return;
      }
      setReview({ resourceId, needs: preview.needs });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <DialogHeader className="text-left">
        <DialogTitle>Attach a {sharedLabel(label)}</DialogTitle>
        <DialogDescription>
          {review
            ? `This ${label} needs these resources in this workspace. Attaching it also attaches them.`
            : `${resourceType === "provider" ? "Providers" : `Organization ${label}s`} appear in this workspace only where attached. Choose one to make it available here.`}
        </DialogDescription>
      </DialogHeader>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {review ? (
        <AttachmentNeedsReview
          heading="Also attaches"
          needs={review.needs}
          busy={busyId !== null}
          onCancel={() => {
            restoreFocusIdRef.current = review.resourceId;
            setReview(null);
            setError(null);
          }}
          onConfirm={() => void postAttach(review.resourceId, true)}
        />
      ) : (
        <>
          {isLoading ? (
            <LoadingRegion label={`Loading ${sharedLabel(label)}s`}>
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
              subject={`${sharedLabel(label)}s`}
              onRetry={() => void mutate()}
            />
          ) : available.length === 0 ? (
            <ListState variant="empty">
              No {sharedLabel(label)}s available to attach.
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
                        ref={(node) => {
                          if (node) attachButtonRefs.current.set(r.id, node);
                          else attachButtonRefs.current.delete(r.id);
                        }}
                        size="sm"
                        disabled={busyId === r.id}
                        onClick={() => void requestAttach(r.id)}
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
      )}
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
