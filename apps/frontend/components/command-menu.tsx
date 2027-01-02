"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Unplug,
  Wrench,
  Settings,
  ArrowLeftRight,
  Home,
  Info,
  Bot,
  BotMessageSquare,
  Sparkles,
  KanbanSquare,
  FileText,
  Zap,
  Radio,
  BookOpen,
  History,
  RotateCw,
  User,
} from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { AgentAvatar } from "@/components/agent-avatar";
import { useAuth } from "@/components/auth-provider";
import { canOpenOrgSettings } from "@/lib/authorization";
import { splitPinned } from "@/lib/pinned-agents";
import type { Agent, KanbanBoard, Trigger } from "@platypus/schemas";
import { useNewSessionButton } from "@/hooks/use-new-session-button";
import { useWorkspaceOpenAgent } from "@/hooks/use-workspace-open-agent";
import { useScopedList } from "@/hooks/use-scoped-list";
import { orgRoutes, userRoutes, workspaceRoutes } from "@/lib/routes";
import { triggerListEntity, type Serialized } from "@/lib/api-write";

// why: an item, not ListError, so Retry stays keyboard-reachable
function RetryReadItem({
  subject,
  onRetry,
}: {
  subject: string;
  onRetry: () => void;
}) {
  return (
    <CommandItem onSelect={() => onRetry()}>
      <RotateCw />
      <span>Couldn&apos;t load {subject}. Retry</span>
    </CommandItem>
  );
}

type CommandMenuProps = {
  orgId: string;
  workspaceId: string;
};

export function CommandMenu({ orgId, workspaceId }: CommandMenuProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { actor } = useAuth();
  const routes = workspaceRoutes(orgId, workspaceId);
  const scope = { orgId, workspaceId };
  const opener = useWorkspaceOpenAgent();
  const { newSessionButton } = useNewSessionButton();

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    mutate: mutateAgents,
  } = useScopedList<Agent>("agents", scope);

  const { pinned: pinnedAgents, unpinned: unpinnedAgents } =
    splitPinned(agents);

  const {
    data: boardsData,
    results: boards,
    error: boardsError,
    mutate: mutateBoards,
  } = useScopedList<KanbanBoard>("boards", scope);

  const {
    data: triggersData,
    results: triggers,
    error: triggersError,
    mutate: mutateTriggers,
  } = useScopedList<Trigger>(triggerListEntity(), scope);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const runCommand = useCallback((command: () => unknown) => {
    setOpen(false);
    command();
  }, []);

  const renderAgentItem = (agent: Serialized<Agent>) => (
    <CommandItem
      key={agent.id}
      onSelect={() => {
        runCommand(() =>
          opener
            ? opener.openAgent(agent.id)
            : router.push(routes.agents.sessions(agent.id)),
        );
      }}
    >
      <AgentAvatar agent={agent} className="size-4" decorative />
      <span>{agent.name}</span>
    </CommandItem>
  );

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Type a command or search..." />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        {newSessionButton && (
          <CommandGroup>
            <CommandItem
              onSelect={() => {
                runCommand(() => newSessionButton.click());
              }}
            >
              <BotMessageSquare />
              <span>New session</span>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Go to">
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.root));
            }}
          >
            <Home />
            <span>Home</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.boards.root));
            }}
          >
            <KanbanSquare />
            <span>Boards</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.artifacts.root));
            }}
          >
            <FileText />
            <span>Artifacts</span>
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Actions">
          {canOpenOrgSettings(actor) && (
            <CommandItem
              onSelect={() => {
                runCommand(() => router.push(orgRoutes(orgId).root));
              }}
            >
              <ArrowLeftRight />
              <span>All workspaces</span>
            </CommandItem>
          )}
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.agents.create));
            }}
          >
            <Bot />
            <span>Create agent</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.skills.create));
            }}
          >
            <Sparkles />
            <span>Create skill</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.boards.create));
            }}
          >
            <KanbanSquare />
            <span>Create board</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.triggers.create));
            }}
          >
            <Zap />
            <span>Create trigger</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.triggerRuns.root));
            }}
          >
            <History />
            <span>Trigger runs</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.settings.createWebhook));
            }}
          >
            <Radio />
            <span>Add webhook</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(userRoutes.profile));
            }}
          >
            <User />
            <span>Profile</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.settings.root));
            }}
          >
            <Settings />
            <span>Workspace settings</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.settings.providers));
            }}
          >
            <Unplug />
            <span>Providers</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.settings.mcp));
            }}
          >
            <Wrench />
            <span>MCP servers</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() =>
                window.open(
                  "https://docs.platypus.chat",
                  "_blank",
                  "noopener,noreferrer",
                ),
              );
            }}
          >
            <BookOpen />
            <span>Docs</span>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              runCommand(() => router.push(routes.settings.about));
            }}
          >
            <Info />
            <span>About</span>
          </CommandItem>
        </CommandGroup>
        {!!agentsError && !agentsData && (
          <CommandGroup heading="Agents">
            <RetryReadItem subject="agents" onRetry={() => mutateAgents()} />
          </CommandGroup>
        )}
        {pinnedAgents.length > 0 && (
          <CommandGroup heading="Pinned agents">
            {pinnedAgents.map(renderAgentItem)}
          </CommandGroup>
        )}
        {unpinnedAgents.length > 0 && (
          <CommandGroup heading="Agents">
            {unpinnedAgents.map(renderAgentItem)}
          </CommandGroup>
        )}
        {!!boardsError && !boardsData && (
          <CommandGroup heading="Boards">
            <RetryReadItem subject="boards" onRetry={() => mutateBoards()} />
          </CommandGroup>
        )}
        {boards.length > 0 && (
          <CommandGroup heading="Boards">
            {boards.map((board) => (
              <CommandItem
                key={board.id}
                onSelect={() => {
                  runCommand(() => router.push(routes.boards.detail(board.id)));
                }}
              >
                <KanbanSquare />
                <span>{board.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!triggersError && !triggersData && (
          <CommandGroup heading="Triggers">
            <RetryReadItem
              subject="triggers"
              onRetry={() => mutateTriggers()}
            />
          </CommandGroup>
        )}
        {triggers.length > 0 && (
          <CommandGroup heading="Triggers">
            {triggers.map((trigger) => (
              <CommandItem
                key={trigger.id}
                onSelect={() => {
                  runCommand(() =>
                    router.push(routes.triggers.detail(trigger.id)),
                  );
                }}
              >
                <Zap />
                <span>{trigger.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
