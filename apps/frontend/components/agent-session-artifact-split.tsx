"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  GroupImperativeHandle,
  Layout,
  LayoutChangedMeta,
} from "react-resizable-panels";
import { SidePanelCoversSessionContext } from "@/hooks/use-side-panel-covers-session";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  artifactPanelSplit,
  agentSessionWidthFromPercent,
  clearStoredAgentSessionWidth,
  readStoredAgentSessionWidth,
  rowFitsSplit,
  storeAgentSessionWidth,
} from "@/lib/artifact-panel-split";
import { cn } from "@/lib/utils";

const SIDE_PANEL_QUERY = "(min-width: 1024px)";
const ROW_CLASS = "relative flex size-full min-h-0 overflow-hidden";
const AGENT_SESSION_PANEL_ID = "agent-session";
const ARTIFACT_PANEL_ID = "artifact";
const SLIDE_MS = 300;

export function AgentSessionArtifactSplit({
  panel,
  fullScreen,
  onClose,
  children,
}: {
  panel: ReactNode | null;
  fullScreen: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const wide = useMediaQuery(SIDE_PANEL_QUERY);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  // why: a closed panel stays mounted until its slide-out ends
  const [closingPanel, setClosingPanel] = useState<ReactNode | null>(null);
  const [lastPanel, setLastPanel] = useState(panel);
  if (panel !== lastPanel) {
    setLastPanel(panel);
    setClosingPanel(panel ? null : lastPanel);
  }
  const closing = !panel && closingPanel !== null;
  const panelOpen = Boolean(panel) || closing;
  // why: while the split slides, the panel's content holds this width and is revealed from its left edge
  const [slideWidth, setSlideWidth] = useState<number | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const artifactPanelRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const [rowWidth, setRowWidth] = useState(0);
  // why: a panel already open when the view mounts, as on a Session switch, has nothing to slide in from
  const skipSlide = useRef(Boolean(panel));
  // why: null means the default split, which follows the row's width
  const chosenWidth = useRef<number | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => setRowWidth(row.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const splitting = wide && rowFitsSplit(rowWidth);
  const splitShown = panelOpen && splitting;
  // why: an unmeasured row would mount the Viewer twice and reset its tabs
  const covers = !splitting && (!wide || rowWidth > 0);
  const openerRef = useRef<Element | null>(null);

  // why: a wider row gives spare width to the panel, not past the Session's default
  const wasSplitting = useRef(false);
  useLayoutEffect(() => {
    const slideTo = (to: number, done: () => void) => {
      const from = groupRef.current?.getLayout()[ARTIFACT_PANEL_ID] ?? 0;
      const start = performance.now();
      let frame = 0;
      const step = (now: number) => {
        // why: a frame's timestamp can precede start, which would overshoot
        const t = reduceMotion
          ? 1
          : Math.min(Math.max((now - start) / SLIDE_MS, 0), 1);
        const eased = 1 - (1 - t) ** 3;
        const percent = from + (to - from) * eased;
        groupRef.current?.setLayout({
          [AGENT_SESSION_PANEL_ID]: 100 - percent,
          [ARTIFACT_PANEL_ID]: percent,
        });
        if (t < 1) frame = requestAnimationFrame(step);
        else done();
      };
      frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
    };

    if (closing) {
      wasSplitting.current = false;
      // why: the Sheet slides out in CSS instead
      if (!splitting) return;
      setSlideWidth(
        (width) => width ?? artifactPanelRef.current?.offsetWidth ?? null,
      );
      return slideTo(0, () => setClosingPanel(null));
    }
    if (!panelOpen) {
      wasSplitting.current = false;
      skipSlide.current = false;
      setSlideWidth(null);
      // why: applied twice; the closed panel's 0% minimum lands a frame later
      const reset = () =>
        groupRef.current?.setLayout({
          [AGENT_SESSION_PANEL_ID]: 100,
          [ARTIFACT_PANEL_ID]: 0,
        });
      reset();
      const frame = requestAnimationFrame(reset);
      return () => cancelAnimationFrame(frame);
    }
    if (wide && rowWidth <= 0) return;
    if (splitting && !wasSplitting.current) {
      wasSplitting.current = true;
      const stored = readStoredAgentSessionWidth();
      if (stored !== null) chosenWidth.current = stored;
      if (!skipSlide.current) {
        const target = artifactPanelSplit(
          rowWidth,
          chosenWidth.current ?? undefined,
        ).panelPercent;
        setSlideWidth((target / 100) * rowWidth);
        return slideTo(target, () => setSlideWidth(null));
      }
      skipSlide.current = false;
    }
    if (!splitting) wasSplitting.current = false;
    const apply = () => {
      if (!splitting) {
        groupRef.current?.setLayout({
          [AGENT_SESSION_PANEL_ID]: 100,
          [ARTIFACT_PANEL_ID]: 0,
        });
        return;
      }
      const split = artifactPanelSplit(
        rowWidth,
        chosenWidth.current ?? undefined,
      );
      groupRef.current?.setLayout({
        [AGENT_SESSION_PANEL_ID]: split.agentSessionPercent,
        [ARTIFACT_PANEL_ID]: split.panelPercent,
      });
    };
    apply();
    // why: applied again a frame later so a remembered width isn't clamped
    const frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [panelOpen, closing, wide, rowWidth, splitting, reduceMotion]);

  const handleLayoutChanged = useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      if (!meta.isUserInteraction || rowWidth <= 0) return;
      const agentSessionPercent = layout[AGENT_SESSION_PANEL_ID];
      if (typeof agentSessionPercent !== "number") return;
      chosenWidth.current = agentSessionWidthFromPercent(
        agentSessionPercent,
        rowWidth,
      );
      storeAgentSessionWidth(chosenWidth.current);
    },
    [rowWidth],
  );

  // why: reset is off, so a double-click clears the stored width instead of rewriting it
  const resetSplit = useCallback(() => {
    chosenWidth.current = null;
    clearStoredAgentSessionWidth();
    const reset = artifactPanelSplit(rowWidth);
    groupRef.current?.setLayout({
      [AGENT_SESSION_PANEL_ID]: reset.agentSessionPercent,
      [ARTIFACT_PANEL_ID]: reset.panelPercent,
    });
  }, [rowWidth]);

  const split = artifactPanelSplit(rowWidth);
  const agentSessionPercent = splitShown
    ? `${split.agentSessionPercent}%`
    : "100%";
  const panelPercent = splitShown ? `${split.panelPercent}%` : "0%";
  // why: the minimums would clamp a sliding split
  const sliding = slideWidth !== null || closing;
  const agentSessionMinPercent =
    splitShown && !sliding ? `${split.agentSessionMinPercent}%` : "0%";
  const panelMinPercent =
    splitShown && !sliding ? `${split.panelMinPercent}%` : "0%";

  const aside = splitShown && (
    <aside
      data-presentation={fullScreen ? "full-screen" : "split"}
      style={slideWidth !== null ? { width: slideWidth } : undefined}
      className={cn(
        "flex flex-col overflow-hidden bg-background",
        fullScreen
          ? "fixed inset-0 z-50"
          : cn(
              // why: above the top bar's blurred edge, which would hide the top border
              "relative z-10 h-full rounded-tl-xl border-t border-l",
              slideWidth === null && "w-full",
            ),
      )}
    >
      {panel ?? closingPanel}
    </aside>
  );

  // why: the divider mounts only while split; a hidden one is still focusable
  return (
    <SidePanelCoversSessionContext value={!splitting}>
      <div ref={rowRef} className={ROW_CLASS}>
        <ResizablePanelGroup
          orientation="horizontal"
          groupRef={groupRef}
          onLayoutChanged={handleLayoutChanged}
          className="size-full"
        >
          <ResizablePanel
            id={AGENT_SESSION_PANEL_ID}
            defaultSize={agentSessionPercent}
            minSize={agentSessionMinPercent}
            style={{ overflow: "hidden" }}
          >
            {children}
          </ResizablePanel>
          {splitShown && !sliding && (
            <ResizableHandle
              withHandle
              // why: the panel's own left border draws the divider so its corner can round; z-20 keeps the grip above the panel's z-10
              className="z-20 bg-transparent animate-in fade-in duration-200"
              aria-label="Resize the panel"
              disableDoubleClick
              onDoubleClick={resetSplit}
            />
          )}
          <ResizablePanel
            id={ARTIFACT_PANEL_ID}
            elementRef={artifactPanelRef}
            defaultSize={panelPercent}
            minSize={panelMinPercent}
            style={{ overflow: "hidden" }}
          >
            {aside}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      {covers && (
        <Sheet
          open={Boolean(panel)}
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
        >
          <SheetContent
            side="right"
            aria-describedby={undefined}
            // why: each panel has its own Close button
            className={cn(
              "gap-0 p-0 [&>button]:hidden",
              fullScreen ? "w-full border-l-0 sm:max-w-none" : "w-[85%]",
            )}
            // why: focusing the Close button would pop its tooltip open
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              openerRef.current = document.activeElement;
              if (event.currentTarget instanceof HTMLElement)
                event.currentTarget.focus();
            }}
            // why: with no SheetTrigger, Radix would drop focus on close
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (openerRef.current instanceof HTMLElement)
                openerRef.current.focus();
              setClosingPanel(null);
            }}
          >
            <SheetTitle className="sr-only">Session side panel</SheetTitle>
            {panel ?? closingPanel}
          </SheetContent>
        </Sheet>
      )}
    </SidePanelCoversSessionContext>
  );
}
