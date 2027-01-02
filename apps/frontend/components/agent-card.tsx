import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { AgentResponse, Provider } from "@platypus/schemas";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentAvatarGroup } from "@/components/agent-avatar-group";
import {
  CardDetails,
  CardLayout,
  DetailRow,
  NameList,
  type DetailNames,
} from "@/components/card-layout";
import { OrganizationBadge } from "@/components/organization-badge";
import { PinnedMark } from "@/components/pinned-mark";
import type { Serialized } from "@/lib/api-write";
import { describeModel } from "@/lib/model-config";

type CardAgent = Serialized<AgentResponse>;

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
  return (
    <CardDetails name={agent.name}>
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
                <AgentAvatar agent={subAgent} className="size-4" decorative />
                <span className="min-w-0">{subAgent.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          "None"
        )}
      </DetailRow>
    </CardDetails>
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
    <CardLayout
      media={
        <AgentAvatar
          agent={agent}
          className="size-10 shrink-0"
          decorative
          replying={agent.isRunning}
        />
      }
      name={agent.name}
      marks={
        <>
          {agent.isPinned && <PinnedMark />}
          {opening && (
            <Loader2
              aria-hidden
              className="size-3.5 shrink-0 animate-spin text-muted-foreground"
            />
          )}
        </>
      }
      subtitle={
        <div className="truncate text-xs text-muted-foreground" title={modelId}>
          {modelId}
        </div>
      }
      actions={
        <>
          <AgentDetails
            agent={agent}
            providers={providers}
            toolSets={toolSets}
            skills={skills}
            subAgents={subAgents}
          />
          {menu}
        </>
      }
      description={agent.description}
      footer={
        <>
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
        </>
      }
    />
  );
}
