"use client";

import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type ButtonProps = ComponentProps<typeof Button>;

type IconActionTarget =
  | {
      href: string;
      // why: backend-absolute hrefs, and links that set `download`, are not app routes, so they skip next/link
      plainAnchor?: false;
      download?: never;
      onClick?: never;
      disabled?: never;
    }
  | {
      href: string;
      plainAnchor: true;
      download?: string;
      onClick?: never;
      disabled?: never;
    }
  | {
      onClick: () => void;
      disabled?: boolean;
      href?: never;
      plainAnchor?: never;
      download?: never;
    };

// why: the tooltip defaults to the accessible name, so the two cannot drift; pass `tooltip` when the name carries a dynamic value, which a tooltip never shows
export function IconAction({
  label,
  tooltip = label,
  variant = "ghost",
  size = "icon-sm",
  className,
  "aria-pressed": ariaPressed,
  "aria-busy": ariaBusy,
  children,
  ...target
}: {
  label: string;
  tooltip?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  "aria-pressed"?: boolean;
  "aria-busy"?: boolean;
  children: ReactNode;
} & IconActionTarget) {
  let trigger: ReactNode;
  if (target.href === undefined) {
    trigger = (
      <Button
        type="button"
        size={size}
        variant={variant}
        className={className}
        aria-label={label}
        aria-pressed={ariaPressed}
        aria-busy={ariaBusy}
        disabled={target.disabled}
        onClick={target.onClick}
      >
        {children}
      </Button>
    );
  } else {
    trigger = (
      <Button
        asChild
        size={size}
        variant={variant}
        className={className}
        aria-label={label}
        aria-pressed={ariaPressed}
        aria-busy={ariaBusy}
      >
        {target.plainAnchor ? (
          <a href={target.href} download={target.download}>
            {children}
          </a>
        ) : (
          <Link href={target.href}>{children}</Link>
        )}
      </Button>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
