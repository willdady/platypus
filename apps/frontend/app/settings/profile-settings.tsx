"use client";

import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useEntityForm } from "@/hooks/use-entity-form";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useIsHydrating } from "@/hooks/use-is-hydrating";
import {
  useAuth,
  useAuthClient,
  useBackendUrl,
} from "@/components/auth-provider";
import { writeEntity } from "@/lib/api-write";
import { toOutcome } from "@/lib/apply-write-outcome";
import { getBrowserTimezone } from "@/lib/timezones";
import { CONTEXT_MAX_LENGTH, type Context } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { FormTextField } from "@/components/form-text-field";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { PageHeader } from "@/components/page-header";
import { TimezoneCombobox } from "@/components/timezone-combobox";

const GLOBAL_CONTEXT_HELP =
  "Your global context applies across all workspaces and sessions. Use it to provide personal information, preferences, or instructions that should always be available to the AI.";

type ProfileForm = { name: string; timezone: string | null; content: string };

function UserSettingsPage() {
  const { user } = useAuth();
  const authClient = useAuthClient();
  const backendUrl = useBackendUrl();
  const isHydrating = useIsHydrating();
  const detectedTimezone = isHydrating ? "UTC" : getBrowserTimezone();

  const savedName = user?.name ?? "";
  const savedTimezone = user?.timezone ?? null;

  const {
    data: contextData,
    results: contexts,
    error: contextError,
    isLoading: isContextLoading,
    mutate: mutateContext,
  } = useScopedList<Context>("users/me/contexts", {});
  const isContextLoaded = contextData !== undefined;
  const globalContext = contexts[0];
  const savedContent = globalContext?.content ?? "";

  const {
    formData,
    setField,
    toFieldChange,
    seedFormData,
    validationErrors,
    isSubmitting,
    submit,
  } = useEntityForm<ProfileForm>({
    initialData: { name: savedName, timezone: savedTimezone, content: "" },
    check: (data) =>
      data.name.trim() ? undefined : { name: "Name cannot be empty" },
    write: async ({ name, timezone, content }) => {
      if (isContextLoaded && content !== savedContent) {
        const result = await writeEntity(
          backendUrl,
          "users/me/contexts",
          {},
          {
            id: globalContext?.id,
            data: { content },
          },
        );
        if (result.outcome !== "success") return result;
        // why: if the profile save below fails, a retry must see this context as saved
        await mutateContext();
      }
      const changes = {
        ...(name.trim() !== savedName && { name: name.trim() }),
        ...(timezone !== savedTimezone && { timezone }),
      };
      const { error } =
        Object.keys(changes).length > 0
          ? await authClient.updateUser(changes)
          : { error: null };
      return toOutcome(error, "Failed to update profile");
    },
    conflictField: null,
    successMessage: "Profile updated",
  });

  useResetOnChange(savedName, () =>
    seedFormData((prev) => ({ ...prev, name: savedName })),
  );
  useResetOnChange(savedTimezone, () =>
    seedFormData((prev) => ({ ...prev, timezone: savedTimezone })),
  );
  useResetOnChange(
    isContextLoaded ? (globalContext?.id ?? null) : undefined,
    () => seedFormData((prev) => ({ ...prev, content: savedContent })),
  );

  if (!user) return null;

  return (
    <div>
      <PageHeader title="Profile Settings" />
      <form
        noValidate
        className="grid grid-cols-1 gap-6 mb-4 max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormTextField
          label="Name"
          name="name"
          value={formData.name}
          onChange={toFieldChange("name")}
          disabled={isSubmitting}
          error={validationErrors.name}
        />
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium leading-none">Email</p>
          <p className="text-sm text-muted-foreground">{user.email}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="timezone">Timezone</Label>
          <TimezoneCombobox
            id="timezone"
            value={formData.timezone}
            onChange={toFieldChange("timezone")}
            disabled={isSubmitting}
          />
          <p className="text-sm text-muted-foreground">
            Agents use this to read times like &apos;tomorrow at 9&apos;. If
            it&apos;s not set, Agents aren&apos;t told your timezone.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setField("timezone", detectedTimezone)}
              disabled={isSubmitting}
            >
              Use detected ({detectedTimezone})
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-label="Clear timezone"
              onClick={() => setField("timezone", null)}
              disabled={isSubmitting || formData.timezone === null}
            >
              Clear
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="global-context">Global context</Label>
          {isContextLoaded ? (
            <ExpandableTextarea
              id="global-context"
              aria-label="Global context"
              placeholder="Enter context about yourself, your preferences, or general instructions..."
              value={formData.content}
              onChange={(e) => setField("content", e.target.value)}
              disabled={isSubmitting}
              error={validationErrors.content}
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
        </div>
        <FormFooterButtons
          type="submit"
          submitText="Save"
          pending={isSubmitting}
        />
      </form>
    </div>
  );
}

export default UserSettingsPage;
