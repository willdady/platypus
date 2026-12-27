"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft } from "lucide-react";
import { type OrgMemberListItem, type Provider } from "@platypus/schemas";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ListError } from "@/components/list-state";
import { FieldError, FieldGroup } from "@/components/ui/field";
import { useBackendUrl } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useEntityForm } from "@/hooks/use-entity-form";
import {
  scopedUrl,
  workspaceEntity,
  writeAt,
  type Serialized,
} from "@/lib/api-write";
import {
  historyOutcome,
  NoRecipientHint,
  TransferFields,
  transferRecipients,
} from "@/components/workspace-transfer-fields";
import { useWorkspace } from "@/hooks/use-workspace";

type TransferWorkspaceActionProps = {
  orgId: string;
  workspaceId: string;
  providers: Serialized<Provider>[];
};

export function TransferWorkspaceAction({
  orgId,
  workspaceId,
  providers,
}: TransferWorkspaceActionProps) {
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const { data: workspace } = useWorkspace(orgId, workspaceId);
  const {
    data: membersData,
    results: members,
    error: membersError,
    mutate: mutateMembers,
  } = useScopedList<OrgMemberListItem>("members", { orgId });

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"choose" | "confirm">("choose");
  const {
    formData: { newOwnerId, keepHistory },
    setFormData,
    setField,
    validationErrors,
    setValidationErrors,
    isSubmitting,
    submit,
  } = useEntityForm({
    initialData: { newOwnerId: "", keepHistory: true },
    guardUnsavedChanges: false,
    write: (data) => {
      const url = scopedUrl(backendUrl, workspaceEntity(workspaceId), {
        orgId,
      });
      return writeAt(`${url}/transfer`, {
        method: "POST",
        data,
        revalidateKeys: [url, scopedUrl(backendUrl, "workspaces", { orgId })],
      });
    },
    // why: the field shows its mapped rejection, so this dialog adds no toast
    invalidMessage: null,
    successMessage: "Workspace transferred",
    onSuccess: () => {
      setOpen(false);
      router.refresh();
    },
  });

  if (!workspace) return null;
  if (membersError && !membersData) {
    return (
      <ListError
        error={membersError}
        subject="members"
        onRetry={() => void mutateMembers()}
      />
    );
  }
  if (!membersData) return null;
  const recipients = transferRecipients(members, workspace.ownerId);
  const nameOf = (userId: string) =>
    members.find((m) => m.userId === userId)?.user.name ?? "The current owner";
  const ownProviders = providers.filter((p) => p.workspaceId === workspaceId);
  // why: an Org Admin keeps reading every Workspace, theirs or not
  const oldOwner = members.find((m) => m.userId === workspace.ownerId);
  const oldOwnerIsAdmin =
    oldOwner?.role === "admin" || oldOwner?.isSuperAdmin === true;

  const openDialog = () => {
    setStep("choose");
    setFormData({ newOwnerId: "", keepHistory: true });
    setValidationErrors({});
    setOpen(true);
  };

  return (
    <>
      <div className="flex flex-col items-start gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={openDialog}
          disabled={recipients.length === 0}
        >
          <ArrowRightLeft /> Transfer
        </Button>
        {recipients.length === 0 && <NoRecipientHint orgId={orgId} />}
      </div>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && isSubmitting) return;
          setOpen(next);
        }}
      >
        <DialogContent
          onPointerDownOutside={(e) => {
            if (isSubmitting) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (isSubmitting) e.preventDefault();
          }}
          showCloseButton={!isSubmitting}
        >
          <DialogHeader>
            <DialogTitle>Transfer workspace</DialogTitle>
            <DialogDescription>
              {step === "choose"
                ? `Make another member the owner of ${workspace.name}.`
                : `Transfer ${workspace.name} to ${nameOf(newOwnerId)}?`}
            </DialogDescription>
          </DialogHeader>

          {step === "choose" ? (
            <FieldGroup>
              <TransferFields
                idPrefix="transfer"
                recipients={recipients}
                newOwnerId={newOwnerId}
                keepHistory={keepHistory}
                error={validationErrors.newOwnerId}
                onChange={(change) => {
                  if (change.newOwnerId !== undefined) {
                    setField("newOwnerId", change.newOwnerId);
                  }
                  if (change.keepHistory !== undefined) {
                    setField("keepHistory", change.keepHistory);
                  }
                }}
              />
            </FieldGroup>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              {validationErrors.newOwnerId && (
                <FieldError>{validationErrors.newOwnerId}</FieldError>
              )}
              <ul className="list-disc flex flex-col gap-1 pl-5">
                <li>
                  {nameOf(newOwnerId)} becomes the owner.{" "}
                  {nameOf(workspace.ownerId)}{" "}
                  {oldOwnerIsAdmin
                    ? "can no longer talk to agents in it."
                    : "loses access immediately."}
                </li>
                <li>
                  {historyOutcome(keepHistory)} Boards, cards and Sandbox files
                  are kept.
                </li>
                <li>
                  Every Trigger is switched off, and every Inbound Trigger and
                  A2A token is revoked.
                </li>
                <li>
                  MCP sign-ins and bearer tokens and the sandbox&apos;s owner
                  environment are cleared. Owner-managed providers and MCP
                  servers are switched off.
                </li>
                <li>
                  Running sessions, Trigger runs and A2A tasks are stopped.
                </li>
              </ul>
              {ownProviders.length > 0 && (
                <div>
                  <p>
                    These providers keep their keys. Review them before the new
                    owner uses them:
                  </p>
                  <ul className="list-disc pl-5">
                    {ownProviders.map((p) => (
                      <li key={p.id}>{p.name}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            {step === "choose" ? (
              <>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => setStep("confirm")}
                  disabled={!newOwnerId}
                >
                  Next
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => setStep("choose")}
                  disabled={isSubmitting}
                >
                  Back
                </Button>
                <Button onClick={() => submit()} disabled={isSubmitting}>
                  {isSubmitting ? "Transferring..." : "Transfer"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
