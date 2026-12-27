"use client";

import { ChevronDownIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import type { AgentSessionRecap } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { useIsHydrating } from "@/hooks/use-is-hydrating";
import { formatDate, formatDateTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";

export function SessionRecap({
  recap,
  className,
}: {
  recap: Serialized<AgentSessionRecap>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const { stopScroll } = useStickToBottomContext();
  // why: following the bottom would scroll a long recap's start off a phone screen
  useLayoutEffect(() => {
    if (!open) return;
    stopScroll();
    sectionRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, stopScroll]);
  // why: the server knows neither the reader's locale nor their time zone
  const isHydrating = useIsHydrating();

  return (
    <section
      ref={sectionRef}
      aria-label="Session recap"
      className={cn("scroll-my-4 rounded-md border bg-muted/30", className)}
    >
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              !open && "-rotate-90",
            )}
          />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span>Session recap</span>
            <span className="text-xs font-normal text-muted-foreground">
              Written{" "}
              <time
                dateTime={recap.updatedAt}
                title={
                  isHydrating ? undefined : formatDateTime(recap.updatedAt)
                }
              >
                {isHydrating ? "" : formatDate(recap.updatedAt)}
              </time>
            </span>
          </span>
        </button>
      </h2>
      <div id={contentId} hidden={!open} className="border-t px-3 py-2 text-sm">
        <p className="whitespace-pre-wrap break-words">{recap.text}</p>
      </div>
    </section>
  );
}
