"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  Archive,
  Copy,
  EllipsisVertical,
  Pause,
  Pencil,
  Play,
  Trash2,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMenuTriggerTooltip } from "@/hooks/use-menu-trigger-tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type LinkOrHandler =
  | { readonly href: string; readonly onSelect?: never }
  | { readonly onSelect: () => void; readonly href?: never };

export type RowAction = {
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
} & LinkOrHandler;

function RowMenuItem({
  target,
  disabled,
  children,
}: {
  target: LinkOrHandler;
  disabled?: boolean;
  children: ReactNode;
}) {
  if (target.href) {
    return (
      <DropdownMenuItem disabled={disabled} asChild>
        <Link href={target.href}>{children}</Link>
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenuItem disabled={disabled} onSelect={target.onSelect}>
      {children}
    </DropdownMenuItem>
  );
}

export function RowActionsMenu({
  name,
  shared = false,
  edit,
  actions = [],
  clone,
  archive,
  toggle,
  remove,
  stopTriggerClick = false,
  size = "icon",
}: {
  name: string;
  size?: "icon" | "icon-sm" | "icon-xs";
  shared?: boolean;
  edit?: LinkOrHandler;
  actions?: readonly RowAction[];
  clone?: { onSelect: () => void };
  archive?: { onSelect: () => void; disabled?: boolean };
  toggle?: { enabled: boolean; onSelect: () => void; disabled?: boolean };
  remove?: { onSelect: () => void; label?: string; disabled?: boolean };
  stopTriggerClick?: boolean;
}) {
  const menuTooltip = useMenuTriggerTooltip();
  if (!edit && !actions.length && !clone && !archive && !toggle && !remove)
    return null;
  const beforeArchive = Boolean(edit || actions.length > 0 || clone);
  const beforeRemove = Boolean(
    edit || actions.length > 0 || clone || archive || toggle,
  );

  return (
    <DropdownMenu>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild {...menuTooltip.trigger}>
            <Button
              className="text-muted-foreground"
              variant="ghost"
              size={size}
              aria-label={`Actions for ${name}`}
              onClick={(e) => {
                e.preventDefault();
                if (stopTriggerClick) e.stopPropagation();
              }}
            >
              <EllipsisVertical />
            </Button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent>{`Actions for ${name}`}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        onClick={(e) => e.stopPropagation()}
        {...menuTooltip.content}
      >
        {edit && (
          <RowMenuItem target={edit}>
            <Pencil /> {shared && edit.href ? "Edit in org settings" : "Edit"}
          </RowMenuItem>
        )}
        {actions.map((action) => (
          <RowMenuItem
            key={action.label}
            target={action}
            disabled={action.disabled}
          >
            {action.icon} {action.label}
          </RowMenuItem>
        ))}
        {clone && (
          <DropdownMenuItem onSelect={clone.onSelect}>
            <Copy /> Clone
          </DropdownMenuItem>
        )}
        {archive && (
          <>
            {beforeArchive && <DropdownMenuSeparator />}
            <DropdownMenuItem
              disabled={archive.disabled}
              onSelect={archive.onSelect}
            >
              <Archive /> Archive
            </DropdownMenuItem>
          </>
        )}
        {toggle && (
          <DropdownMenuItem
            onSelect={toggle.onSelect}
            disabled={toggle.disabled}
          >
            {toggle.enabled ? (
              <>
                <Pause /> Disable
              </>
            ) : (
              <>
                <Play /> Enable
              </>
            )}
          </DropdownMenuItem>
        )}
        {remove && (
          <>
            {beforeRemove && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant={shared ? "default" : "destructive"}
              disabled={remove.disabled}
              onSelect={remove.onSelect}
            >
              {shared ? (
                <>
                  <Unlink /> Detach
                </>
              ) : (
                <>
                  <Trash2 /> {remove.label ?? "Delete"}
                </>
              )}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
