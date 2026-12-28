"use client";

import { useState } from "react";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useEntityForm } from "@/hooks/use-entity-form";
import { useAuth, useAuthClient } from "@/components/auth-provider";
import { toOutcome } from "@/lib/apply-write-outcome";
import { Button } from "@/components/ui/button";
import { FormTextField } from "@/components/form-text-field";
import { Label } from "@/components/ui/label";
import { TimezoneCombobox } from "@/components/timezone-combobox";
import { IconAction } from "@/components/icon-action";
import { useIsHydrating } from "@/hooks/use-is-hydrating";
import { getBrowserTimezone } from "@/lib/timezones";
import { Pencil } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { CONTEXT_MAX_LENGTH, type Context } from "@platypus/schemas";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { useScopedList } from "@/hooks/use-scoped-list";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";

const GLOBAL_CONTEXT_HELP =
  "Your global context applies across all workspaces and sessions. Use it to provide personal information, preferences, or instructions that should always be available to the AI.";

function UserSettingsPage() {
  const { user } = useAuth();
  const authClient = useAuthClient();
  const [isEditing, setIsEditing] = useState(false);

  const savedTimezone = user?.timezone ?? null;
  const isHydrating = useIsHydrating();
  const detectedTimezone = isHydrating ? "UTC" : getBrowserTimezone();

  const nameForm = useEntityForm<{ name: string }>({
    initialData: { name: user?.name || "" },
    check: (data) =>
      data.name.trim() ? undefined : { name: "Name cannot be empty" },
    write: async ({ name }) =>
      toOutcome(
        (await authClient.updateUser({ name: name.trim() })).error,
        "Failed to update name",
      ),
    successMessage: "Name updated successfully",
    onSuccess: () => setIsEditing(false),
  });
  const name = nameForm.formData.name;
  const setName = (value: string) => nameForm.setField("name", value);

  const timezoneForm = useEntityForm<{ timezone: string | null }>({
    initialData: { timezone: savedTimezone },
    write: async ({ timezone }) =>
      toOutcome(
        (await authClient.updateUser({ timezone })).error,
        "Failed to update timezone",
      ),
    successMessage: "Timezone updated successfully",
  });
  const timezone = timezoneForm.formData.timezone;
  const setTimezone = (value: string | null) =>
    timezoneForm.setField("timezone", value);

  useResetOnChange(user?.name, () => {
    if (user?.name) {
      nameForm.seedFormData({ name: user.name });
    }
  });

  useResetOnChange(savedTimezone, () =>
    timezoneForm.seedFormData({ timezone: savedTimezone }),
  );

  const {
    data: contextData,
    results: contexts,
    error: contextError,
    isLoading: isContextLoading,
    mutate: mutateContext,
  } = useScopedList<Context>("users/me/contexts", {});
  const isContextLoaded = contextData !== undefined;
  const globalContext = contexts[0];

  const {
    formData: contextFormData,
    setField: setContextField,
    seedFormData: seedContextFormData,
    validationErrors: contextValidationErrors,
    isSubmitting: isSavingContext,
    submit: submitContext,
  } = useEntityForm<{ content: string }>({
    initialData: { content: "" },
    entity: "users/me/contexts",
    scope: {},
    id: globalContext?.id,
    buildPayload: (data) => data,
    conflictField: null,
    invalidMessage: null,
    successMessage: "Global context saved",
  });

  useResetOnChange(
    isContextLoaded ? (globalContext?.id ?? null) : undefined,
    () => seedContextFormData({ content: globalContext?.content || "" }),
  );

  if (!user) return null;

  const isLoading = nameForm.isSubmitting;
  const isSavingTimezone = timezoneForm.isSubmitting;

  return (
    <div>
      <PageHeader title="Profile Settings" />
      <div className="grid grid-cols-1 gap-6 mb-4 max-w-md">
        <div className="flex flex-col gap-2">
          {isEditing ? (
            <form
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void nameForm.submit();
              }}
            >
              <FormTextField
                label="Name"
                name="name"
                value={name}
                onChange={setName}
                disabled={isLoading}
                error={nameForm.validationErrors.name}
                initialFocus
              />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={isLoading || name.trim() === user.name}
                >
                  {isLoading ? "Saving..." : "Save"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsEditing(false);
                    setName(user.name);
                  }}
                  disabled={isLoading}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Name</p>
              <div className="flex items-center justify-between group">
                <p className="font-medium">{user.name}</p>
                <IconAction
                  label="Edit name"
                  onClick={() => setIsEditing(true)}
                >
                  <Pencil />
                </IconAction>
              </div>
            </>
          )}
        </div>
        <div>
          <p className="text-sm text-muted-foreground mb-1">Email</p>
          <p className="font-medium">{user.email}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="timezone" className="text-sm text-muted-foreground">
            Timezone
          </Label>
          <TimezoneCombobox
            id="timezone"
            value={timezone}
            onChange={setTimezone}
            disabled={isSavingTimezone}
          />
          <p className="text-sm text-muted-foreground">
            Agents use this to read times like &apos;tomorrow at 9&apos;. If
            it&apos;s not set, Agents aren&apos;t told your timezone.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => setTimezone(detectedTimezone)}
              disabled={isSavingTimezone}
            >
              Use detected ({detectedTimezone})
            </Button>
            <Button
              variant="ghost"
              aria-label="Clear timezone"
              onClick={() => setTimezone(null)}
              disabled={isSavingTimezone || timezone === null}
            >
              Clear
            </Button>
            <Button
              aria-label="Save timezone"
              onClick={() => timezoneForm.submit()}
              disabled={isSavingTimezone || timezone === savedTimezone}
            >
              {isSavingTimezone ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label
            htmlFor="global-context"
            className="text-sm text-muted-foreground"
          >
            Global context
          </Label>
          {isContextLoaded ? (
            <ExpandableTextarea
              id="global-context"
              label=""
              aria-label="Global context"
              placeholder="Enter context about yourself, your preferences, or general instructions..."
              value={contextFormData.content}
              onChange={(e) => setContextField("content", e.target.value)}
              disabled={isSavingContext}
              error={contextValidationErrors.content}
              description={GLOBAL_CONTEXT_HELP}
              className="!font-mono"
              maxLength={CONTEXT_MAX_LENGTH}
            />
          ) : isContextLoading || !contextError ? (
            <LoadingRegion label="Loading global context">
              <Skeleton className="h-16 w-full" />
              <div className="flex justify-end mt-1">
                <Skeleton className="h-4 w-14" />
              </div>
            </LoadingRegion>
          ) : (
            <ListError
              error={contextError}
              subject="global context"
              onRetry={() => void mutateContext()}
            />
          )}
          {!isContextLoaded && (
            <p className="text-sm text-muted-foreground">
              {GLOBAL_CONTEXT_HELP}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              aria-label="Save global context"
              onClick={() => void submitContext()}
              disabled={!isContextLoaded || isSavingContext}
            >
              {isSavingContext ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default UserSettingsPage;
