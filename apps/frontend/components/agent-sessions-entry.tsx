"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageSquare } from "lucide-react";
import type {
  Agent,
  AgentResponse,
  AgentSessionListItem,
  ArchivedAgent,
} from "@platypus/schemas";
import { AgentNotFound } from "@/components/agent-not-found";
import { EmptyCard } from "@/components/empty-card";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { ListError } from "@/components/list-state";
import { AgentSessionSkeleton } from "@/components/agent-session-skeleton";
import { useAuth } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { latestAgentSessionEntity } from "@/lib/api-write";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import {
  SESSIONS_TRAY_PARAM,
  withSessionsTray,
  workspaceRoutes,
} from "@/lib/routes";
import { optionalFetcher } from "@/lib/utils";

type SessionList = { results: AgentSessionListItem[] };

export function AgentSessionsEntry({
  orgId,
  workspaceId,
  agentId,
}: {
  orgId: string;
  workspaceId: string;
  agentId: string;
}) {
  const router = useRouter();
  const trayOpen = useSearchParams().has(SESSIONS_TRAY_PARAM);
  const { ownsWorkspace, isAuthLoading } = useAuth();
  const scope = { orgId, workspaceId };
  const routes = useMemo(
    () => workspaceRoutes(orgId, workspaceId),
    [orgId, workspaceId],
  );
  const redirected = useRef(false);

  const {
    data: agent,
    error: agentError,
    isLoading: agentLoading,
  } = useScopedSWR<Agent | null>(`agents/${agentId}`, scope, {
    fetcher: optionalFetcher,
  });

  const {
    results: archivedAgents,
    data: archivedData,
    error: archivedError,
    isLoading: archivedLoading,
    mutate: mutateArchived,
  } = useScopedList<ArchivedAgent>(ARCHIVED_AGENTS_ENTITY, scope);
  const isArchived =
    agent === null && archivedAgents.some((row) => row.id === agentId);
  const canStartSession = ownsWorkspace && !isArchived;

  // why: the sidebar's list, already cached, tells an unused Agent apart before its Sessions load
  const { results: agents } = useScopedList<AgentResponse>("agents", scope);
  const neverUsed =
    agents.find((row) => row.id === agentId)?.lastActiveAt === null;

  const sessionsEntity = latestAgentSessionEntity(agentId, canStartSession);
  const [freshEntity, setFreshEntity] = useState<string | null>(null);
  const {
    data: sessionsData,
    error: sessionsError,
    isLoading: sessionsLoading,
    mutate,
  } = useScopedSWR<SessionList>(sessionsEntity, isAuthLoading ? null : scope, {
    revalidateOnMount: true,
    dedupingInterval: 0,
    onSuccess: () => setFreshEntity(sessionsEntity),
  });
  const sessionsFresh = freshEntity === sessionsEntity;
  const firstSession = sessionsFresh ? sessionsData?.results[0] : undefined;

  useEffect(() => {
    if (redirected.current || !sessionsData || !sessionsFresh) return;
    if (!agent && !isArchived) return;
    const open = (href: string) => {
      redirected.current = true;
      router.replace(trayOpen ? withSessionsTray(href, agentId) : href);
    };
    if (firstSession) {
      open(routes.sessions.detail(firstSession.id));
    } else if (canStartSession) {
      open(routes.sessions.forAgent(agentId));
    }
  }, [
    agent,
    sessionsData,
    sessionsFresh,
    firstSession,
    isArchived,
    canStartSession,
    trayOpen,
    router,
    routes,
    agentId,
  ]);

  // why: without the archived list, an archived Agent can't be told from a deleted one
  if (agent === null && archivedError && !archivedData) {
    return (
      <div className="px-4 md:px-8 py-8 max-w-4xl mx-auto">
        <FetchErrorNotice
          error={archivedError}
          subject="agent"
          backHref={routes.root}
          backLabel="Back to Workspace"
          onRetry={() => void mutateArchived()}
        />
      </div>
    );
  }

  if (agent === null && !isArchived && !archivedLoading) {
    return <AgentNotFound />;
  }

  if (agentError && !agent && !agentLoading) {
    return (
      <div className="px-4 md:px-8 py-8 max-w-4xl mx-auto">
        <FetchErrorNotice
          error={agentError}
          subject="agent"
          backHref={routes.root}
          backLabel="Back to Workspace"
        />
      </div>
    );
  }

  if (sessionsError && !sessionsFresh) {
    return (
      <div className="px-4 md:px-8 py-8 max-w-4xl mx-auto">
        <ListError
          error={sessionsError}
          subject="sessions"
          onRetry={() => void mutate()}
        />
      </div>
    );
  }

  if (
    (!agent && !isArchived) ||
    !sessionsData ||
    sessionsLoading ||
    !sessionsFresh ||
    firstSession ||
    canStartSession
  ) {
    return (
      // why: the Session screen's own skeleton, so the composer doesn't move after the redirect
      <AgentSessionSkeleton
        transcript={sessionsFresh ? Boolean(firstSession) : !neverUsed}
        readOnly={!isAuthLoading && !canStartSession}
      />
    );
  }

  return (
    <div className="px-4 md:px-8 py-8 max-w-4xl mx-auto">
      <EmptyCard
        icon={<MessageSquare />}
        title="No sessions yet"
        description="Sessions with this agent will appear here."
      />
    </div>
  );
}
