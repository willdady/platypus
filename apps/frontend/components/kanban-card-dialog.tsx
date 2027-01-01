"use client";

import {
  useRef,
  useState,
  type FocusEventHandler,
  type ReactNode,
} from "react";
import { useMutation } from "@/hooks/use-mutation";
import { useInitialFocus } from "@/hooks/use-initial-focus";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { deepEqual } from "@/lib/deep-equal";
import { Markdown } from "@/components/markdown";
import { formatDate, formatDateTime } from "@/lib/format-date";
import { useScopedList } from "@/hooks/use-scoped-list";
import type {
  KanbanCard,
  KanbanCardComment,
  KanbanColumn,
  KanbanLabel,
  KanbanCardAssignee,
  KanbanCardPriority,
  KanbanResolvedAssignee,
} from "@platypus/schemas";
import { KANBAN_CARD_PRIORITIES } from "@platypus/schemas";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FieldLabel } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { KanbanLabelToggles } from "@/components/kanban-label-toggles";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Trash2,
  Calendar as CalendarIcon,
  Check,
  Users,
  User,
  Pencil,
  Copy,
  Link2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Serialized, WriteOutcome } from "@/lib/api-write";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { formatRelativeTime } from "@/lib/relative-time";
import { useAuth } from "@/components/auth-provider";
import {
  useCardComments,
  type CardCommentsSectionProps,
} from "@/hooks/use-card-comments";
import { useIsMobile } from "@/hooks/use-mobile";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AgentAvatar } from "@/components/agent-avatar";
import { KanbanCardHistory } from "@/components/kanban-card-history";
import { Calendar } from "@/components/ui/calendar";
import { copyWithToast } from "@/lib/clipboard";

type CardSaveData = {
  title?: string;
  body?: string;
  labelIds?: string[];
  columnId?: string;
  assignees?: KanbanCardAssignee[];
  dueDate?: string | null;
  priority?: KanbanCardPriority;
};

type AgentOption = {
  id: string;
  name: string;
  avatarUrl?: string;
  avatarColor?: number;
};

type CardFields = {
  title: string;
  body: string;
  labelIds: string[];
  assignees: KanbanCardAssignee[];
  dueDate: string | null;
  priority: KanbanCardPriority;
  columnId: string | null;
};

function fieldsFromCard(
  card: Serialized<KanbanCard>,
  targetColumnId: string | null,
): CardFields {
  return {
    title: card.title,
    body: card.body ?? "",
    labelIds: card.labelIds ?? [],
    assignees: card.assignees ?? [],
    dueDate: (card.dueDate as string) ?? null,
    priority: card.priority ?? "none",
    columnId: targetColumnId,
  };
}

// why: toggling a label off and on moves it to the end, which is not an edit
function comparableFields(fields: CardFields): CardFields {
  return { ...fields, labelIds: [...fields.labelIds].sort() };
}

