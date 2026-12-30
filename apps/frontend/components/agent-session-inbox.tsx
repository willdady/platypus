"use client";

import { useEffect, useRef, useState } from "react";
import { ListPlusIcon, SendIcon } from "lucide-react";
import type { AgentSessionInboxDelivery } from "@platypus/schemas";
import { Button } from "./ui/button";
import { RowActionsMenu } from "./row-actions-menu";
import { Textarea } from "./ui/textarea";
import { useMutation } from "@/hooks/use-mutation";
import { messageDisplayText } from "@/lib/message-parts";
import {
  inboxEntryDeliveryLabel,
  inboxEntrySummary,
  type InboxEntryView,
} from "@/lib/agent-session-inbox";

export function AgentSessionInbox({
  entries,
  from,
  canEdit,
  onSave,
  onChangeDelivery,
  onRemove,
}: {
  entries: readonly InboxEntryView[];
  // why: a delegated Session's messages are its parent Agent's, not the reader's
  from?: string;
  canEdit: boolean;
  onSave: (entry: InboxEntryView, text: string) => Promise<boolean>;
  onChangeDelivery: (
    entry: InboxEntryView,
    delivery: AgentSessionInboxDelivery,
  ) => Promise<boolean>;
  onRemove: (entry: InboxEntryView) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const { run: saveEntry, pending: saving } = useMutation(
    async (entry: InboxEntryView, text: string) => {
      if (await onSave(entry, text)) setEditingId(null);
    },
  );
  const { run: changeEntryDelivery } = useMutation(
    async (entry: InboxEntryView, delivery: AgentSessionInboxDelivery) => {
      await onChangeDelivery(entry, delivery);
    },
  );
  const { run: removeEntry, pending: removing } = useMutation(
    async (entry: InboxEntryView) => {
      await onRemove(entry);
    },
  );

  useEffect(() => {
    if (editingId) editInputRef.current?.focus();
  }, [editingId]);

  if (entries.length === 0) return null;

  return (
    <section aria-label="Waiting messages" className="mb-2 min-w-0">
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => {
          const editing = editingId === entry.id;
          const summary = inboxEntrySummary(entry.parts);
          const hasNonText = entry.parts.some((part) => part.type !== "text");
          const canSave = draft.length > 0 || hasNonText;
          return (
            <li
              key={entry.id}
              className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-sm"
            >
              {editing ? (
                <form
                  noValidate
                  className="flex min-w-0 flex-1 items-start gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!canSave || saving) return;
                    void saveEntry(entry, draft);
                  }}
                >
                  <Textarea
                    ref={editInputRef}
                    aria-label="Edit message"
                    className="min-h-8 min-w-0 flex-1 resize-none px-2 py-1.5 text-sm"
                    rows={1}
                    disabled={saving}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setEditingId(null);
                        return;
                      }
                      if (
                        event.key === "Enter" &&
                        (event.metaKey || event.ctrlKey)
                      ) {
                        if (event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        if (!canSave || saving) return;
                        void saveEntry(entry, draft);
                      }
                    }}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="default"
                    disabled={!canSave || saving}
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="min-w-0 truncate" title={summary}>
                      {summary}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {from && `From ${from}. `}
                      {inboxEntryDeliveryLabel(entry)}
                    </span>
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(entry.id);
                          setDraft(messageDisplayText(entry.parts));
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={removing}
                        onClick={() => void removeEntry(entry)}
                      >
                        Remove
                      </Button>
                      <RowActionsMenu
                        name={summary}
                        size="icon-sm"
                        actions={[
                          entry.delivery === "steer"
                            ? {
                                label: "Queue",
                                icon: <ListPlusIcon />,
                                onSelect: () =>
                                  void changeEntryDelivery(entry, "queue"),
                              }
                            : {
                                label: "Send with next step",
                                icon: <SendIcon />,
                                onSelect: () =>
                                  void changeEntryDelivery(entry, "steer"),
                              },
                        ]}
                      />
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
