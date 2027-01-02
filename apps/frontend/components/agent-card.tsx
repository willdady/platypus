import { useState, type ReactNode } from "react";
import { Info, Loader2 } from "lucide-react";
import type { AgentResponse, Provider } from "@platypus/schemas";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentAvatarGroup } from "@/components/agent-avatar-group";
import { IconButtonSkeleton, SkeletonLine } from "@/components/list-skeletons";
import { OrganizationBadge } from "@/components/organization-badge";
import { PinnedMark } from "@/components/pinned-mark";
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
import type { Serialized } from "@/lib/api-write";
import { describeModel } from "@/lib/model-config";

type CardAgent = Serialized<AgentResponse>;

// why: a string is what to say while the names can't be listed
type DetailNames = readonly string[] | string;

function DetailRow({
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

function NameList({ names }: { names: DetailNames }) {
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

function ModelDetail({
  providers,
  providerId,
  reference,
}: {
  providers: readonly Serialized<Provider>[];
  providerId: string;
  reference: string;
}) {
  const model = describeModel(providers, providerId, reference);
  return (
    <>
      {model.id}
      {model.alias && (
        <span className="text-muted-foreground"> (alias {model.alias})</span>
      )}
      <div className="text-muted-foreground">
        {model.providerName ?? "Provider not available in this workspace"}
      </div>
    </>
  );
}

function AgentDetails({
  agent,
  providers,
  toolSets,
  skills,
  subAgents,
}: {
  agent: CardAgent;
  providers: readonly Serialized<Provider>[];
  toolSets: DetailNames;
  skills: DetailNames;
  subAgents: readonly CardAgent[];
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
              aria-label={`Details for ${agent.name}`}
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
        aria-label={`${agent.name} details`}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
        {...tooltip.content}
      >
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
          <DetailRow label="Model">
            <ModelDetail
              providers={providers}
              providerId={agent.providerId}
              reference={agent.modelId}
            />
          </DetailRow>
          {agent.fallbackProviderId && agent.fallbackModelId && (
            <DetailRow label="Fallback model">
              <ModelDetail
                providers={providers}
                providerId={agent.fallbackProviderId}
                reference={agent.fallbackModelId}
              />
            </DetailRow>
          )}
          <DetailRow label="Tool sets">
            <NameList names={toolSets} />
          </DetailRow>
          <DetailRow label="Skills">
            <NameList names={skills} />
          </DetailRow>
          <DetailRow label="Sub-agents">
            {subAgents.length ? (
              <ul className="flex flex-col gap-1">
                {subAgents.map((subAgent) => (
                  <li key={subAgent.id} className="flex items-center gap-1.5">
                    <AgentAvatar
                      agent={subAgent}
                      className="size-4"
                      decorative
                    />
                    <span className="min-w-0">{subAgent.name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              "None"
            )}
          </DetailRow>
        </dl>
      </PopoverContent>
    </Popover>
  );
}

export function AgentCard({
  agent,
  providers,
  toolSets,
  skills,
  subAgents,
  opening,
  menu,
}: {
  agent: CardAgent;
  providers: readonly Serialized<Provider>[];
  toolSets: DetailNames;
  skills: DetailNames;
  subAgents: readonly CardAgent[];
  opening: boolean;
  menu: ReactNode;
}) {
  const modelId = describeModel(providers, agent.providerId, agent.modelId).id;
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <AgentAvatar
          agent={agent}
          className="size-10 shrink-0"
          decorative
          replying={agent.isRunning}
        />
        <div className="min-w-0 flex-1">
          <ItemTitle className="max-w-full">
            <span className="truncate" title={agent.name}>
              {agent.name}
            </span>
            {agent.isPinned && <PinnedMark />}
            {opening && (
              <Loader2
                aria-hidden
                className="size-3.5 shrink-0 animate-spin text-muted-foreground"
              />
            )}
          </ItemTitle>
          <div
            className="truncate text-xs text-muted-foreground"
            title={modelId}
          >
            {modelId}
          </div>
        </div>
        <div className="-mr-2 flex shrink-0 self-start">
          <AgentDetails
            agent={agent}
            providers={providers}
            toolSets={toolSets}
            skills={skills}
            subAgents={subAgents}
          />
          {menu}
        </div>
      </div>
      <ItemDescription
        className="min-h-[2lh] text-xs"
        title={agent.description || undefined}
      >
        {agent.description || <em>No description</em>}
      </ItemDescription>
      <div className="mt-auto flex h-5 items-center justify-between gap-3 text-xs text-muted-foreground">
        {subAgents.length > 0 ? (
          <AgentAvatarGroup
            agents={subAgents}
            label="Can delegate to"
            className="border-card"
          />
        ) : (
          <span>No sub-agents</span>
        )}
        {agent.scope === "organization" && <OrganizationBadge />}
      </div>
    </div>
  );
}

export function AgentCardSkeleton() {
  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="flex-1">
          <SkeletonLine className="w-32" />
          <SkeletonLine lineClassName="h-4" className="h-3 w-24" />
        </div>
        <div
          data-testid="skeleton-card-actions"
          className="-mr-2 flex shrink-0 self-start"
        >
          <IconButtonSkeleton />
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
