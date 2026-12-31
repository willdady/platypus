"use client";

import { use, useState } from "react";
import Link from "next/link";
import { Brain, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  USER_FACT_TEXT_MAX_LENGTH,
  type UserFact,
} from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { EmptyCard } from "@/components/empty-card";
import { FormTextareaField } from "@/components/form-textarea-field";
import { ListError } from "@/components/list-state";
import {
  ButtonSkeleton,
  IconButtonSkeleton,
  LoadingRegion,
  SkeletonLine,
} from "@/components/list-skeletons";
import { PageHeader } from "@/components/page-header";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { useConfirmFlow, useDeleteFlow } from "@/hooks/use-delete-flow";
import { useEntityForm } from "@/hooks/use-entity-form";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  matchesUrlKey,
  scopedUrl,
  writeAt,
  writeEntity,
  type Serialized,
} from "@/lib/api-write";
import { formatDateTime } from "@/lib/format-date";
import { formatRelativeTime } from "@/lib/relative-time";
import { workspaceRoutes } from "@/lib/routes";

function authorLabel(author: UserFact["author"], isOwner: boolean): string {
  if (author === "job") return "Learned automatically from a session";
  if (author === "agent")
    return isOwner
      ? "You asked an agent to remember this"
      : "The Workspace Owner asked an agent to remember this";
  return isOwner ? "Written by you" : "Written by the Workspace Owner";
}

