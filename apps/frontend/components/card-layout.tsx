import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { IconButtonSkeleton, SkeletonLine } from "@/components/list-skeletons";
import { Button } from "@/components/ui/button";
import { ItemDescription, ItemTitle } from "@/components/ui/item";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMenuTriggerTooltip } from "@/hooks/use-menu-trigger-tooltip";
import { cn } from "@/lib/utils";

export function CardLayout({
  media,
  name,
  marks,
  subtitle,
  actions,
  description,
  footer,
  wrapFooter = false,
}: {
  media?: ReactNode;
  name: string;
  marks?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  description?: string | null;
  footer: ReactNode;
  wrapFooter?: boolean;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-3 self-stretch">
      <div className={cn("flex min-w-0 items-center gap-3", !media && "h-6")}>
        {media}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <ItemTitle className="h-5 max-w-full">
            <span className="truncate" title={name}>
              {name}
            </span>
            {marks}
          </ItemTitle>
          {subtitle}
        </div>
        {actions && (
          <div className={cn("-mr-2 flex shrink-0", media && "self-start")}>
            {actions}
          </div>
        )}
      </div>
      <ItemDescription
        className="min-h-[2lh] text-xs"
        title={description || undefined}
      >
        {description || <em>No description</em>}
      </ItemDescription>
      <div
        className={cn(
          "mt-auto flex min-h-5 items-center justify-between gap-x-3 gap-y-1.5 text-xs text-muted-foreground",
          wrapFooter && "flex-wrap",
        )}
      >
        {footer}
      </div>
    </div>
  );
}

export function CardLayoutSkeleton({
  mediaClassName,
}: {
  mediaClassName?: string;
}) {
  return (
    <div className="flex w-full flex-col gap-3">
      <div className={cn("flex items-center gap-3", !mediaClassName && "h-6")}>
        {mediaClassName && (
          <Skeleton className={cn("size-10 shrink-0", mediaClassName)} />
        )}
        <div className="flex flex-1 flex-col gap-1">
          <SkeletonLine className="w-32" />
          {mediaClassName && (
            <SkeletonLine lineClassName="h-4" className="h-3 w-24" />
          )}
        </div>
        <div
          data-testid="skeleton-card-actions"
          className={cn("-mr-2 flex shrink-0", mediaClassName && "self-start")}
        >
          {mediaClassName && <IconButtonSkeleton />}
          <IconButtonSkeleton />
        </div>
      </div>
      <div>
        <SkeletonLine lineClassName="h-4" className="h-3 w-full" />
        <SkeletonLine lineClassName="h-4" className="h-3 w-3/5" />
      </div>
      <SkeletonLine lineClassName="h-5" className="h-3 w-20" />
    </div>
  );
}

export function CardDetails({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const tooltip = useMenuTriggerTooltip();
  const [open, setOpen] = useState(false);
  return (
    // why: modal, so the tap that dismisses it can't also open the card beneath
    <Popover modal open={open} onOpenChange={setOpen}>
      <Tooltip>
        <PopoverTrigger asChild>
          <TooltipTrigger asChild {...tooltip.trigger}>
            <Button
              className="text-muted-foreground"
              variant="ghost"
              size="icon"
              aria-label={`Details for ${name}`}
              // why: stopping the card's link also stops the trigger's own toggle
              onClick={(event) => {
                event.preventDefault();
                setOpen(!open);
              }}
            >
              <Info />
            </Button>
          </TooltipTrigger>
        </PopoverTrigger>
        <TooltipContent>Details</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        aria-label={`${name} details`}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
        {...tooltip.content}
      >
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
          {children}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

export function DetailRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

// why: a string is what to say while the names can't be listed
export type DetailNames = readonly string[] | string;

export function NameList({ names }: { names: DetailNames }) {
  if (typeof names === "string") return names;
  if (!names.length) return "None";
  return (
    <ul className="flex flex-col gap-1">
      {names.map((name, index) => (
        <li key={index}>{name}</li>
      ))}
    </ul>
  );
}
