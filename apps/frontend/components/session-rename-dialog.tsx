"use client";

import { AGENT_SESSION_LABEL_TEXT_MAX_LENGTH } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormTextField } from "@/components/form-text-field";
import type { SessionListRow } from "@/components/agent-session-row";
import { useEntityForm } from "@/hooks/use-entity-form";
import { agentSessionLabelText } from "@/lib/agent-session-label";
import type { Scope } from "@/lib/api-write";

export function SessionRenameDialog({
  session,
  scope,
  open,
  onOpenChange,
  onRenamed,
}: {
  session: SessionListRow;
  scope: Scope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed: () => void;
}) {
  const { formData, isSubmitting, validationErrors, setField, submit } =
    useEntityForm<{ title: string }>({
      initialData: { title: agentSessionLabelText(session) },
      guardUnsavedChanges: false,
      entity: "sessions",
      scope,
      id: session.id,
      buildPayload: (data) => ({ title: data.title }),
      conflictField: null,
      invalidMessage: null,
      successMessage: "Session renamed",
      onSuccess: () => {
        onRenamed();
        onOpenChange(false);
      },
    });

  const canSave = formData.title.trim().length > 0 && !isSubmitting;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onPointerDownOutside={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        showCloseButton={false}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename Session</DialogTitle>
            <DialogDescription>
              {"Give it a name you'll recognise later."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-4">
            <FormTextField
              label="Name"
              name="title"
              value={formData.title}
              onChange={(value) => setField("title", value)}
              placeholder="Session name"
              maxLength={AGENT_SESSION_LABEL_TEXT_MAX_LENGTH}
              disabled={isSubmitting}
              error={validationErrors.title}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              {isSubmitting ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
