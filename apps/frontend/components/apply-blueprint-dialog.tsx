"use client";

import { useState } from "react";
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
import { FormSelectField } from "@/components/form-select-field";
import type { Workspace } from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { scopedUrl, writeAt } from "@/lib/api-write";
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

  const { results } = useScopedList<Workspace>(
    "workspaces",
    open ? { orgId } : null,
  );
  const workspaces = sortByName(results);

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
          <div className="py-2 px-4 bg-muted text-sm rounded">
            Attached {result.attached} of {result.total} resource
            {result.total !== 1 ? "s" : ""}
            {result.skipped > 0
              ? ` (${result.skipped} already attached).`
              : "."}
          </div>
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
