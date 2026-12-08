"use client";

import { useRef } from "react";
import { Copy } from "lucide-react";
import type { Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { copyWithToast } from "@/lib/clipboard";
import { formatDate } from "@/lib/format-date";
import { invitationLink } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type InvitationLinkDialogProps = {
  invitation: Serialized<Invitation> | null;
  onOpenChange: (open: boolean) => void;
};

export function InvitationLinkDialog({
  invitation,
  onOpenChange,
}: InvitationLinkDialogProps) {
  // why: no Dialog.Trigger, so capture the opener and put focus back on close
  const openerRef = useRef<HTMLElement | null>(null);

  const handleCopy = () => {
    if (!invitation) return;
    void copyWithToast(
      invitationLink(window.location.origin, invitation.token),
      "Invitation link copied",
      "Could not copy the invitation link",
    );
  };

  return (
    <Dialog open={!!invitation} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          openerRef.current?.focus({ preventScroll: true });
        }}
      >
        {invitation && (
          <>
            <DialogHeader>
              <DialogTitle>Invitation link</DialogTitle>
              <DialogDescription>
                Platypus sends no email. Send this link to{" "}
                <span className="text-foreground font-medium">
                  {invitation.email}
                </span>{" "}
                yourself.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                aria-label="Invitation link"
                value={invitationLink(window.location.origin, invitation.token)}
                onFocus={(event) => event.target.select()}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy invitation link"
                onClick={handleCopy}
              >
                <Copy />
              </Button>
            </div>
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
