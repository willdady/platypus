import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { agentSessionColumnClass } from "@/lib/artifact-panel-split";
import { cn } from "@/lib/utils";

// why: fixed widths, so every load draws the same shapes instead of flicker
const TURNS = [
  { user: "w-2/5", reply: ["w-full", "w-11/12", "w-3/5"] },
  { user: "w-1/3", reply: ["w-full", "w-4/5"] },
  { user: "w-1/2", reply: ["w-full", "w-full", "w-2/3"] },
];

// why: mirrors the Session view's containers, so the swap to the loaded page moves nothing
export function AgentSessionSkeleton({
  transcript,
  readOnly,
  panelOpen = false,
}: {
  transcript: boolean;
  readOnly: boolean;
  panelOpen?: boolean;
}) {
  return (
    <LoadingRegion
      label="Loading session"
      className={cn(
        "relative size-full flex flex-col overflow-hidden h-full",
        !transcript && "justify-center",
      )}
    >
      {transcript ? (
        <div className="flex-1 overflow-hidden p-4">
          <div className="flex justify-center">
            <div
              className={cn(
                "flex flex-col gap-4",
                agentSessionColumnClass(panelOpen),
              )}
              data-testid="agent-session-column"
            >
              {TURNS.map((turn, index) => (
                <div key={index} className="flex flex-col gap-4">
                  <div className="ml-auto flex w-full max-w-[85%] justify-end sm:max-w-[80%]">
                    <Skeleton className={cn("h-11 rounded-lg", turn.user)} />
                  </div>
                  <div className="flex w-full max-w-[85%] gap-2 sm:max-w-[80%]">
                    <Skeleton className="mt-0.5 size-6 shrink-0 rounded-full" />
                    <div className="flex flex-1 flex-col gap-2 pt-1">
                      {turn.reply.map((width, line) => (
                        <Skeleton key={line} className={cn("h-4", width)} />
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        // why: the empty conversation keeps its padding, which sets where the composer is centred
        <div className="p-4" />
      )}
      <div className="grid shrink-0 gap-4 p-4">
        <div className="flex justify-center min-w-0">
          <div
            className={cn(
              "relative min-w-0",
              agentSessionColumnClass(panelOpen),
            )}
            data-testid="agent-session-column"
          >
            {readOnly ? (
              <div className="flex items-center justify-center py-4 px-6 border rounded-lg bg-muted/50">
                <Skeleton className="h-5 w-72 max-w-full" />
              </div>
            ) : (
              <div
                className="border-input dark:bg-input/30 w-full rounded-md border shadow-xs"
                data-testid="composer-skeleton"
              >
                <div className={cn("p-3", transcript ? "h-16" : "h-24")}>
                  <Skeleton className="h-4 w-48 max-w-full" />
                </div>
                <div className="flex items-center justify-between gap-1 px-3 pt-1.5 pb-3">
                  <div className="flex items-center gap-1">
                    <Skeleton className="size-8" />
                    <Skeleton className="size-8" />
                    <Skeleton className="h-8 w-32" />
                    <Skeleton className="size-8" />
                  </div>
                  <Skeleton className="size-8" />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </LoadingRegion>
  );
}