function AssigneePicker({
  user,
  agents,
  resolvedAssignees,
  selectedAssignees,
  onToggle,
  agentsError,
  agentsFailed,
  onRetryAgents,
}: {
  user: { id: string; name: string; image?: string | null } | null;
  agents?: AgentOption[];
  resolvedAssignees?: KanbanResolvedAssignee[];
  selectedAssignees: KanbanCardAssignee[];
  onToggle: (type: "user" | "agent", id: string) => void;
  agentsError?: unknown;
  agentsFailed?: boolean;
  onRetryAgents?: () => void;
}) {
  const isAssigned = (type: "user" | "agent", id: string) =>
    selectedAssignees.some((a) => a.type === type && a.id === id);
  const assigned = selectedAssignees[0] ?? null;
  let assignedName = "Unknown";
  let assignedImage: string | null = null;
  let assignedColor: number | undefined;
  if (assigned) {
    const resolved = resolvedAssignees?.find(
      (assignee) =>
        assignee.type === assigned.type && assignee.id === assigned.id,
    );
    if (resolved) {
      assignedName = resolved.name;
      assignedImage = resolved.image ?? null;
      assignedColor = resolved.avatarColor ?? undefined;
    } else if (assigned.type === "user" && user && user.id === assigned.id) {
      assignedName = user.name;
      assignedImage = user.image ?? null;
    } else if (assigned.type === "agent") {
      const agent = agents?.find((a) => a.id === assigned.id);
      if (agent) {
        assignedName = agent.name;
        assignedImage = agent.avatarUrl ?? null;
        assignedColor = agent.avatarColor;
      }
    }
  }

  return (
    <div role="group" aria-labelledby="card-assignee-label">
      <p
        id="card-assignee-label"
        className="text-xs font-medium text-muted-foreground mb-2"
      >
        Assignee
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className={cn(
              "w-full justify-start text-left font-normal px-3",
              !assigned && "text-muted-foreground",
            )}
          >
            {assigned ? (
              <>
                {assigned.type === "agent" ? (
                  <AgentAvatar
                    agent={{
                      name: assignedName,
                      avatarUrl: assignedImage ?? undefined,
                      avatarColor: assignedColor,
                    }}
                    className="size-5"
                  />
                ) : (
                  <Avatar className="size-5">
                    {assignedImage && (
                      <AvatarImage src={assignedImage} alt={assignedName} />
                    )}
                    <AvatarFallback>
                      <User className="size-3 text-muted-foreground" />
                    </AvatarFallback>
                  </Avatar>
                )}
                <span className="truncate">{assignedName}</span>
              </>
            ) : (
              <>
                <Users />
                <span>Assign...</span>
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-56" align="start">
          {user && (
            <>
              <DropdownMenuLabel>Users</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => onToggle("user", user.id)}>
                <Avatar className="size-5">
                  {user.image && (
                    <AvatarImage src={user.image} alt={user.name} />
                  )}
                  <AvatarFallback>
                    <User className="size-3 text-muted-foreground" />
                  </AvatarFallback>
                </Avatar>
                <span className="truncate flex-1">{user.name}</span>
                {isAssigned("user", user.id) && (
                  <Check className="size-3.5 shrink-0" />
                )}
              </DropdownMenuItem>
            </>
          )}
          {user && agents && agents.length > 0 && <DropdownMenuSeparator />}
          {agents && agents.length > 0 && (
            <DropdownMenuLabel>Agents</DropdownMenuLabel>
          )}
          {agents?.map((agent) => (
            <DropdownMenuItem
              key={agent.id}
              onSelect={() => onToggle("agent", agent.id)}
            >
              <AgentAvatar agent={agent} className="size-5" />
              <span className="truncate flex-1">{agent.name}</span>
              {isAssigned("agent", agent.id) && (
                <Check className="size-3.5 shrink-0" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {agentsFailed && (
        <div className="mt-2">
          <ReadErrorAlert
            error={agentsError}
            subject="agents"
            onRetry={onRetryAgents}
          />
        </div>
      )}
    </div>
  );
}

function CardTitleActions({
  onCopyLink,
  onCopyMarkdown,
  onEdit,
}: {
  onCopyLink: () => void;
  onCopyMarkdown: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="flex items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Copy link to card"
            onClick={onCopyLink}
          >
            <Link2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Copy link to card</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Copy card as Markdown"
            onClick={onCopyMarkdown}
          >
            <Copy />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Copy card as Markdown</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Edit card"
            onClick={onEdit}
          >
            <Pencil />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Edit card</TooltipContent>
      </Tooltip>
    </div>
  );
}

function CardTitleSection({
  title,
  isEditing,
  focusField,
  onTitleChange,
  onCopyLink,
  onCopyMarkdown,
  onEdit,
}: {
  title: string;
  isEditing: boolean;
  focusField: "title" | "body";
  onTitleChange: (title: string) => void;
  onCopyLink: () => void;
  onCopyMarkdown: () => void;
  onEdit: () => void;
}) {
  const titleInput = useInitialFocus<HTMLInputElement>(
    isEditing && focusField === "title",
  );

  if (isEditing) {
    return (
      <div className="flex flex-col gap-2">
        <FieldLabel htmlFor="kanban-card-title">Title</FieldLabel>
        <Input
          id="kanban-card-title"
          ref={titleInput}
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          className="text-xl font-semibold"
          placeholder="Card title"
        />
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between">
      <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">
        {title}
      </h1>
      <CardTitleActions
        onCopyLink={onCopyLink}
        onCopyMarkdown={onCopyMarkdown}
        onEdit={onEdit}
      />
    </div>
  );
}

function CardBodySection({
  body,
  isEditing,
  focusField,
  onBodyChange,
}: {
  body: string;
  isEditing: boolean;
  focusField: "title" | "body";
  onBodyChange: (body: string) => void;
}) {
  const bodyInput = useInitialFocus<HTMLTextAreaElement>(
    isEditing && focusField === "body",
  );

  if (isEditing) {
    return (
      <div>
        <FieldLabel htmlFor="kanban-card-description" className="mb-3">
          Description
        </FieldLabel>
        <Textarea
          id="kanban-card-description"
          ref={bodyInput}
          value={body}
          onChange={(e) => onBodyChange(e.target.value)}
          placeholder="Add a description..."
          rows={6}
          className="min-h-[150px]"
        />
      </div>
    );
  }
  return (
    <div className="min-h-[150px]">
      {body ? (
        <div className="[overflow-wrap:anywhere]">
          <Markdown>{body}</Markdown>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No description.</p>
      )}
    </div>
  );
}

function CardDetailsPane({
  className,
  title,
  body,
  isEditing,
  focusField,
  onTitleChange,
  onBodyChange,
  onCopyLink,
  onCopyMarkdown,
  onEdit,
  onBlur,
  children,
}: {
  className?: string;
  title: string;
  body: string;
  isEditing: boolean;
  focusField: "title" | "body";
  onTitleChange: (title: string) => void;
  onBodyChange: (body: string) => void;
  onCopyLink: () => void;
  onCopyMarkdown: () => void;
  onEdit: () => void;
  onBlur: FocusEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    // why: onBlur is delegated focusout from the fields inside, not this wrapper
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={cn("flex flex-col min-h-0 flex-1", className)}
      onBlur={onBlur}
    >
      <div className="shrink-0 mb-4">
        <CardTitleSection
          title={title}
          isEditing={isEditing}
          focusField={focusField}
          onTitleChange={onTitleChange}
          onCopyLink={onCopyLink}
          onCopyMarkdown={onCopyMarkdown}
          onEdit={onEdit}
        />
      </div>
      <div
        data-testid="card-details-scroll"
        className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-4 [&>*]:shrink-0"
      >
        <CardBodySection
          body={body}
          isEditing={isEditing}
          focusField={focusField}
          onBodyChange={onBodyChange}
        />
        {children}
      </div>
    </div>
  );
}

function commentLabel(comment: Serialized<KanbanCardComment>) {
  return `${comment.createdByName ?? "Unknown"}, ${formatRelativeTime(comment.createdAt)}`;
}

function CommentsSection({
  className,
  comments,
  newCommentBody,
  onNewCommentBodyChange,
  editingCommentId,
  editingCommentBody,
  onEditingCommentBodyChange,
  onAddComment,
  onSaveComment,
  onDeleteComment,
  onStartEditComment,
  onCancelEditComment,
  commentAction,
  commentDeleting,
}: { className?: string } & CardCommentsSectionProps) {
  const commentBusy = !!commentAction || commentDeleting;
  const commentEditor =
    useInitialFocus<HTMLTextAreaElement>(!!editingCommentId);

  return (
    <div className={className}>
      <p className="text-sm font-medium mb-3">Comments</p>
      {comments.length > 0 && (
        <div className="flex flex-col gap-3 mb-4">
          {comments.map((comment) => (
            <div key={comment.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium">
                  {comment.createdByName ?? "Unknown"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatRelativeTime(comment.createdAt)}
                </span>
              </div>
              {editingCommentId === comment.id ? (
                <div className="flex flex-col gap-2">
                  <Textarea
                    ref={commentEditor}
                    value={editingCommentBody}
                    onChange={(e) => onEditingCommentBodyChange(e.target.value)}
                    aria-label={`Edit comment by ${commentLabel(comment)}`}
                    rows={3}
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => onSaveComment(comment.id)}
                      disabled={!editingCommentBody.trim() || commentBusy}
                    >
                      {commentAction === `edit:${comment.id}`
                        ? "Saving..."
                        : "Save"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onCancelEditComment}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="[overflow-wrap:anywhere]">
                    <Markdown>{comment.body}</Markdown>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                      onClick={() => onStartEditComment(comment)}
                      disabled={commentBusy}
                      aria-label={`Edit comment by ${commentLabel(comment)}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                      onClick={(event) =>
                        onDeleteComment(comment, event.currentTarget)
                      }
                      disabled={commentBusy}
                      aria-label={`Delete comment by ${commentLabel(comment)}`}
                    >
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Textarea
          value={newCommentBody}
          onChange={(e) => onNewCommentBodyChange(e.target.value)}
          placeholder="Add a comment..."
          aria-label="Add a comment"
          rows={3}
        />
        <Button
          className="self-start"
          size="sm"
          onClick={onAddComment}
          disabled={!newCommentBody.trim() || commentBusy}
        >
          {commentAction === "add" ? "Commenting..." : "Comment"}
        </Button>
      </div>
    </div>
  );
}

function CardMetadataSection({
  className,
  createdAt,
  createdByName,
  updatedAt,
  lastEditedByName,
  columns,
  selectedColumnId,
  onColumnChange,
  labels,
  selectedLabelIds,
  onLabelIdsChange,
  selectedPriority,
  onPriorityChange,
  selectedDueDate,
  onDueDateChange,
  user,
  agents,
  resolvedAssignees,
  agentsError,
  agentsFailed,
  onRetryAgents,
  selectedAssignees,
  onToggleAssignee,
}: {
  className?: string;
  createdAt: Serialized<KanbanCard>["createdAt"];
  createdByName: KanbanCard["createdByName"];
  updatedAt: Serialized<KanbanCard>["updatedAt"];
  lastEditedByName: KanbanCard["lastEditedByName"];
  columns: Pick<KanbanColumn, "id" | "name">[];
  selectedColumnId: string | null;
  onColumnChange: (columnId: string) => void;
  labels: KanbanLabel[];
  selectedLabelIds: string[];
  onLabelIdsChange: (labelIds: string[]) => void;
  selectedPriority: KanbanCardPriority;
  onPriorityChange: (priority: KanbanCardPriority) => void;
  selectedDueDate: string | null;
  onDueDateChange: (dueDate: string | null) => void;
  user: { id: string; name: string; image?: string | null } | null;
  agents?: AgentOption[];
  resolvedAssignees?: KanbanResolvedAssignee[];
  agentsError?: unknown;
  agentsFailed?: boolean;
  onRetryAgents?: () => void;
  selectedAssignees: KanbanCardAssignee[];
  onToggleAssignee: (type: "user" | "agent", id: string) => void;
}) {
  return (
    <div className={className}>
      {columns.length > 1 && selectedColumnId && (
        <div>
          <p
            id="card-column-label"
            className="text-xs font-medium text-muted-foreground mb-2"
          >
            Column
          </p>
          <Select value={selectedColumnId} onValueChange={onColumnChange}>
            <SelectTrigger
              className="w-full"
              aria-labelledby="card-column-label"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {columns.map((col) => (
                <SelectItem key={col.id} value={col.id}>
                  {col.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {labels.length > 0 && (
        <div>
          <p
            id="card-labels-label"
            className="text-xs font-medium text-muted-foreground mb-2"
          >
            Labels
          </p>
          <KanbanLabelToggles
            labels={labels}
            selectedIds={selectedLabelIds}
            onChange={onLabelIdsChange}
            labelledBy="card-labels-label"
          />
        </div>
      )}

      <div>
        <p
          id="card-priority-label"
          className="text-xs font-medium text-muted-foreground mb-2"
        >
          Priority
        </p>
        <Select
          value={selectedPriority}
          onValueChange={(v) => onPriorityChange(v as KanbanCardPriority)}
        >
          <SelectTrigger
            className="w-full"
            aria-labelledby="card-priority-label"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KANBAN_CARD_PRIORITIES.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                <div className="flex items-center gap-2">
                  {p.color && (
                    <span
                      className="size-2 rounded-full shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                  )}
                  <span>{p.label}</span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <p className="text-xs font-medium text-muted-foreground mb-2">
          Due date
        </p>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className={cn(
                "w-full justify-start text-left font-normal",
                !selectedDueDate && "text-muted-foreground",
              )}
            >
              <CalendarIcon className="size-3.5" />
              {selectedDueDate ? formatDate(selectedDueDate) : "Set due date"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              selected={selectedDueDate ? new Date(selectedDueDate) : undefined}
              onSelect={(date) =>
                onDueDateChange(date ? date.toISOString() : null)
              }
            />
          </PopoverContent>
        </Popover>
      </div>

      <AssigneePicker
        user={user}
        agents={agents}
        resolvedAssignees={resolvedAssignees}
        selectedAssignees={selectedAssignees}
        onToggle={onToggleAssignee}
        agentsError={agentsError}
        agentsFailed={agentsFailed}
        onRetryAgents={onRetryAgents}
      />

      <div>
        <p className="text-xs font-medium text-muted-foreground mb-2">
          Created
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDateTime(createdAt)}
          {createdByName && <> by {createdByName}</>}
        </p>
      </div>
      <div>
        <p className="text-xs font-medium text-muted-foreground mb-2">
          Updated
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDateTime(updatedAt)}
          {lastEditedByName && <> by {lastEditedByName}</>}
        </p>
      </div>
    </div>
  );
}

export function KanbanCardDialog({
  card,
  labels,
  columns,
  columnId: initialColumnId,
  open,
  onOpenChange,
  onSave,
  onDelete,
  orgId,
  workspaceId,
  boardId,
}: {
  card: Serialized<KanbanCard> | null;
  labels: KanbanLabel[];
  columns: Pick<KanbanColumn, "id" | "name">[];
  columnId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (cardId: string, data: CardSaveData) => Promise<void> | void;
  onDelete: (cardId: string) => Promise<WriteOutcome<unknown>>;
  orgId: string;
  workspaceId: string;
  boardId: string;
}) {
  const { user } = useAuth();
  const isMobile = useIsMobile();

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [selectedColumnId, setSelectedColumnId] = useState<string | null>(null);
  const [selectedAssignees, setSelectedAssignees] = useState<
    KanbanCardAssignee[]
  >([]);
  const [selectedDueDate, setSelectedDueDate] = useState<string | null>(null);
  const [selectedPriority, setSelectedPriority] =
    useState<KanbanCardPriority>("none");
  const [isEditing, setIsEditing] = useState(false);
  const [focusField, setFocusField] = useState<"title" | "body">("title");

  const [seeded, setSeeded] = useState<{
    card: Serialized<KanbanCard>;
    columnId: string | null;
  } | null>(null);

  const cardDeleteTrigger = useRef<HTMLButtonElement | null>(null);

  const comments = useCardComments({
    scope: { orgId, workspaceId },
    boardId,
    cardId: card?.id ?? null,
  });

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    mutate: mutateAgents,
  } = useScopedList<AgentOption>("agents", {
    orgId,
    workspaceId,
  });
  const agentsFailed = Boolean(agentsError && !agentsData);

  const enterEditing = (field: "title" | "body") => {
    setFocusField(field);
    setIsEditing(true);
  };

  const fields: CardFields = {
    title,
    body,
    labelIds: selectedLabelIds,
    assignees: selectedAssignees,
    dueDate: selectedDueDate,
    priority: selectedPriority,
    columnId: selectedColumnId,
  };
  const seededFields = seeded
    ? fieldsFromCard(seeded.card, seeded.columnId)
    : null;
  const fieldsEdited =
    !!seededFields &&
    !deepEqual(comparableFields(fields), comparableFields(seededFields));

  if (!card) {
    if (seeded) setSeeded(null);
  } else {
    const newerVersion =
      !!seeded &&
      (String(seeded.card.updatedAt) !== String(card.updatedAt) ||
        seeded.columnId !== initialColumnId);
    if (
      !seeded ||
      seeded.card.id !== card.id ||
      (newerVersion && !fieldsEdited)
    ) {
      const values = fieldsFromCard(card, initialColumnId);
      setTitle(values.title);
      setBody(values.body);
      setSelectedLabelIds(values.labelIds);
      setSelectedAssignees(values.assignees);
      setSelectedDueDate(values.dueDate);
      setSelectedPriority(values.priority);
      setSelectedColumnId(values.columnId);
      setSeeded({ card, columnId: initialColumnId });
      setIsEditing(false);
    }
  }

  const columnChanged = !!seeded && selectedColumnId !== seeded.columnId;

  useResetOnChange(open ? (card?.id ?? "") : "", comments.reset);

  const isDirty = !!card && (fieldsEdited || comments.dirty);
  const confirmDiscard = useUnsavedChangesGuard(isDirty);

  const cardSave = useMutation(async (cardId: string, data: CardSaveData) =>
    onSave(cardId, data),
  );

  const cardDelete = useDeleteFlow<Serialized<KanbanCard>>({
    delete: (target) => onDelete(target.id),
    mutate: () => {},
  });

  const restoreDeleteFocus = (event: Event, trigger: HTMLElement | null) => {
    const target = trigger?.isConnected
      ? trigger
      : cardDeleteTrigger.current?.isConnected
        ? cardDeleteTrigger.current
        : null;
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  if (!card) return null;

  const handleCopyToClipboard = () =>
    copyWithToast(body ? `# ${title}\n\n${body}` : `# ${title}`);

  const handleCopyLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("cardId", card.id);
    return copyWithToast(
      url.toString(),
      "Link copied to clipboard",
      "Failed to copy link",
    );
  };

  const toggleAssignee = (type: "user" | "agent", id: string) => {
    setSelectedAssignees((prev) => {
      const exists = prev.some((a) => a.type === type && a.id === id);
      if (exists) return [];
      return [{ type, id }];
    });
  };

  const handleDetailsBlur: FocusEventHandler<HTMLDivElement> = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsEditing(false);
    }
  };

  const metadataSection = (
    <CardMetadataSection
      className={cn(
        "flex flex-col gap-4",
        isMobile ? "border-t pt-4 min-w-0" : "w-52 shrink-0 overflow-y-auto",
      )}
      createdAt={card.createdAt}
      createdByName={card.createdByName}
      updatedAt={card.updatedAt}
      lastEditedByName={card.lastEditedByName}
      columns={columns}
      selectedColumnId={selectedColumnId}
      onColumnChange={setSelectedColumnId}
      labels={labels}
      selectedLabelIds={selectedLabelIds}
      onLabelIdsChange={setSelectedLabelIds}
      selectedPriority={selectedPriority}
      onPriorityChange={setSelectedPriority}
      selectedDueDate={selectedDueDate}
      onDueDateChange={setSelectedDueDate}
      user={user}
      agents={agents}
      resolvedAssignees={card.resolvedAssignees}
      agentsError={agentsError}
      agentsFailed={agentsFailed}
      onRetryAgents={() => void mutateAgents()}
      selectedAssignees={selectedAssignees}
      onToggleAssignee={toggleAssignee}
    />
  );

  const commentsSection = (
    <CommentsSection
      className={isMobile ? undefined : "border-t pt-4"}
      {...comments.sectionProps}
    />
  );

  const historySection = (
    <div className={isMobile ? undefined : "mt-2"}>
      <KanbanCardHistory
        orgId={orgId}
        workspaceId={workspaceId}
        boardId={boardId}
        cardId={card.id}
      />
    </div>
  );

  // why: the gutter pads the children, so the body's scrollbar sits outside the text
  const detailsSection = (
    <CardDetailsPane
      className={isMobile ? undefined : "min-w-0 [&>*]:pr-6"}
      title={title}
      body={body}
      isEditing={isEditing}
      focusField={focusField}
      onTitleChange={setTitle}
      onBodyChange={setBody}
      onCopyLink={handleCopyLink}
      onCopyMarkdown={handleCopyToClipboard}
      onEdit={() => enterEditing("title")}
      onBlur={handleDetailsBlur}
    >
      {isMobile ? (
        metadataSection
      ) : (
        <>
          {commentsSection}
          {historySection}
        </>
      )}
    </CardDetailsPane>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) =>
        next ? onOpenChange(next) : confirmDiscard(() => onOpenChange(false))
      }
    >
      <DialogContent
        className="sm:max-w-5xl max-h-[90vh] flex flex-col"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="sr-only">
            {title ? `Card details: ${title}` : "Card details"}
          </DialogTitle>
        </DialogHeader>
        {isMobile ? (
          <Tabs defaultValue="details" className="min-h-0 flex-1 flex flex-col">
            <TabsList className="shrink-0">
              <TabsTrigger value="details">Details</TabsTrigger>
              <TabsTrigger value="comments">Comments</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
            <TabsContent
              value="details"
              className="flex-1 min-h-0 flex flex-col mt-0 pt-4 min-w-0"
            >
              {detailsSection}
            </TabsContent>
            <TabsContent
              value="comments"
              className="flex-1 overflow-y-auto mt-0 pt-4 min-w-0"
            >
              {commentsSection}
            </TabsContent>
            <TabsContent
              value="history"
              className="flex-1 overflow-y-auto mt-0 pt-4 min-w-0"
            >
              {historySection}
            </TabsContent>
          </Tabs>
        ) : (
          <div className="flex flex-row gap-2 min-h-0 flex-1 overflow-hidden">
            {detailsSection}
            {metadataSection}
          </div>
        )}
        <DialogFooter className="shrink-0 flex-row justify-end">
          <Button
            ref={cardDeleteTrigger}
            variant="secondary"
            onClick={() => cardDelete.request(card)}
            disabled={cardSave.pending || cardDelete.deleting}
          >
            <Trash2 />
            Delete
          </Button>
          <Button
            onClick={() =>
              void cardSave.run(card.id, {
                title,
                body,
                labelIds: selectedLabelIds,
                assignees: selectedAssignees,
                dueDate: selectedDueDate,
                priority: selectedPriority,
                ...(selectedColumnId &&
                  columnChanged && {
                    columnId: selectedColumnId,
                  }),
              })
            }
            disabled={!title.trim() || cardSave.pending || cardDelete.deleting}
          >
            {cardSave.pending ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
      <DeleteConfirmDialog
        noun="card"
        onCloseAutoFocus={(event) =>
          restoreDeleteFocus(event, cardDeleteTrigger.current)
        }
        {...cardDelete.dialogProps}
      />
      <DeleteConfirmDialog
        noun="comment"
        onCloseAutoFocus={(event) =>
          restoreDeleteFocus(event, comments.deleteTrigger())
        }
        {...comments.deleteDialogProps}
      />
    </Dialog>
  );
}
