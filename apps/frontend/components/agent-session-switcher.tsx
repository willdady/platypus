"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Check, History, Loader2, Network } from "lucide-react";
import type { AgentSessionListItem } from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import {
  agentSessionListEntity,
  type Scope,
  type Serialized,
} from "@/lib/api-write";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { workspaceRoutes } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type SessionList = {
  results: AgentSessionListItem[];
  totalCount?: number;
};

type SerializedSessionList = Serialized<SessionList>;
type SessionRow = Serialized<AgentSessionListItem>;

export type SwitcherCurrentSession = {
  id: string;
  label: string;
  isA2A?: boolean;
  a2aClientName?: string | null;
};

function isListRunning(list: SerializedSessionList | undefined): boolean {
  return (list?.results ?? []).some((session) => session.status === "running");
}

function NetworkIcon({ client }: { client: string }) {
  return (
    <Network
      className="size-3 shrink-0 text-muted-foreground"
      role="img"
      aria-label={`Over A2A from ${client}`}
    >
      <title>{`Over A2A from ${client}`}</title>
    </Network>
  );
}

export function AgentSessionSwitcher({
  orgId,
  workspaceId,
  agentId,
  currentSession,
  turnInFlight = false,
  disabled = false,
}: {
  orgId: string;
  workspaceId: string;
  agentId?: string;
  currentSession: SwitcherCurrentSession;
  turnInFlight?: boolean;
  disabled?: boolean;
}) {
  const scope: Scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);
  const latestLists = useRef<{
    running?: SerializedSessionList;
    recent?: SerializedSessionList;
  }>({});

  const listConfig = {
    refreshInterval: (latest?: SerializedSessionList) =>
      isListRunning(latest) ||
      isListRunning(latestLists.current.running) ||
      isListRunning(latestLists.current.recent)
        ? AGENT_SESSION_LIST_POLL_INTERVAL_MS
        : 0,
  };

  const runningEntity = agentId
    ? agentSessionListEntity({
        agentId,
        kind: "interactive",
        status: "running",
        limit: 100,
      })
    : "sessions";
  const recentEntity = agentId
    ? agentSessionListEntity({ agentId, kind: "interactive", limit: 20 })
    : "sessions";

  const { data: runningData, mutate: mutateRunning } =
    useScopedSWR<SessionList>(runningEntity, agentId ? scope : null, {
      ...listConfig,
      keepPreviousData: true,
    });
  const { data: recentData, mutate: mutateRecent } = useScopedSWR<SessionList>(
    recentEntity,
    agentId ? scope : null,
    { ...listConfig, keepPreviousData: true },
  );

  latestLists.current = {
    running: runningData,
    recent: recentData,
  };

  const wasTurnInFlight = useRef(turnInFlight);
  useEffect(() => {
    if (wasTurnInFlight.current === turnInFlight) return;
    wasTurnInFlight.current = turnInFlight;
    void mutateRunning();
    void mutateRecent();
  }, [turnInFlight, mutateRunning, mutateRecent]);

  const runningRows =
    runningData?.results.filter((session) => session.status === "running") ??
    [];
  const recentRows = recentData?.results ?? [];

  const seen = new Set([currentSession.id]);
  const replying: SessionRow[] = [];
  for (const session of runningRows) {
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    replying.push(session);
  }
  const recent: SessionRow[] = [];
  for (const session of recentRows) {
    if (recent.length === 5) break;
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    recent.push(session);
  }

  const sessionItem = (session: SessionRow) => {
    const isA2A = session.a2aClientName !== undefined;
    const client = session.a2aClientName ?? "A2A client";
    return (
      <DropdownMenuItem key={session.id} asChild>
        <Link
          href={routes.sessions.detail(session.id)}
          className="flex min-w-0 items-center gap-2"
        >
          {isA2A && <NetworkIcon client={client} />}
          <span className="truncate">{agentSessionLabel(session)}</span>
        </Link>
      </DropdownMenuItem>
    );
  };

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7" disabled={disabled}>
          {replying.length > 0 && (
            <Loader2
              className="size-3 shrink-0 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          )}
          Sessions
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)]"
      >
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link
              href={routes.sessions.detail(currentSession.id)}
              aria-current="page"
              className="flex min-w-0 items-center gap-2"
            >
              <Check className="size-3 shrink-0" aria-hidden="true" />
              {currentSession.isA2A && (
                <NetworkIcon
                  client={currentSession.a2aClientName ?? "A2A client"}
                />
              )}
              <span className="truncate">{currentSession.label}</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        {replying.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Replying now
            </DropdownMenuLabel>
            <DropdownMenuGroup>{replying.map(sessionItem)}</DropdownMenuGroup>
          </>
        )}

        {recent.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Recent
            </DropdownMenuLabel>
            <DropdownMenuGroup>{recent.map(sessionItem)}</DropdownMenuGroup>
          </>
        )}

        <DropdownMenuSeparator />
        {agentId ? (
          <DropdownMenuItem asChild>
            <Link href={routes.agents.history(agentId)}>
              <History /> History
            </Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled>
            <History /> History
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
