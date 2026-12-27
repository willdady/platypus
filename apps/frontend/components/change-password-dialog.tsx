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
import { FieldGroup, FieldSet } from "@/components/ui/field";
import { FormTextField } from "@/components/form-text-field";
import { useAuthClient, type User } from "@/components/auth-provider";
import { useEntityForm } from "@/hooks/use-entity-form";
import { toOutcome } from "@/lib/apply-write-outcome";

const RETRACTABLE_FIELDS = ["newPassword"] as const;
const INITIAL_DATA = { newPassword: "" };

type ChangePasswordDialogProps = {
  user: Pick<User, "id" | "email" | "name">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
};

export function ChangePasswordDialog({
  user,
  open,
  onOpenChange,
  onSuccess,
}: ChangePasswordDialogProps) {
  const authClient = useAuthClient();

  const {
    formData,
    setFormData,
    validationErrors,
    setValidationErrors,
    isSubmitting,
    toFieldChange,
    submit,
  } = useEntityForm<typeof INITIAL_DATA>({
    initialData: INITIAL_DATA,
    guardUnsavedChanges: false,
    retractableFields: RETRACTABLE_FIELDS,
    // why: an admin auth-client call, not a REST write; the server owns the length rule
    write: async ({ newPassword }) => {
      const { error } = await authClient.admin.setUserPassword({
        userId: user.id,
        newPassword,
      });
      if (error?.status === 400) {
        const message = error.message || "Failed to change password";
        return {
          outcome: "invalid",
          message,
          fieldErrors: { newPassword: message },
        };
      }
      return toOutcome(error, "Failed to change password");
    },
    successMessage: () => `Password changed successfully for ${user.name}`,
    // why: the dialog's field errors are already in view
    invalidMessage: null,
    onSuccess: () => {
      setFormData(INITIAL_DATA);
      onSuccess();
    },
  });
  const newPassword = formData.newPassword;
  const validationError = validationErrors.newPassword;

  const handleOpenChange = (open: boolean) => {
    if (!open && isSubmitting) return;
    if (!open) {
      setFormData(INITIAL_DATA);
      setValidationErrors({});
    }
    onOpenChange(open);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        onPointerDownOutside={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        showCloseButton={!isSubmitting}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (newPassword && !isSubmitting) void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>
              Set a new password for {user.name} ({user.email}).
            </DialogDescription>
          </DialogHeader>

          <FieldSet>
            <FieldGroup>
              <FormTextField
                label="New password"
                name="newPassword"
                value={newPassword}
                onChange={toFieldChange("newPassword")}
                disabled={isSubmitting}
                error={validationError}
                placeholder="Enter new password"
                autoComplete="new-password"
                revealable
                revealLabel="new password"
              />
            </FieldGroup>
          </FieldSet>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || !newPassword}>
              {isSubmitting ? "Changing..." : "Change password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
