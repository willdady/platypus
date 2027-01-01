"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSectionOpen } from "@/hooks/use-section-open";

type CollapsibleSectionProps = {
  title: React.ReactNode;
  description?: string;
  storageKey: string;
  children: React.ReactNode;
  className?: string;
};

export function CollapsibleSection({
  title,
  description,
  storageKey,
  children,
  className,
}: CollapsibleSectionProps) {
  const headingId = useId();
  const descriptionId = useId();
  const stored = useSectionOpen(storageKey);
  // why: a local toggle wins, so the section still opens where storage can't be written
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? stored;

  const handleOpenChange = (next: boolean) => {
    setToggled(next);
    try {
      localStorage.setItem(storageKey, String(next));
    } catch {
      // why: a storage failure must not block the toggle
    }
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={handleOpenChange}
      className={className}
    >
      <div className="relative flex w-full items-start justify-between gap-2 text-left">
        <div className="flex flex-col">
          <h2
            id={headingId}
            className="text-xl font-semibold tracking-tight flex items-center gap-2"
          >
            {title}
          </h2>
          {description && (
            <p id={descriptionId} className="text-sm text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <CollapsibleTrigger
              aria-labelledby={
                description ? `${headingId} ${descriptionId}` : headingId
              }
              // why: the stretched ::after keeps the whole header clickable
              className="group mt-0.5 rounded-sm after:absolute after:inset-0 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className="size-5 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-0 group-data-[state=closed]:-rotate-90" />
            </CollapsibleTrigger>
          </TooltipTrigger>
          <TooltipContent>
            {open ? "Collapse section" : "Expand section"}
          </TooltipContent>
        </Tooltip>
      </div>
      <CollapsibleContent className="data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up overflow-hidden">
        <div className="flex flex-col gap-4 pt-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
