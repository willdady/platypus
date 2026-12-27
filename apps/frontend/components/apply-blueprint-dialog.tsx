"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldTitle } from "@/components/ui/field";
import { FormSelectField } from "@/components/form-select-field";
import { ListState } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { Skeleton } from "@/components/ui/skeleton";
import type { Workspace } from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { scopedUrl, writeAt } from "@/lib/api-write";
import { orgRoutes } from "@/lib/routes";
import { sortByName } from "@/lib/utils";
import { useBackendUrl } from "@/components/auth-provider";
import { useMutation } from "@/hooks/use-mutation";

export function ApplyBlueprintDialog({
  orgId,
  blueprintId,
  blueprintName,
  open,
  onOpenChange,
}: {
  orgId: string;
  blueprintId: string;
  blueprintName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const backendUrl = useBackendUrl();
  const [workspaceId, setWorkspaceId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    attached: number;
    skipped: number;
    total: number;
  } | null>(null);

  const {
    data: workspacesData,
    results,
    error: workspacesError,
    isLoading: workspacesLoading,
    mutate: mutateWorkspaces,
  } = useScopedList<Workspace>("workspaces", open ? { orgId } : null);
  const workspaces = sortByName(results);
  const workspacesFailed = Boolean(workspacesError && !workspacesData);

  const reset = () => {
    setWorkspaceId("");
    setError(null);
    setResult(null);
  };

  const { run: handleApply, pending } = useMutation(async () => {
    if (!workspaceId || !backendUrl) return;
    setError(null);
    setResult(null);
    const outcome = await writeAt<{
      attached: number;
      skipped: number;
      total: number;
    }>(scopedUrl(backendUrl, `blueprints/${blueprintId}/apply`, { orgId }), {
      method: "POST",
      data: { workspaceId },
    });
    if (outcome.outcome === "success") {
      setResult(outcome.data);
    } else {
      setError(outcome.message);
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          if (!next) reset();
          onOpenChange(next);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Apply “{blueprintName}”</DialogTitle>
          <DialogDescription>
            Attach this Blueprint&apos;s Shared resources to a Workspace.
            Resources not already attached are added; existing attachments are
            left alone. Every Workspace setting the Blueprint sets overwrites
            the Workspace&apos;s current value, so re-applying resets those
            settings.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <Alert variant="success">
            <AlertDescription>
              Attached {result.attached} of {result.total} resource
              {result.total !== 1 ? "s" : ""}
              {result.skipped > 0
                ? ` (${result.skipped} already attached).`
                : "."}
            </AlertDescription>
          </Alert>
        ) : workspacesLoading && !workspacesData ? (
          <LoadingRegion
            label="Loading workspaces"
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-9 w-full" />
          </LoadingRegion>
        ) : workspacesFailed ? (
          <ReadErrorAlert
            error={workspacesError}
            subject="workspaces"
            onRetry={() => void mutateWorkspaces()}
          />
        ) : workspaces.length === 0 ? (
          <Field>
            <FieldTitle>Workspace</FieldTitle>
            <ListState
              variant="empty"
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href={orgRoutes(orgId).createWorkspace}>
                    Create workspace
                  </Link>
                </Button>
              }
            >
              No workspaces in this organization yet.
            </ListState>
          </Field>
        ) : (
          <FormSelectField
            label="Workspace"
            name="apply-workspace"
            value={workspaceId}
            onValueChange={setWorkspaceId}
            placeholder="Select a workspace"
            disabled={pending}
          >
            {workspaces.map((ws) => (
              <SelectItem key={ws.id} value={ws.id}>
                {ws.name}
              </SelectItem>
            ))}
          </FormSelectField>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          {result ? (
            <Button
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
            >
              Done
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  reset();
                  onOpenChange(false);
                }}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button onClick={handleApply} disabled={pending || !workspaceId}>
                {pending ? "Applying..." : "Apply"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
