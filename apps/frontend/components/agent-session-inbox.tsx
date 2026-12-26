"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { messageText } from "@/lib/message-parts";
import {
  inboxEntrySummary,
  type InboxEntryView,
} from "@/lib/agent-session-inbox";

export function AgentSessionInbox({
  entries,
  canEdit,
  onSave,
  onRemove,
}: {
  entries: readonly InboxEntryView[];
  canEdit: boolean;
  onSave: (entry: InboxEntryView, text: string) => Promise<boolean>;
  onRemove: (entry: InboxEntryView) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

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
                  className="flex min-w-0 flex-1 items-center gap-1.5"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (!canSave || saving) return;
                    setSaving(true);
                    try {
                      if (await onSave(entry, draft)) setEditingId(null);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  <Input
                    ref={editInputRef}
                    aria-label="Edit message"
                    className="h-8 min-w-0 flex-1"
                    disabled={saving}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setEditingId(null);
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
                  <span className="min-w-0 flex-1 truncate" title={summary}>
                    {summary}
                  </span>
                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(entry.id);
                          setDraft(messageText(entry.parts));
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={removingId === entry.id}
                        onClick={async () => {
                          setRemovingId(entry.id);
                          try {
                            await onRemove(entry);
                          } finally {
                            setRemovingId(null);
                          }
                        }}
                      >
                        Remove
                      </Button>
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
