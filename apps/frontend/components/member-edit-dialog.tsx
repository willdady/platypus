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
import { SelectItem } from "@/components/ui/select";
import { FieldGroup, FieldSet } from "@/components/ui/field";
import { FormSelectField } from "@/components/form-select-field";
import { type OrgMemberListItem } from "@platypus/schemas";
import { type Serialized } from "@/lib/api-write";
import { useEntityForm } from "@/hooks/use-entity-form";

type MemberEditDialogProps = {
  orgId: string;
  member: Serialized<OrgMemberListItem>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
};

export function MemberEditDialog({
  orgId,
  member,
  open,
  onOpenChange,
  onSuccess,
}: MemberEditDialogProps) {
  const { formData, setField, validationErrors, isSubmitting, submit } =
    useEntityForm({
      initialData: { role: member.role },
      guardUnsavedChanges: false,
      entity: "members",
      scope: { orgId },
      id: member.id,
      buildPayload: (data) => data,
      invalidMessage: null,
      conflictField: null,
      successMessage: "Org role updated",
      onSuccess,
    });
  const role = formData.role;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isSubmitting) return;
        onOpenChange(next);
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
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (role !== member.role && !isSubmitting) void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit org role</DialogTitle>
            <DialogDescription>
              Change the organization-level role for {member.user.name}.
            </DialogDescription>
          </DialogHeader>

          <FieldSet>
            <FieldGroup>
              <FormSelectField
                label="Org role"
                name="role"
                value={role}
                onValueChange={(value) => setField("role", value)}
                error={validationErrors.role}
                disabled={isSubmitting}
              >
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="member">Member</SelectItem>
              </FormSelectField>
            </FieldGroup>
          </FieldSet>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || role === member.role}
            >
              {isSubmitting ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
