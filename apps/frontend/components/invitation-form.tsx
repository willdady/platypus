"use client";

import {
  Field,
  FieldGroup,
  FieldSet,
  FieldError,
  FieldDescription,
  FieldTitle,
} from "@/components/ui/field";
import { FormTextField } from "@/components/form-text-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/icon-action";
import { ListError, ListState } from "@/components/list-state";
import { SwitchGridSkeleton } from "@/components/form-skeleton";
import Link from "next/link";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useEntityForm } from "@/hooks/use-entity-form";
import type { Blueprint, Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { orgRoutes } from "@/lib/routes";
import { toggleInList } from "@/lib/toggle-in-list";

type InvitationFormProps = {
  orgId: string;
  onSuccess?: (invitation: Serialized<Invitation>) => void;
};

const RETRACTABLE_FIELDS = ["email", "workspaceName", "blueprintIds"] as const;

const INITIAL_DATA = {
  email: "",
  workspaceName: "",
  blueprintIds: [] as string[],
};

export function InvitationForm({ orgId, onSuccess }: InvitationFormProps) {
  const {
    formData,
    setFormData,
    seedFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    toFieldChange,
    clearErrors,
    submit,
  } = useEntityForm<typeof INITIAL_DATA, Invitation>({
    initialData: INITIAL_DATA,
    entity: "invitations",
    scope: { orgId },
    retractableFields: RETRACTABLE_FIELDS,
    buildPayload: (data) => ({
      email: data.email,
      ...(data.workspaceName.trim()
        ? { workspaceName: data.workspaceName.trim() }
        : {}),
      ...(data.blueprintIds.length ? { blueprintIds: data.blueprintIds } : {}),
    }),
    conflictField: "email",
    successMessage: "Invitation created",
    onSuccess: (invitation) => {
      seedFormData(INITIAL_DATA);
      onSuccess?.(invitation);
    },
  });

  const {
    data: blueprintsData,
    results: blueprints,
    error: blueprintsError,
    isLoading: blueprintsLoading,
    mutate: mutateBlueprints,
  } = useScopedList<Blueprint>("blueprints", { orgId });
  const blueprintsById = new Map(blueprints.map((b) => [b.id, b]));
  const blueprintsFailed = Boolean(blueprintsError && !blueprintsData);

  const toggleBlueprint = (id: string, on: boolean) => {
    clearErrors("blueprintIds");
    setFormData((prev) => ({
      ...prev,
      blueprintIds: toggleInList(prev.blueprintIds, id, on),
    }));
  };

  const moveBlueprint = (index: number, delta: number) => {
    setFormData((prev) => {
      const next = [...prev.blueprintIds];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, blueprintIds: next };
    });
  };

  const { blueprintIds } = formData;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4 border p-4 rounded-lg bg-muted/30"
    >
      <h2 className="font-semibold">Invite user to Organization</h2>
      <FieldSet>
        <FieldGroup className="gap-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormTextField
              label="Email"
              name="email"
              type="email"
              placeholder="user@example.com"
              value={formData.email}
              onChange={toFieldChange("email")}
              disabled={isSubmitting}
              error={validationErrors.email}
              initialFocus
              required
            />

            <FormTextField
              label="Workspace name"
              name="workspaceName"
              placeholder="Defaults to the member's name"
              value={formData.workspaceName}
              onChange={toFieldChange("workspaceName")}
              disabled={isSubmitting}
              error={validationErrors.workspaceName}
            />
          </div>

          <Field
            aria-labelledby="invitation-blueprints-label"
            aria-describedby={
              validationErrors.blueprintIds
                ? "invitation-blueprints-description invitation-blueprints-error"
                : "invitation-blueprints-description"
            }
            data-invalid={!!validationErrors.blueprintIds}
          >
            <FieldTitle id="invitation-blueprints-label">
              Blueprints (optional)
            </FieldTitle>
            <FieldDescription id="invitation-blueprints-description">
              One or more Blueprints for the member&apos;s new Workspace.
              Applied top to bottom; the last one wins on conflicts.
            </FieldDescription>

            {blueprintsLoading ? (
              <div className="mt-2">
                <SwitchGridSkeleton rows={2} />
              </div>
            ) : blueprintsFailed ? (
              <div className="mt-2">
                <ListError
                  error={blueprintsError}
                  subject="blueprints"
                  onRetry={() => void mutateBlueprints()}
                />
              </div>
            ) : blueprints.length === 0 ? (
              <ListState
                variant="empty"
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href={orgRoutes(orgId).settings.createBlueprint}>
                      Create one
                    </Link>
                  </Button>
                }
              >
                No blueprints in this organization yet.
              </ListState>
            ) : (
              <>
                <FieldGroup className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
                  {blueprints.map((bp) => {
                    const checked = blueprintIds.includes(bp.id);
                    return (
                      <FormSwitchField
                        key={bp.id}
                        name={`bp-${bp.id}`}
                        label={bp.name}
                        description={bp.description}
                        descriptionClassName="line-clamp-1"
                        checked={checked}
                        onCheckedChange={(on) => toggleBlueprint(bp.id, on)}
                        disabled={isSubmitting}
                      />
                    );
                  })}
                </FieldGroup>

                {blueprintIds.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs font-medium text-muted-foreground mb-2">
                      Application order
                    </p>
                    <ol className="flex flex-col gap-2">
                      {blueprintIds.map((id, index) => {
                        const blueprintName =
                          blueprintsById.get(id)?.name ?? id;
                        return (
                          <li
                            key={id}
                            className="flex items-center gap-2 rounded-md border bg-background px-3 py-2"
                          >
                            <span className="text-xs text-muted-foreground w-4">
                              {index + 1}.
                            </span>
                            <span className="flex-1 text-sm">
                              {blueprintName}
                            </span>
                            <IconAction
                              label={`Move ${blueprintName} earlier`}
                              tooltip="Move earlier"
                              size="icon-xs"
                              disabled={isSubmitting || index === 0}
                              onClick={() => moveBlueprint(index, -1)}
                            >
                              <ArrowUp />
                            </IconAction>
                            <IconAction
                              label={`Move ${blueprintName} later`}
                              tooltip="Move later"
                              size="icon-xs"
                              disabled={
                                isSubmitting ||
                                index === blueprintIds.length - 1
                              }
                              onClick={() => moveBlueprint(index, 1)}
                            >
                              <ArrowDown />
                            </IconAction>
                            <IconAction
                              label={`Remove ${blueprintName}`}
                              tooltip="Remove"
                              size="icon-xs"
                              disabled={isSubmitting}
                              onClick={() => toggleBlueprint(id, false)}
                            >
                              <X />
                            </IconAction>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                )}
              </>
            )}

            {validationErrors.blueprintIds && (
              <FieldError id="invitation-blueprints-error">
                {validationErrors.blueprintIds}
              </FieldError>
            )}
          </Field>
        </FieldGroup>
      </FieldSet>
      <Button
        type="submit"
        disabled={isSubmitting || !canSubmit}
        className="w-full md:w-auto mt-2 self-start"
      >
        {isSubmitting ? "Creating..." : "Create invitation"}
      </Button>
    </form>
  );
}
