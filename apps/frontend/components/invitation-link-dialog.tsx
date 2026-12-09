"use client";

import type { Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { formatDate } from "@/lib/format-date";
import { invitationUrl } from "@/lib/invitation-link";
import { Button } from "@/components/ui/button";
import { CopyRow } from "@/components/copy-row";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type InvitationLinkDialogProps = {
  invitation: Serialized<Invitation> | null;
  onOpenChange: (open: boolean) => void;
  // why: a dialog with no trigger drops focus to the body when it closes
  onCloseAutoFocus?: (event: Event) => void;
};

export function InvitationLinkDialog({
  invitation,
  onOpenChange,
  onCloseAutoFocus,
}: InvitationLinkDialogProps) {
  return (
    <Dialog open={!!invitation} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        {invitation && (
          <>
            <DialogHeader>
              <DialogTitle>Invitation link</DialogTitle>
              <DialogDescription>
                Platypus sends no email. You must send this link to{" "}
                <span className="text-foreground font-medium">
                  {invitation.email}
                </span>{" "}
                yourself.
              </DialogDescription>
            </DialogHeader>
            <CopyRow
              id="invitation-link"
              label="Invitation link"
              value={invitationUrl(invitation.token)}
              copiedMessage="Invitation link copied"
            />
            <p className="text-muted-foreground text-sm">
              Expires{" "}
              <span className="text-foreground font-medium">
                {formatDate(invitation.expiresAt)}
              </span>
              .
            </p>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
