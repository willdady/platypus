"use client";

import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { nanoid } from "nanoid";
import { Trash2, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { FormTextField } from "@/components/form-text-field";
import { FormTextareaField } from "@/components/form-textarea-field";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/icon-action";
import { FieldTitle, FieldError } from "@/components/ui/field";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { DetailFormState } from "@/components/detail-form-state";
import {
  FieldSkeleton,
  FooterSkeleton,
  LabelSkeleton,
} from "@/components/form-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackendUrl } from "@/components/auth-provider";
import { scopedUrl } from "@/lib/api-write";
import { useEntityForm } from "@/hooks/use-entity-form";
import {
  KANBAN_LABEL_COLORS,
  type KanbanBoard,
  type KanbanLabel,
} from "@platypus/schemas";
import { workspaceRoutes } from "@/lib/routes";

const DEFAULT_COLOR = KANBAN_LABEL_COLORS[5].value;

const RETRACTABLE_FIELDS = ["name", "description", "labels"] as const;

type BoardFormData = {
  name: string;
  description: string;
  labels: KanbanLabel[];
};

export function KanbanBoardForm({
  orgId,
  workspaceId,
  boardId,
  onDelete,
  isDeleting,
}: {
  orgId: string;
  workspaceId: string;
  boardId?: string;
  onDelete?: () => void;
  isDeleting?: boolean;
}) {
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const { mutate } = useSWRConfig();

  const isEditing = !!boardId;
  const scope = { orgId, workspaceId };
  const stateUrl = (id: string) =>
    scopedUrl(backendUrl, `boards/${id}/state`, scope);

  const {
    loadState,
    formData,
    setFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    toFieldChange,
    clearErrors,
    submit,
  } = useEntityForm<BoardFormData, { id: string }, KanbanBoard>({
    initialData: { name: "", description: "", labels: [] },
    entity: "boards",
    scope,
    id: boardId,
    fromRecord: (board) => ({
      name: board.name,
      description: board.description ?? "",
      labels: board.labels ?? [],
    }),
    retractableFields: RETRACTABLE_FIELDS,
    buildPayload: (data) => ({
      name: data.name,
      description: data.description || null,
      labels: data.labels,
    }),
    successMessage: () => (isEditing ? "Board updated" : "Board created"),
    onSuccess: async (data) => {
      if (isEditing) {
        // why: the board view reads labels from the state URL, so an edit must revalidate it
        await mutate(stateUrl(data.id));
        return;
      }
      await mutate(stateUrl(data.id), { board: data, columns: [] }, false);
      router.push(workspaceRoutes(orgId, workspaceId).boards.detail(data.id));
    },
  });

  const { labels } = formData;

  const updateLabels = (
    update: (labels: BoardFormData["labels"]) => BoardFormData["labels"],
  ) => {
    clearErrors("labels");
    setFormData((prev) => ({ ...prev, labels: update(prev.labels) }));
  };

  const handleAddLabel = () => {
    updateLabels((prev) => [
      ...prev,
      { id: nanoid(), name: "", color: DEFAULT_COLOR },
    ]);
  };

  const handleLabelNameChange = (id: string, value: string) => {
    updateLabels((prev) =>
      prev.map((l) => (l.id === id ? { ...l, name: value } : l)),
    );
  };

  const handleLabelColorChange = (id: string, color: string) => {
    updateLabels((prev) =>
      prev.map((l) => (l.id === id ? { ...l, color } : l)),
    );
  };

  const handleDeleteLabel = (id: string) => {
    updateLabels((prev) => prev.filter((l) => l.id !== id));
  };

  return (
    <DetailFormState
      {...loadState}
      subject="board"
      skeleton={
        <div className="flex flex-col gap-4">
          <FieldSkeleton />
          <FieldSkeleton boxClassName="h-16" />
          <div className="flex flex-col gap-2">
            <LabelSkeleton className="w-14" />
            <Skeleton className="mt-1 h-8 w-28" />
          </div>
          <FooterSkeleton buttons={isEditing && onDelete ? 2 : 1} />
        </div>
      }
      backHref={workspaceRoutes(orgId, workspaceId).boards.root}
      backLabel="Back to Boards"
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <FormTextField
          label="Name"
          name="name"
          value={formData.name}
          onChange={toFieldChange("name")}
          placeholder="Board name"
          disabled={isSubmitting}
          required
          initialFocus={!isEditing}
          error={validationErrors.name}
        />
        <FormTextareaField
          label="Description"
          name="description"
          value={formData.description}
          onChange={toFieldChange("description")}
          placeholder="Optional description"
          disabled={isSubmitting}
          error={validationErrors.description}
        />

        <div
          role="group"
          aria-labelledby="kanban-board-labels-label"
          className="flex flex-col gap-2"
        >
          <FieldTitle id="kanban-board-labels-label">Labels</FieldTitle>
          {validationErrors.labels && (
            <FieldError>{validationErrors.labels}</FieldError>
          )}
          {labels.map((label, index) => {
            const labelName = label.name.trim() || `label ${index + 1}`;
            return (
              <div key={label.id} className="flex items-center gap-2">
                <Input
                  value={label.name}
                  onChange={(e) =>
                    handleLabelNameChange(label.id, e.target.value)
                  }
                  placeholder="Label name"
                  aria-label={`Label name for ${labelName}`}
                  disabled={isSubmitting}
                  className="flex-1"
                />
                <div className="flex gap-1 flex-wrap">
                  {KANBAN_LABEL_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      title={c.name}
                      aria-label={c.name}
                      aria-pressed={label.color === c.value}
                      onClick={() => handleLabelColorChange(label.id, c.value)}
                      className="size-5 rounded-full border-2 transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{
                        backgroundColor: c.value,
                        borderColor:
                          label.color === c.value ? "white" : "transparent",
                        outline:
                          label.color === c.value
                            ? `2px solid ${c.value}`
                            : "none",
                      }}
                    />
                  ))}
                </div>
                <IconAction
                  label={`Delete label ${labelName}`}
                  tooltip="Delete label"
                  size="icon"
                  onClick={() => handleDeleteLabel(label.id)}
                  disabled={isSubmitting}
                >
                  <Trash2 />
                </IconAction>
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddLabel}
            disabled={isSubmitting}
            className="mt-1 self-start"
          >
            <Plus />
            Add label
          </Button>
        </div>

        <FormFooterButtons
          type="submit"
          submitText="Save"
          pending={isSubmitting}
          submitDisabled={
            isSubmitting || isDeleting || !formData.name.trim() || !canSubmit
          }
          deleteVisible={isEditing && !!onDelete}
          deleteDisabled={isSubmitting || isDeleting}
          onDelete={onDelete}
        />
      </form>
    </DetailFormState>
  );
}
