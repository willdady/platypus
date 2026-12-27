"use client";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SelectItem } from "@/components/ui/select";
import { FormSelectField } from "@/components/form-select-field";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useEffect, useState } from "react";
import {
  eventTriggerEventSchema,
  type EventTriggerEvent,
  type KanbanBoard,
  type KanbanBoardState,
} from "@platypus/schemas";
import type { TriggerFieldsProps } from "@/components/trigger-form";
import { toggleInList } from "@/lib/toggle-in-list";

// why: webhook-only trigger_run.* events are not subscribable
const AVAILABLE_EVENTS = eventTriggerEventSchema.options;

// why: mirrors kanban.ts changedCardFields; bookkeeping fields never appear
const CHANGED_FIELD_OPTIONS = [
  { value: "title", label: "Title" },
  { value: "body", label: "Body" },
  { value: "labelIds", label: "Labels" },
  { value: "assignees", label: "Assignees" },
  { value: "dueDate", label: "Due date" },
  { value: "priority", label: "Priority" },
] as const;

function TriggerEventFields({
  active,
  trigger,
  scope,
  disabled,
  errors,
  clearErrors,
  onChange,
}: TriggerFieldsProps) {
  const saved = trigger?.type === "event" ? trigger.config : undefined;

  const [selectedEvents, setSelectedEvents] = useState<EventTriggerEvent[]>(
    saved?.events ?? [],
  );
  const [filterBoardId, setFilterBoardId] = useState<string>(
    saved?.filters?.boardId || "",
  );
  const [filterColumnId, setFilterColumnId] = useState<string>(
    saved?.filters?.columnId || "",
  );
  const [filterChangedFields, setFilterChangedFields] = useState<string[]>(
    saved?.filters?.changedFields || [],
  );

  const {
    data: boardsData,
    results: boards,
    error: boardsError,
    mutate: mutateBoards,
  } = useScopedList<KanbanBoard>("boards", scope);
  const boardsFailed = Boolean(boardsError && !boardsData);

  const {
    data: boardStateData,
    error: boardStateError,
    mutate: mutateBoardState,
  } = useScopedSWR<KanbanBoardState>(
    `boards/${filterBoardId}/state`,
    filterBoardId ? scope : null,
  );
  const columnsFailed = Boolean(boardStateError && !boardStateData);
  const columns = boardStateData?.columns || [];

  useEffect(() => {
    onChange({
      type: "event",
      config: {
        events: selectedEvents,
        ...(filterBoardId || filterChangedFields.length > 0
          ? {
              filters: {
                ...(filterBoardId ? { boardId: filterBoardId } : {}),
                ...(filterBoardId && filterColumnId
                  ? { columnId: filterColumnId }
                  : {}),
                ...(filterChangedFields.length > 0
                  ? { changedFields: filterChangedFields }
                  : {}),
              },
            }
          : {}),
      },
      valid: selectedEvents.length > 0,
    });
  }, [
    onChange,
    selectedEvents,
    filterBoardId,
    filterColumnId,
    filterChangedFields,
  ]);

  if (!active) return null;

  const handleEventToggle = (event: EventTriggerEvent) => {
    clearErrors("config");
    setSelectedEvents((prev) => {
      const next = prev.includes(event)
        ? prev.filter((e) => e !== event)
        : [...prev, event];
      if (!next.some((e) => e.startsWith("card."))) {
        setFilterBoardId("");
        setFilterColumnId("");
      }
      if (!next.includes("card.updated")) {
        setFilterChangedFields([]);
      }
      return next;
    });
  };

  const handleChangedFieldToggle = (field: string) => {
    setFilterChangedFields((prev) =>
      toggleInList(prev, field, !prev.includes(field)),
    );
  };

  return (
    <>
      <Field aria-labelledby="trigger-events-label">
        <FieldTitle id="trigger-events-label">Events</FieldTitle>
        <FieldDescription>
          Select the events that will trigger this agent.
        </FieldDescription>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
          {AVAILABLE_EVENTS.map((event) => (
            <Field key={event} orientation="horizontal">
              <Switch
                id={`event-${event}`}
                checked={selectedEvents.includes(event)}
                onCheckedChange={() => handleEventToggle(event)}
                disabled={disabled}
              />
              <FieldLabel htmlFor={`event-${event}`}>{event}</FieldLabel>
            </Field>
          ))}
        </div>
        {errors.config && <FieldError>{errors.config}</FieldError>}
      </Field>

      {selectedEvents.some((e) => e.startsWith("card.")) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <FormSelectField
              label="Only cards in this Board"
              name="trigger-filter-board"
              value={filterBoardId || "__all__"}
              onValueChange={(value) => {
                setFilterBoardId(value === "__all__" ? "" : value);
                setFilterColumnId("");
              }}
              placeholder="All boards"
              disabled={disabled}
            >
              <SelectItem value="__all__">All boards</SelectItem>
              {boards.map((board) => (
                <SelectItem key={board.id} value={board.id}>
                  {board.name}
                </SelectItem>
              ))}
            </FormSelectField>
            {boardsFailed && (
              <ReadErrorAlert
                error={boardsError}
                subject="boards"
                onRetry={() => void mutateBoards()}
              />
            )}
          </div>
          {filterBoardId && (
            <div className="flex flex-col gap-2">
              <FormSelectField
                label="Only cards in this Column"
                name="trigger-filter-column"
                value={filterColumnId || "__all__"}
                onValueChange={(value) =>
                  setFilterColumnId(value === "__all__" ? "" : value)
                }
                placeholder="All columns"
                disabled={disabled}
              >
                <SelectItem value="__all__">All columns</SelectItem>
                {columns.map((col) => (
                  <SelectItem key={col.id} value={col.id}>
                    {col.name}
                  </SelectItem>
                ))}
              </FormSelectField>
              {columnsFailed && (
                <ReadErrorAlert
                  error={boardStateError}
                  subject="columns"
                  onRetry={() => void mutateBoardState()}
                />
              )}
            </div>
          )}
        </div>
      )}

      {selectedEvents.includes("card.updated") && (
        <Field aria-labelledby="trigger-changed-fields-label">
          <FieldTitle id="trigger-changed-fields-label">
            Only when these fields change (card.updated)
          </FieldTitle>
          <FieldDescription>
            Only fire on a card update when one of these fields actually
            changed. Leave all off to fire on any change. Other selected events
            are unaffected — to fire on a column change, select card.moved.
          </FieldDescription>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-2">
            {CHANGED_FIELD_OPTIONS.map((field) => (
              <Field key={field.value} orientation="horizontal">
                <Switch
                  id={`changed-field-${field.value}`}
                  checked={filterChangedFields.includes(field.value)}
                  onCheckedChange={() => handleChangedFieldToggle(field.value)}
                  disabled={disabled}
                />
                <FieldLabel htmlFor={`changed-field-${field.value}`}>
                  {field.label}
                </FieldLabel>
              </Field>
            ))}
          </div>
        </Field>
      )}
    </>
  );
}

export { TriggerEventFields };
