"use client";

import { FolderClosed, Loader2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CountTooltip } from "@/components/count-tooltip";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import { cn, sortByName } from "@/lib/utils";
import {
  attachResource,
  attachmentsEntity,
  detachResource,
} from "@/lib/api-write";
import { refreshAgentScope } from "@/lib/agent-scope-refresh";
import {
  ATTACHMENT_RESOURCE_LABELS,
  formatAttachmentNeeds,
} from "@/lib/attachment-resource";
import { loadMissingNeeds } from "@/lib/attachment-needs";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useBackendUrl } from "@/components/auth-provider";
import type { NamedResource } from "@/hooks/use-shared-resource-actions";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { AttachmentNeedsReview } from "@/components/attachment-needs-review";
import type { AttachmentNeed, AttachmentResourceType } from "@platypus/schemas";

type AttachedWorkspace = {
  workspaceId: string;
  workspaceName: string;
  missing?: AttachmentNeed[];
};

function AttachedWorkspaceChip({
  workspace,
  busy,
  warning = false,
  onDetach,
}: {
  workspace: AttachedWorkspace;
  busy: boolean;
  warning?: boolean;
  onDetach: () => void;
}) {
  return (
    <Badge variant="secondary" className="gap-1">
      {warning && (
        <TriangleAlert
          aria-hidden="true"
          className="size-3 text-warning-foreground"
        />
      )}
      {workspace.workspaceName}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Detach ${workspace.workspaceName}`}
            aria-busy={busy || undefined}
            disabled={busy}
            onClick={onDetach}
            className="rounded-sm hover:text-destructive disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <X className="size-3" />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>{`Detach ${workspace.workspaceName}`}</TooltipContent>
      </Tooltip>
    </Badge>
  );
}

// why: one key per resource, so badge, card warning and dialog revalidate together
function useAttachments(
  orgId: string | null,
  resourceType: AttachmentResourceType,
  resourceId: string,
  includeMissing = false,
) {
  return useScopedList<AttachedWorkspace>(
    attachmentsEntity(resourceType, resourceId, { includeMissing }),
    orgId ? { orgId } : null,
  );
}

function useAttachmentCount(
  orgId: string | null,
  resourceType: AttachmentResourceType,
  resourceId: string,
): number | undefined {
  return useAttachments(orgId, resourceType, resourceId).data?.results.length;
}

// why: render prop, so a list calls the hook per row without a row component
export function AttachmentCount({
  orgId,
  resourceType,
  resourceId,
  children,
}: {
  orgId: string | null;
  resourceType: AttachmentResourceType;
  resourceId: string;
  children: (count: number | undefined) => ReactNode;
}) {
  return children(useAttachmentCount(orgId, resourceType, resourceId));
}

export function UnattachedWarning({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "mt-1 flex items-center gap-1 cursor-default text-xs text-warning-foreground",
        className,
      )}
    >
      <TriangleAlert className="size-3" />
      <strong>Warning:</strong> Not attached to any workspaces.
    </span>
  );
}

export function UnattachedWarningLine({
  count,
}: {
  count: number | undefined;
}) {
  if (count !== 0) return null;
  return (
    <div
      className="mt-1 h-4 overflow-hidden whitespace-nowrap"
      title="Warning: Not attached to any workspaces."
    >
      <UnattachedWarning className="mt-0" />
    </div>
  );
}

export function SharedWithBadge({
  orgId,
  resourceType,
  resourceId,
}: {
  orgId: string;
  resourceType: AttachmentResourceType;
  resourceId: string;
}) {
  const {
    data,
    results: attached,
    error,
    isLoading,
  } = useAttachments(orgId, resourceType, resourceId);

  // why: skeleton sized to the loaded badge, so a count never reads as 0 first
  if (isLoading) {
    return (
      <Skeleton className="h-4 w-20" aria-label="Loading shared workspaces" />
    );
  }

  if (error && !data) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex items-center gap-1 cursor-default text-xs text-destructive">
            <TriangleAlert className="size-3" />
            Workspaces unavailable
          </span>
        </TooltipTrigger>
        <TooltipContent>Couldn&apos;t load shared workspaces.</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">
      <CountTooltip
        icon={<FolderClosed className="size-3" />}
        noun="workspace"
        names={attached.map((a) => a.workspaceName)}
      />
    </span>
  );
}

export function ManageAttachmentsDialog({
  orgId,
  resourceType,
  resource,
  onClose,
}: {
  orgId: string;
  resourceType: AttachmentResourceType;
  resource: NamedResource | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!resource} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {resource && (
          <ManageAttachmentsContent
            orgId={orgId}
            resourceType={resourceType}
            resource={resource}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// why: mounted per resource, so a new row starts with no error or in-flight id
function ManageAttachmentsContent({
  orgId,
  resourceType,
  resource,
  onClose,
}: {
  orgId: string;
  resourceType: AttachmentResourceType;
  resource: NamedResource;
  onClose: () => void;
}) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const label = ATTACHMENT_RESOURCE_LABELS[resourceType];
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{
    workspaceId: string;
    workspaceName: string;
    needs: AttachmentNeed[];
  } | null>(null);
  const workspaceSearchRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (review || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    workspaceSearchRef.current?.focus();
  }, [review]);

  const {
    data: attachedData,
    results: attached,
    error: attachedError,
    isLoading: attLoading,
    mutate: mutateAtt,
  } = useAttachments(
    orgId,
    resourceType,
    resource.id,
    resourceType === "agent",
  );
  const attachedFailed = Boolean(attachedError && !attachedData);
  const attachedIds = new Set(attached.map((a) => a.workspaceId));

  const {
    data: workspacesData,
    results: allWorkspaces,
    error: workspacesError,
    isLoading: wsLoading,
    mutate: mutateWorkspaces,
  } = useScopedList<{
    id: string;
    name: string;
  }>("workspaces", { orgId });
  const workspacesFailed = Boolean(workspacesError && !workspacesData);
  const workspaces = sortByName(allWorkspaces);

  const postAttach = async (workspaceId: string, includeNeeds: boolean) => {
    if (!backendUrl) return;
    setBusyId(workspaceId);
    setError(null);
    try {
      const outcome = await attachResource(
        backendUrl,
        { orgId, workspaceId },
        resourceType,
        resource.id,
        { includeNeeds },
      );
      if (outcome.outcome !== "success") {
        setError(outcome.message);
        return;
      }
      await mutateAtt();
      if (resourceType === "agent") {
        await refreshAgentScope(
          backendUrl,
          { orgId, workspaceId },
          mutateCache,
        );
      }
      setReview(null);
    } finally {
      setBusyId(null);
    }
  };

  const detach = async (workspaceId: string) => {
    if (!backendUrl) return;
    setBusyId(workspaceId);
    setError(null);
    try {
      const outcome = await detachResource(
        backendUrl,
        { orgId, workspaceId },
        resourceType,
        resource.id,
      );
      if (outcome.outcome !== "success") {
        setError(outcome.message);
        return;
      }
      await mutateAtt();
      if (resourceType === "agent") {
        await refreshAgentScope(
          backendUrl,
          { orgId, workspaceId },
          mutateCache,
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const toggle = async (workspaceId: string, isAttached: boolean) => {
    if (!backendUrl) return;
    if (isAttached) {
      await detach(workspaceId);
      return;
    }
    if (resourceType !== "agent") {
      await postAttach(workspaceId, false);
      return;
    }
    setBusyId(workspaceId);
    setError(null);
    try {
      const preview = await loadMissingNeeds(
        backendUrl,
        { orgId, workspaceId },
        "agent",
        resource.id,
      );
      if (preview.outcome !== "success") {
        setError(preview.message);
        return;
      }
      if (preview.needs.length === 0) {
        await postAttach(workspaceId, false);
        return;
      }
      setReview({
        workspaceId,
        workspaceName:
          allWorkspaces.find((ws) => ws.id === workspaceId)?.name ??
          workspaceId,
        needs: preview.needs,
      });
    } finally {
      setBusyId(null);
    }
  };

  const count = attached.length;
  const missingWorkspaces = attached.filter(
    (workspace) => (workspace.missing ?? []).length > 0,
  );
  const intactWorkspaces = attached.filter(
    (workspace) => (workspace.missing ?? []).length === 0,
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share “{resource.name}”</DialogTitle>
        <DialogDescription>
          {review
            ? `Attaching “${resource.name}” to ${review.workspaceName} also attaches these resources.`
            : `Choose which workspaces this ${label} appears in. It runs against each workspace’s own resources.`}
        </DialogDescription>
      </DialogHeader>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {review ? (
        <AttachmentNeedsReview
          needs={review.needs}
          busy={busyId !== null}
          onCancel={() => {
            restoreFocusRef.current = true;
            setReview(null);
            setError(null);
          }}
          onConfirm={() => void postAttach(review.workspaceId, true)}
        />
      ) : (
        <>
          {attLoading ? (
            <LoadingRegion
              label="Loading attachments"
              className="flex flex-wrap gap-1"
            >
              <Skeleton className="h-badge w-24 rounded-full" />
              <Skeleton className="h-badge w-20 rounded-full" />
            </LoadingRegion>
          ) : attachedFailed ? (
            <ListError
              error={attachedError}
              subject="attachments"
              onRetry={() => void mutateAtt()}
            />
          ) : count > 0 ? (
            <div className="flex flex-col gap-2">
              {missingWorkspaces.length > 0 && (
                <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
                  {missingWorkspaces.map((a) => {
                    const missing = a.missing ?? [];
                    return (
                      <div key={a.workspaceId} className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AttachedWorkspaceChip
                            workspace={a}
                            busy={busyId === a.workspaceId}
                            warning
                            onDetach={() => void detach(a.workspaceId)}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyId === a.workspaceId}
                            onClick={() => void postAttach(a.workspaceId, true)}
                          >
                            {busyId === a.workspaceId
                              ? "Attaching..."
                              : "Attach missing"}
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Missing: {formatAttachmentNeeds(missing)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
              {intactWorkspaces.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {intactWorkspaces.map((a) => (
                    <AttachedWorkspaceChip
                      key={a.workspaceId}
                      workspace={a}
                      busy={busyId === a.workspaceId}
                      onDetach={() => void detach(a.workspaceId)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Not shared with any workspace yet.
            </p>
          )}

          <Command label="Search workspaces">
            <CommandInput
              ref={workspaceSearchRef}
              placeholder="Search workspaces..."
            />
            <CommandList>
              {wsLoading ? (
                <LoadingRegion label="Loading workspaces" className="p-1">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="flex items-center gap-2 px-2 py-1.5"
                    >
                      <Skeleton className="mr-2 size-4" />
                      <Skeleton className="h-4 w-32" />
                    </div>
                  ))}
                </LoadingRegion>
              ) : workspacesFailed ? (
                <ListError
                  error={workspacesError}
                  subject="workspaces"
                  onRetry={() => void mutateWorkspaces()}
                />
              ) : (
                <>
                  <CommandEmpty>No workspaces found.</CommandEmpty>
                  <CommandGroup>
                    {workspaces.map((ws) => {
                      // why: append the id so equal-named workspaces stay distinct; search matches name
                      const isAtt = attachedIds.has(ws.id);
                      // why: the row is the control; a focusable Switch inside an option would nest controls
                      return (
                        <CommandItem
                          key={ws.id}
                          value={`${ws.name} ${ws.id}`}
                          disabled={busyId === ws.id}
                          aria-checked={isAtt}
                          onSelect={() => void toggle(ws.id, isAtt)}
                        >
                          <Switch
                            aria-hidden="true"
                            tabIndex={-1}
                            checked={isAtt}
                            className="pointer-events-none mr-2"
                          />
                          {ws.name}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>

          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Done
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}
