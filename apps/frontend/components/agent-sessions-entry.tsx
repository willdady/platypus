"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { History } from "lucide-react";
import type { Agent, AgentSessionListItem } from "@platypus/schemas";
import { AgentNotFound } from "@/components/agent-not-found";
import { EmptyCard } from "@/components/empty-card";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentSessionListEntity } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";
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
  const { ownsWorkspace } = useAuth();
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

  const sessionsEntity = agentSessionListEntity({
    agentId,
    kind: "interactive",
    limit: 1,
  });
  const [freshEntity, setFreshEntity] = useState<string | null>(null);
  const {
    data: sessionsData,
    error: sessionsError,
    isLoading: sessionsLoading,
    mutate,
  } = useScopedSWR<SessionList>(sessionsEntity, scope, {
    revalidateOnMount: true,
    dedupingInterval: 0,
    onSuccess: () => setFreshEntity(sessionsEntity),
  });
  const sessionsFresh = freshEntity === sessionsEntity;
  const firstSession = sessionsFresh ? sessionsData?.results[0] : undefined;

  useEffect(() => {
    if (redirected.current || !agent || !sessionsData || !sessionsFresh) return;
    if (firstSession) {
      redirected.current = true;
      router.replace(routes.sessions.detail(firstSession.id));
    } else if (ownsWorkspace) {
      redirected.current = true;
      router.replace(routes.sessions.forAgent(agentId));
    }
  }, [
    agent,
    sessionsData,
    sessionsFresh,
    firstSession,
    ownsWorkspace,
    router,
    routes,
    agentId,
  ]);

  if (agent === null) {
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
    !agent ||
    !sessionsData ||
    sessionsLoading ||
    !sessionsFresh ||
    firstSession ||
    ownsWorkspace
  ) {
    return (
      <LoadingRegion
        label="Loading sessions"
        className="px-4 md:px-8 py-8 max-w-4xl mx-auto"
      >
        <Skeleton className="h-40 w-full rounded-lg" />
      </LoadingRegion>
    );
  }

  return (
    <div className="px-4 md:px-8 py-8 max-w-4xl mx-auto">
      <EmptyCard
        icon={<History />}
        title="No sessions yet"
        description="History lists every Session this Agent has, including those A2A clients started."
        action={
          <Button asChild variant="outline">
            <Link href={routes.agents.history(agentId)}>History</Link>
          </Button>
        }
      />
    </div>
  );
}
