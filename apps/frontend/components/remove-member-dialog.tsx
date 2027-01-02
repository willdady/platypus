"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { SelectItem } from "@/components/ui/select";
import { FormSelectField } from "@/components/form-select-field";
import { useState } from "react";
import { useSWRConfig } from "swr";
import {
  type MemberWorkspaceDecision,
  type OrgMemberListItem,
  type Workspace,
} from "@platypus/schemas";
import { useBackendUrl } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useMutation } from "@/hooks/use-mutation";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ownWorkspacesUrl,
  scopedUrl,
  writeAt,
  type Serialized,
} from "@/lib/api-write";
import {
  NoRecipientHint,
  TransferFields,
  transferRecipients,
} from "@/components/workspace-transfer-fields";
import { AlertTriangle } from "lucide-react";

type RemoveMemberDialogProps = {
  orgId: string;
  member: Serialized<OrgMemberListItem>;
  members: Serialized<OrgMemberListItem>[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
};

type Draft = {
  action?: "transfer" | "delete";
  newOwnerId: string;
  keepHistory: boolean;
};

const EMPTY_DRAFT: Draft = { newOwnerId: "", keepHistory: true };

function decisionOf(
  workspaceId: string,
  draft: Draft,
): MemberWorkspaceDecision | undefined {
  if (draft.action === "delete") return { workspaceId, action: "delete" };
  if (draft.action === "transfer" && draft.newOwnerId) {
    return {
      workspaceId,
      action: "transfer",
      newOwnerId: draft.newOwnerId,
      keepHistory: draft.keepHistory,
    };
  }
  return undefined;
}

export function RemoveMemberDialog({
  orgId,
  member,
  members,
  open,
  onOpenChange,
  onSuccess,
}: RemoveMemberDialogProps) {
  const backendUrl = useBackendUrl();
  const { mutate } = useSWRConfig();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  const {
    data: workspacesData,
    results: workspaces,
    error: workspacesError,
    isLoading: workspacesLoading,
    mutate: retryWorkspaces,
  } = useScopedList<Workspace>("workspaces", { orgId });
  const owned = workspaces.filter((w) => w.ownerId === member.userId);
  const recipients = transferRecipients(members, member.userId);
  const draftOf = (id: string) => drafts[id] ?? EMPTY_DRAFT;
  const decisions = owned.map((w) => decisionOf(w.id, draftOf(w.id)));
  const complete = decisions.every((d) => d !== undefined);

  const update = (workspaceId: string, change: Partial<Draft>) =>
    setDrafts((prev) => ({
      ...prev,
      [workspaceId]: { ...(prev[workspaceId] ?? EMPTY_DRAFT), ...change },
    }));

  const applyToAll = () => {
    const first = draftOf(owned[0].id);
    setDrafts(Object.fromEntries(owned.map((w) => [w.id, first])));
  };

  const { run: handleSubmit, pending } = useMutation(async () => {
    setDeleteError(null);
    const membersUrl = scopedUrl(backendUrl, "members", { orgId });
    const outcome = await writeAt(`${membersUrl}/${member.id}`, {
      method: "DELETE",
      data: { workspaces: decisions },
      revalidateKeys: [
        membersUrl,
        scopedUrl(backendUrl, "workspaces", { orgId }),
        ownWorkspacesUrl(backendUrl),
      ],
    });
    if (outcome.outcome === "success") {
      outcome.revalidateKeys.forEach((key) => void mutate(key));
      onSuccess();
    } else {
      setDeleteError(outcome.message);
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && pending) return;
        if (!next) setDeleteError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onPointerDownOutside={(e) => {
          if (pending) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (pending) e.preventDefault();
        }}
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="size-5" />
            Remove member
          </DialogTitle>
          <DialogDescription>
            Remove <strong>{member.user.name}</strong> from this organization?
            They lose access immediately.
          </DialogDescription>
        </DialogHeader>

        {workspacesError ? (
          <ListError
            error={workspacesError}
            subject="workspaces"
            onRetry={() => void retryWorkspaces()}
          />
        ) : workspacesLoading ? (
          <LoadingRegion
            label="Loading workspaces"
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </LoadingRegion>
        ) : (
          owned.length > 0 && (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                They own{" "}
                {owned.length === 1 ? "a workspace" : "these workspaces"} here.
                Transfer each one to another member, or delete it. A transfer
                switches off its Triggers, revokes its tokens, clears its
                sign-ins and deletes its User facts; its Boards and Sandbox
                files are kept.
              </p>
              {recipients.length === 0 && <NoRecipientHint orgId={orgId} />}
              {owned.map((w) => {
                const draft = draftOf(w.id);
                return (
                  <FieldGroup
                    key={w.id}
                    role="group"
                    aria-label={w.name}
                    className="rounded-md border p-3"
                  >
                    <FormSelectField
                      label={w.name}
                      name={`action-${w.id}`}
                      ariaLabel={`Action for ${w.name}`}
                      value={draft.action ?? ""}
                      onValueChange={(value) =>
                        update(w.id, { action: value as Draft["action"] })
                      }
                      placeholder="Choose what happens"
                      disabled={pending}
                    >
                      {recipients.length > 0 && (
                        <SelectItem value="transfer">Transfer</SelectItem>
                      )}
                      <SelectItem value="delete">Delete</SelectItem>
                    </FormSelectField>
                    {draft.action === "transfer" && (
                      <TransferFields
                        idPrefix={w.id}
                        recipients={recipients}
                        newOwnerId={draft.newOwnerId}
                        keepHistory={draft.keepHistory}
                        onChange={(change) => update(w.id, change)}
                        disabled={pending}
                      />
                    )}
                  </FieldGroup>
                );
              })}
              {owned.length > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={applyToAll}
                  className="self-start"
                  disabled={pending || !draftOf(owned[0].id).action}
                >
                  Apply to all
                </Button>
              )}
            </div>
          )
        )}

        {deleteError && (
          <Alert variant="destructive">
            <AlertDescription>{deleteError}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={handleSubmit}
            disabled={
              pending || !workspacesData || !!workspacesError || !complete
            }
          >
            {pending ? "Removing..." : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
