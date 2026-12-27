import type {
  AgentResponse,
  ToolSet,
  Provider,
  Skill,
} from "@platypus/schemas";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { ChevronsUpDown, Pencil } from "lucide-react";
import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import type { Serialized } from "@/lib/api-write";
import { useAuth } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";

type AgentInfoDialogProps = {
  agent: Serialized<AgentResponse>;
  agents: Serialized<AgentResponse>[];
  toolSets: ToolSet[];
  skills: Serialized<Skill>[];
  providers: Serialized<Provider>[];
  onClose?: () => void;
};

export function AgentInfoDialog({
  agent,
  agents,
  toolSets,
  skills,
  providers,
  onClose,
}: AgentInfoDialogProps) {
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const router = useRouter();
  const params = useParams();
  const { actor } = useAuth();

  const orgId = params.orgId as string;
  const workspaceId = params.workspaceId as string;

  const provider = providers.find((p) => p.id === agent.providerId);

  const isShared = agent.scope === "organization";
  const canEdit = !isShared || canManageOrgSharedResource(actor);
  const editHref = isShared
    ? orgRoutes(orgId).settings.agentDetail(agent.id)
    : workspaceRoutes(orgId, workspaceId).agents.detail(agent.id);

  const handleEdit = () => {
    router.push(editHref);
  };

  return (
    <DialogContent
      className="sm:max-w-[600px] max-h-[80vh] flex flex-col"
      showCloseButton={false}
    >
      <DialogHeader>
        <DialogTitle>Agent information</DialogTitle>
        <DialogDescription>
          View the configuration for this agent.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 py-4 min-h-0 overflow-y-auto -mx-6 px-6">
        <div className="grid gap-2">
          <p className="text-sm leading-none font-medium">Provider</p>
          <div className="text-sm bg-muted p-2 rounded cursor-default">
            {provider?.name || "Unknown"}
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-sm leading-none font-medium">Model</p>
          <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
            {agent.modelId}
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-sm leading-none font-medium">Instructions</p>
          <div className="text-sm bg-muted p-2 rounded whitespace-pre-wrap break-words overflow-hidden cursor-default">
            {agent.instructions || "No instructions set"}
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-sm leading-none font-medium">Max Steps</p>
          <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
            {agent.maxSteps ?? "Not set"}
          </div>
        </div>
        {agent.inputPlaceholder && (
          <div className="grid gap-2">
            <p className="text-sm leading-none font-medium">
              Input Placeholder
            </p>
            <div className="text-sm bg-muted p-2 rounded cursor-default">
              {agent.inputPlaceholder}
            </div>
          </div>
        )}
        {toolSets.length > 0 && agent.toolSetIds.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm leading-none font-medium">Tools</p>
            <div className="flex flex-wrap gap-2">
              {agent.toolSetIds.map((id) => {
                const toolSet = toolSets.find((ts) => ts.id === id);
                return toolSet ? (
                  <Badge
                    key={id}
                    className="cursor-default"
                    variant="secondary"
                  >
                    {toolSet.name}
                  </Badge>
                ) : null;
              })}
            </div>
          </div>
        )}
        {skills.length > 0 && agent.skillIds.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm leading-none font-medium">Skills</p>
            <div className="flex flex-wrap gap-2">
              {agent.skillIds.map((id) => {
                const skill = skills.find((s) => s.id === id);
                return skill ? (
                  <Badge
                    key={id}
                    className="cursor-default"
                    variant="secondary"
                  >
                    {skill.name}
                  </Badge>
                ) : null;
              })}
            </div>
          </div>
        )}
        {agents.length > 0 && agent.subAgentIds.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm leading-none font-medium">Sub-Agents</p>
            <div className="flex flex-wrap gap-2">
              {agent.subAgentIds.map((id) => {
                const subAgent = agents.find((a) => a.id === id);
                return subAgent ? (
                  <Badge
                    key={id}
                    className="cursor-default"
                    variant="secondary"
                  >
                    {subAgent.name}
                  </Badge>
                ) : null;
              })}
            </div>
          </div>
        )}
        <Collapsible open={isAdvancedOpen} onOpenChange={setIsAdvancedOpen}>
          <CollapsibleTrigger asChild>
            <div className="flex text-sm justify-between items-center">
              <span className="cursor-default">Advanced settings</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Toggle advanced settings"
                aria-expanded={isAdvancedOpen}
              >
                <ChevronsUpDown />
              </Button>
            </div>
          </CollapsibleTrigger>
          <CollapsibleContent className="mb-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">Temperature</p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.temperature ?? "Not set"}
                </div>
              </div>
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">Seed</p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.seed ?? "Not set"}
                </div>
              </div>
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">Top-p</p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.topP ?? "Not set"}
                </div>
              </div>
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">Top-k</p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.topK ?? "Not set"}
                </div>
              </div>
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">
                  Presence Penalty
                </p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.presencePenalty ?? "Not set"}
                </div>
              </div>
              <div className="grid gap-2">
                <p className="text-sm leading-none font-medium">
                  Frequency Penalty
                </p>
                <div className="text-sm font-mono bg-muted p-2 rounded cursor-default">
                  {agent.frequencyPenalty ?? "Not set"}
                </div>
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <DialogFooter className={canEdit ? "sm:justify-between" : undefined}>
        {canEdit && (
          <Button variant="outline" onClick={handleEdit}>
            <Pencil /> Edit agent
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogFooter>
    </DialogContent>
  );
}
