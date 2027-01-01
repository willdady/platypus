"use client";

import { defaultFilter } from "cmdk";
import { Plus, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { IconAction } from "@/components/icon-action";
import { ListState } from "@/components/list-state";
import { SearchInput } from "@/components/search-input";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";

export type ReferenceOption = {
  id: string;
  name: string;
  description?: string;
  category?: string;
  leading?: ReactNode;
  warning?: ReactNode;
};

function optionMatches(option: ReferenceOption, query: string): boolean {
  if (!query) return true;
  return (
    defaultFilter(option.name, query) > 0 ||
    (option.description
      ? defaultFilter(option.description, query) > 0
      : false) ||
    (option.category ? defaultFilter(option.category, query) > 0 : false)
  );
}

function ReferencePickerBody({
  title,
  description,
  searchLabel,
  searchPlaceholder,
  options,
  emptyMessage,
  noMatchesMessage,
  onAdd,
  onCancel,
}: {
  title: string;
  description: ReactNode;
  searchLabel: string;
  searchPlaceholder: string;
  options: ReferenceOption[];
  emptyMessage: string;
  noMatchesMessage: string;
  onAdd: (ids: string[]) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const baseId = useId();
  const trimmed = query.trim();
  const filtered = options.filter((option) => optionMatches(option, trimmed));
  const groups = new Map<string | undefined, ReferenceOption[]>();
  for (const option of filtered) {
    const list = groups.get(option.category);
    if (list) list.push(option);
    else groups.set(option.category, [option]);
  }
  const grouped = [...groups.entries()];
  const selectedIds = options
    .filter((option) => selected.has(option.id))
    .map((option) => option.id);

  const toggle = (id: string, checked: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <SearchInput
        placeholder={searchPlaceholder}
        aria-label={searchLabel}
        value={query}
        onValueChange={setQuery}
        className="w-full"
      />
      {options.length === 0 ? (
        <ListState variant="empty">{emptyMessage}</ListState>
      ) : filtered.length === 0 ? (
        <ListState variant="empty">{noMatchesMessage}</ListState>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border">
          {grouped.map(([category, groupOptions], groupIndex) => (
            <fieldset
              key={category ?? `all-${groupIndex}`}
              className="border-b last:border-b-0"
            >
              {category && (
                <legend className="w-full border-b bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                  {category}
                </legend>
              )}
              <ul className="divide-y">
                {groupOptions.map((option, optionIndex) => {
                  const switchId = `${baseId}-${groupIndex}-${optionIndex}`;
                  return (
                    <li
                      key={option.id}
                      className="flex items-start gap-3 px-3 py-2.5"
                    >
                      <Switch
                        id={switchId}
                        className="mt-0.5"
                        checked={selected.has(option.id)}
                        onCheckedChange={(checked) =>
                          toggle(option.id, checked)
                        }
                      />
                      <label
                        htmlFor={switchId}
                        className="min-w-0 flex-1 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          {option.leading}
                          {option.name}
                        </span>
                        {option.description && (
                          <span className="block text-sm text-muted-foreground line-clamp-3">
                            {option.description}
                          </span>
                        )}
                        {option.warning}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={selectedIds.length === 0}
          onClick={() => onAdd(selectedIds)}
        >
          {selectedIds.length === 0 ? "Add" : `Add ${selectedIds.length}`}
        </Button>
      </DialogFooter>
    </>
  );
}

function ReferencePickerDialog({
  open,
  onOpenChange,
  returnFocusRef,
  ...props
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  title: string;
  description: ReactNode;
  searchLabel: string;
  searchPlaceholder: string;
  options: ReferenceOption[];
  emptyMessage: string;
  noMatchesMessage: string;
  onAdd: (ids: string[]) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[600px] max-h-[85vh] flex flex-col"
        // why: no Dialog.Trigger, so Radix has no element to return focus to
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef) return;
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <ReferencePickerBody
          {...props}
          onAdd={(ids) => {
            props.onAdd(ids);
            onOpenChange(false);
          }}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function unavailableText(
  count: number,
  noun: string,
  place: string,
  besideOthers: boolean,
): string {
  const has = besideOthers ? "also has" : "has";
  return count === 1
    ? `This Agent ${has} 1 ${noun} it can't use, because it isn't available in this ${place}.`
    : `This Agent ${has} ${count} ${noun}s it can't use, because they aren't available in this ${place}.`;
}

export type ReferenceSectionProps = {
  title: string;
  description?: string;
  emptyText: string;
  addLabel: string;
  dialogTitle: string;
  dialogDescription: string;
  searchLabel: string;
  searchPlaceholder: string;
  dialogEmptyText: string;
  allChosenText: string;
  noMatchesText: string;
  unavailableNoun: string;
  place: "Organization" | "Workspace";
  options: ReferenceOption[];
  selectedIds: string[];
  disabled?: boolean;
  onAdd: (ids: string[]) => void;
  onRemove: (id: string) => void;
  children?: ReactNode;
  error?: ReactNode;
};

export function ReferenceSection({
  title,
  description,
  emptyText,
  addLabel,
  dialogTitle,
  dialogDescription,
  searchLabel,
  searchPlaceholder,
  dialogEmptyText,
  allChosenText,
  noMatchesText,
  unavailableNoun,
  place,
  options,
  selectedIds,
  disabled = false,
  onAdd,
  onRemove,
  children,
  error,
}: ReferenceSectionProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const optionById = new Map(options.map((option) => [option.id, option]));
  const chosen = selectedIds
    .map((id) => optionById.get(id))
    .filter((option): option is ReferenceOption => Boolean(option));
  const chosenSet = new Set(selectedIds);
  const available = options.filter((option) => !chosenSet.has(option.id));
  const unavailableIds = [
    ...new Set(selectedIds.filter((id) => !optionById.has(id))),
  ];
  const unavailableCount = unavailableIds.length;
  const unavailableTextId = useId();

  const remove = (...ids: string[]) => {
    ids.forEach(onRemove);
    addButtonRef.current?.focus();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {children}
        {error ?? (
          <>
            {chosen.length === 0 ? (
              unavailableCount === 0 ? (
                <ListState variant="empty">{emptyText}</ListState>
              ) : null
            ) : (
              <ul className="divide-y rounded-md border">
                {chosen.map((option) => (
                  <li
                    key={option.id}
                    className="flex items-start gap-3 px-3 py-2.5"
                  >
                    {option.leading}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{option.name}</p>
                      {option.description && (
                        <p className="text-sm text-muted-foreground line-clamp-2">
                          {option.description}
                        </p>
                      )}
                      {option.warning}
                    </div>
                    <IconAction
                      label={`Remove ${option.name}`}
                      tooltip="Remove"
                      onClick={() => remove(option.id)}
                      disabled={disabled}
                    >
                      <X />
                    </IconAction>
                  </li>
                ))}
              </ul>
            )}
            {unavailableCount > 0 && (
              <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p
                  id={unavailableTextId}
                  className="text-sm text-muted-foreground"
                >
                  {unavailableText(
                    unavailableCount,
                    unavailableNoun,
                    place,
                    chosen.length > 0,
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-describedby={unavailableTextId}
                  disabled={disabled}
                  onClick={() => remove(...unavailableIds)}
                >
                  {unavailableCount === 1 ? "Remove it" : "Remove them"}
                </Button>
              </div>
            )}
            <div>
              <Button
                ref={addButtonRef}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Add ${addLabel}`}
                disabled={disabled}
                onClick={() => setDialogOpen(true)}
              >
                <Plus />
                Add
              </Button>
            </div>
          </>
        )}
      </CardContent>
      <ReferencePickerDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        returnFocusRef={addButtonRef}
        title={dialogTitle}
        description={dialogDescription}
        searchLabel={searchLabel}
        searchPlaceholder={searchPlaceholder}
        options={available}
        emptyMessage={options.length > 0 ? allChosenText : dialogEmptyText}
        noMatchesMessage={noMatchesText}
        onAdd={onAdd}
      />
    </Card>
  );
}
