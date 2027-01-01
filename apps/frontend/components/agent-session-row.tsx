"use client";

import Link from "next/link";
import { Bot, Loader2, Pencil, Zap } from "lucide-react";
import type { AgentSessionListItem } from "@platypus/schemas";
import { A2aClientIcon } from "@/components/a2a-client-icon";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { SessionsTrayLink } from "@/components/sessions-tray-link";
import { a2aClientOf } from "@/lib/agent-session-a2a";
import {
  agentSessionLabel,
  agentSessionLabelText,
} from "@/lib/agent-session-label";
import type { Serialized } from "@/lib/api-write";
import { cn } from "@/lib/utils";

export type SessionListRow = Serialized<AgentSessionListItem>;

export function AgentSessionRow({
  session,
  href,
  current = false,
  trayAgentId,
  counterpart,
  showStateLabel = false,
  canDelete = false,
  onDelete,
  canRename = false,
  onRename,
}: {
  session: SessionListRow;
  href: string;
  current?: boolean;
  trayAgentId?: string;
  counterpart?: string;
  showStateLabel?: boolean;
  canDelete?: boolean;
  onDelete?: (session: SessionListRow) => void;
  canRename?: boolean;
  onRename?: (session: SessionListRow) => void;
}) {
  const triggerRun = session.triggerName !== undefined;
  const client = a2aClientOf(session);
  const trailing = counterpart ?? client;
  const canOfferRename =
    canRename &&
    onRename !== undefined &&
    !triggerRun &&
    !session.delegatedBy &&
    !client;
  const hasActions =
    canOfferRename || (canDelete && onDelete !== undefined && !triggerRun);
  const stateLabel = !showStateLabel
    ? null
    : session.status === "failed"
      ? "Failed"
      : session.status === "cancelled"
        ? "Stopped"
        : null;
  const linkClassName =
    "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm";
  const content = (
    <>
      {triggerRun && (
        <Zap
          role="img"
          aria-label="Trigger run"
          className="size-3 shrink-0 text-muted-foreground"
        />
      )}
      {session.delegatedBy && (
        <Bot
          role="img"
          aria-label="Delegated task"
          className="size-3 shrink-0 text-muted-foreground"
        />
      )}
      {client && <A2aClientIcon client={client} />}
      <span className="min-w-0 flex-1 truncate">
        {agentSessionLabelText(session)}
      </span>
      {stateLabel && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {stateLabel}
        </span>
      )}
      {trailing && (
        <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">
          {trailing}
        </span>
      )}
      {session.status === "running" && (
        <Loader2
          role="img"
          aria-label="Replying"
          className="size-3 shrink-0 animate-spin text-muted-foreground"
        />
      )}
    </>
  );

  return (
    <li
      className={cn(
        "group/session flex items-center gap-1 rounded-md pr-1 hover:bg-accent focus-within:bg-accent",
        current && "bg-accent font-medium",
      )}
    >
      {trayAgentId ? (
        <SessionsTrayLink
          href={href}
          agentId={trayAgentId}
          trayOpen
          aria-current={current ? "page" : undefined}
          className={linkClassName}
        >
          {content}
        </SessionsTrayLink>
      ) : (
        <Link
          href={href}
          aria-current={current ? "page" : undefined}
          className={linkClassName}
        >
          {content}
        </Link>
      )}
      {hasActions && (
        <div
          className={cn(
            "group-hover/session:opacity-100 group-focus-within/session:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:opacity-100",
            !current && "opacity-0",
          )}
        >
          <RowActionsMenu
            name={agentSessionLabel(session)}
            size="icon-xs"
            actions={
              canOfferRename && onRename
                ? [
                    {
                      label: "Rename",
                      icon: <Pencil />,
                      onSelect: () => onRename(session),
                    },
                  ]
                : undefined
            }
            remove={
              canDelete && onDelete && !triggerRun
                ? {
                    onSelect: () => onDelete(session),
                    disabled: session.status === "running",
                  }
                : undefined
            }
          />
        </div>
      )}
    </li>
  );
}
