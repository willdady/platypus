"use client";

import { Button } from "@/components/ui/button";
import { CONTEXT_MAX_LENGTH, type Context } from "@platypus/schemas";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { Globe, FolderClosed } from "lucide-react";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useEntityForm } from "@/hooks/use-entity-form";
import { ContextsList } from "@/components/contexts-list";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { SettingsSectionHeading } from "@/components/settings-section-heading";

type ContextWithWorkspaceName = {
  workspaceName?: string | null;
} & Context;

function ContextsPage() {
  const {
    data,
    results: contexts,
    error,
    isLoading,
    mutate,
  } = useScopedList<ContextWithWorkspaceName>("users/me/contexts", {});
  const isLoaded = data !== undefined;

  const globalCtx = contexts.find((c) => !c.workspaceId);

  const {
    formData,
    setField,
    seedFormData,
    validationErrors,
    isSubmitting,
    submit,
  } = useEntityForm({
    initialData: { content: globalCtx?.content || "" },
    entity: "users/me/contexts",
    scope: {},
    id: globalCtx?.id,
    buildPayload: (data) =>
      globalCtx?.id ? data : { ...data, workspaceId: null },
    conflictField: null,
    invalidMessage: null,
    successMessage: "Global context saved",
  });

  useResetOnChange(isLoaded ? (globalCtx?.id ?? null) : undefined, () =>
    seedFormData({ content: globalCtx?.content || "" }),
  );

  return (
    <div>
      <PageHeader title="Contexts" />

      <div className="flex flex-col gap-8">
        <div>
          <div className="mb-4">
            <SettingsSectionHeading className="flex items-center gap-2">
              <Globe className="size-5" />
              Global Context
            </SettingsSectionHeading>
            <p className="text-sm text-muted-foreground">
              Your global context applies across all workspaces and sessions.
              Use it to provide personal information, preferences, or
              instructions that should always be available to the AI.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <div className="border rounded-lg p-4 bg-muted/30">
              <div className="flex flex-col gap-3">
                {isLoaded ? (
                  <ExpandableTextarea
                    id="global-context-edit"
                    label=""
                    aria-label="Global context"
                    placeholder="Enter context about yourself, your preferences, or general instructions..."
                    value={formData.content}
                    onChange={(e) => setField("content", e.target.value)}
                    disabled={isSubmitting}
                    error={validationErrors.content}
                    className="!font-mono"
                    maxLength={CONTEXT_MAX_LENGTH}
                  />
                ) : isLoading || !error ? (
                  <LoadingRegion label="Loading global context">
                    <Skeleton className="h-16 w-full" />
                    <div className="flex justify-end mt-1">
                      <Skeleton className="h-4 w-14" />
                    </div>
                  </LoadingRegion>
                ) : (
                  <ListError
                    error={error}
                    subject="global context"
                    onRetry={() => void mutate()}
                  />
                )}
                <div className="flex items-center justify-between">
                  <Button
                    onClick={() => void submit()}
                    disabled={!isLoaded || isSubmitting}
                  >
                    {isSubmitting ? "Saving..." : "Save"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-4">
            <SettingsSectionHeading className="flex items-center gap-2">
              <FolderClosed className="size-5" />
              Workspace Contexts
            </SettingsSectionHeading>
            <p className="text-sm text-muted-foreground">
              Similar to global context, workspace context is specific to a
              single workspace. Use them to provide information about yourself
              which should only apply when working in that workspace.
            </p>
          </div>
          <ContextsList />
        </div>
      </div>
    </div>
  );
}

export default ContextsPage;