function FactDialog({
  scope,
  fact,
  open,
  onOpenChange,
}: {
  scope: { orgId: string; workspaceId: string };
  fact: Serialized<UserFact> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const backendUrl = useBackendUrl();
  const isEdit = fact !== null;
  const { formData, setField, validationErrors, isSubmitting, submit } =
    useEntityForm<{ text: string }>({
      initialData: { text: fact?.text ?? "" },
      guardUnsavedChanges: false,
      write: (data) =>
        writeEntity(backendUrl, "user-facts", scope, {
          ...(fact ? { id: fact.id } : {}),
          data: { text: data.text },
        }),
      conflictField: null,
      invalidMessage: null,
      successMessage: isEdit ? "Fact updated" : "Fact added",
      onSuccess: () => onOpenChange(false),
    });

  const canSave = formData.text.trim().length > 0 && !isSubmitting;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="grid-cols-1 max-h-[90vh] overflow-y-auto"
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
          className="min-w-0"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{isEdit ? "Edit fact" : "Add fact"}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? "Changing a fact makes you its author."
                : "Add one short statement about you or your ongoing work. Facts are also learned from your Sessions."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-4">
            <FormTextareaField
              label="Fact"
              name="text"
              value={formData.text}
              onChange={(value) => setField("text", value)}
              placeholder="Write a short fact about you or your work"
              rows={3}
              maxLength={USER_FACT_TEXT_MAX_LENGTH}
              disabled={isSubmitting}
              error={validationErrors.text}
              description={`${formData.text.length} of ${USER_FACT_TEXT_MAX_LENGTH} characters`}
              textareaClassName="min-h-24 max-h-60 w-full min-w-0 overflow-y-auto resize-none [field-sizing:fixed] [overflow-wrap:anywhere]"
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
              {isSubmitting
                ? isEdit
                  ? "Saving..."
                  : "Adding..."
                : isEdit
                  ? "Save"
                  : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MemoryPage({
  orgId,
  workspaceId,
}: {
  orgId: string;
  workspaceId: string;
}) {
  const scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);
  const { ownsWorkspace } = useAuth();
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const canManage = ownsWorkspace === true;
  const { data: workspace } = useWorkspace(orgId, workspaceId);

  const {
    data,
    results: facts,
    error,
    isLoading,
    mutate,
  } = useScopedList<UserFact>("user-facts", scope);
  const [editor, setEditor] = useState<Serialized<UserFact> | "new" | null>(
    null,
  );

  const deleteFlow = useDeleteFlow<Serialized<UserFact>>({
    mutate,
    delete: (fact, backendUrl) =>
      writeEntity(backendUrl, "user-facts", scope, { id: fact.id }),
  });

  const deleteAllFlow = useConfirmFlow<true>({
    delete: (_target, backendUrl) =>
      writeAt(scopedUrl(backendUrl, "memory", scope), { method: "DELETE" }),
    mutate,
    onSuccess: () => {
      toast.success("Memory deleted");
      void mutateCache((key) =>
        matchesUrlKey(key, scopedUrl(backendUrl, "sessions", scope)),
      );
    },
  });

  const hasRows = facts.length > 0;
  const atLimit = facts.length >= USER_FACT_MAX_PER_WORKSPACE;
  const memoryOff = !!workspace && !workspace.memoryExtractionProviderId;
  const addButton = canManage ? (
    <Button
      type="button"
      variant={hasRows ? "outline" : "default"}
      onClick={() => setEditor("new")}
      disabled={atLimit}
    >
      <Plus /> Add fact
    </Button>
  ) : undefined;
  // why: also beside the empty card, since recaps can exist with no facts
  const deleteAllButton = canManage ? (
    <Button
      type="button"
      variant="outline"
      onClick={() => deleteAllFlow.request(true)}
    >
      <Trash2 /> Delete all
    </Button>
  ) : undefined;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <PageHeader
        title="Memory"
        icon={<Brain />}
        description="Short facts about you and your ongoing work, learned from your Sessions or added here."
      />

      <div className="flex flex-col gap-4">
        {memoryOff && (
          <Alert variant="warning">
            <Brain />
            <AlertTitle>Memory is off</AlertTitle>
            <AlertDescription>
              This Workspace has no Memory extraction Provider, so nothing new
              is remembered. Stored facts still show here.{" "}
              <Link href={routes.settings.root} className="underline">
                Workspace settings
              </Link>
            </AlertDescription>
          </Alert>
        )}

        <div className="flex items-center justify-between gap-4">
          {data ? (
            <p className="text-sm text-muted-foreground">
              {facts.length} of {USER_FACT_MAX_PER_WORKSPACE}
            </p>
          ) : (
            isLoading && <SkeletonLine className="w-16" />
          )}
          <div className="ml-auto flex items-center gap-2">
            {deleteAllButton}
            {isLoading && !data && canManage && (
              <ButtonSkeleton className="w-28" />
            )}
            {hasRows && addButton}
          </div>
        </div>

        {atLimit && canManage && (
          <Alert variant="warning">
            <AlertDescription>
              This Workspace already has {USER_FACT_MAX_PER_WORKSPACE} facts.
              Delete a fact before adding another.
            </AlertDescription>
          </Alert>
        )}

        {isLoading && !data ? (
          <LoadingRegion label="Loading facts">
            <ul className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <li key={i}>
                  <Item variant="outline">
                    <ItemContent>
                      <SkeletonLine className="w-64 max-w-full" />
                      <SkeletonLine lineClassName="h-4" className="h-3 w-48" />
                    </ItemContent>
                    {canManage && (
                      <ItemActions>
                        <IconButtonSkeleton />
                      </ItemActions>
                    )}
                  </Item>
                </li>
              ))}
            </ul>
          </LoadingRegion>
        ) : error && !data ? (
          <ListError
            error={error}
            subject="facts"
            onRetry={() => void mutate()}
          />
        ) : !hasRows ? (
          <EmptyCard
            icon={<Brain />}
            title="No facts yet"
            description={
              canManage
                ? "Facts are learned from your Sessions, or you can add one yourself."
                : "Facts are learned from the Workspace Owner's Sessions. Only the Workspace Owner can add one."
            }
            action={addButton}
          />
        ) : (
          <ul aria-label="Facts" className="flex flex-col gap-2">
            {facts.map((fact) => (
              <li key={fact.id}>
                <Item variant="outline">
                  <ItemContent>
                    <p className="whitespace-pre-wrap break-words">
                      {fact.text}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span>{authorLabel(fact.author, ownsWorkspace)}</span>
                      <span aria-hidden="true">·</span>
                      <time
                        dateTime={fact.updatedAt}
                        title={formatDateTime(fact.updatedAt)}
                      >
                        Updated {formatRelativeTime(fact.updatedAt)}
                      </time>
                      {fact.agentSessionId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <Link
                            href={routes.sessions.detail(fact.agentSessionId)}
                            className="underline"
                          >
                            View session
                          </Link>
                        </>
                      )}
                    </div>
                  </ItemContent>
                  {canManage && (
                    <ItemActions>
                      <RowActionsMenu
                        name={fact.text}
                        edit={{ onSelect: () => setEditor(fact) }}
                        remove={{ onSelect: () => deleteFlow.request(fact) }}
                      />
                    </ItemActions>
                  )}
                </Item>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editor !== null && (
        <FactDialog
          key={editor === "new" ? "new" : editor.id}
          scope={scope}
          fact={editor === "new" ? null : editor}
          open
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
        />
      )}

      <DeleteConfirmDialog
        noun="fact"
        name={deleteFlow.target?.text}
        consequence="New sessions won't include it, but a session you're already using keeps it until that session has been quiet for an hour."
        {...deleteFlow.dialogProps}
      />

      <ConfirmDialog
        {...deleteAllFlow.dialogProps}
        title="Delete all memory?"
        description="This deletes every User fact and session recap in this workspace. Your sessions stay, but agents won't remember anything said before now. Every existing session is affected: its prompt cache is reset, so its next reply may be slower and cost more. This can't be undone."
        confirmPhrase="Delete all memory"
        confirmLabel="Delete all"
        loadingLabel="Deleting..."
        confirmVariant="destructive"
      />
    </div>
  );
}

export default function MemoryRoutePage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string }>;
}) {
  const { orgId, workspaceId } = use(params);
  return <MemoryPage orgId={orgId} workspaceId={workspaceId} />;
}
