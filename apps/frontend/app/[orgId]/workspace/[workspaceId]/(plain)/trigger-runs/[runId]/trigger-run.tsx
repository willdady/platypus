"use client";

import { use, useCallback, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import type {
  AgentResponse,
  ArchivedAgent,
  RunEvent,
  TriggerRunDetailResponse,
} from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useRevalidateOnRestore } from "@/hooks/use-revalidate-on-restore";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useAgentSessionPages } from "@/hooks/use-agent-session-pages";
import { useAgentSessionDeleteFlow } from "@/hooks/use-agent-session-delete-flow";
import { TriggerRunRow } from "@/components/trigger-run-row";
import { RunTimeline } from "@/components/run-timeline";
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { ListError } from "@/components/list-state";
import { Skeleton } from "@/components/ui/skeleton";
import { TriggerRunRowSkeleton } from "@/components/trigger-run-row-skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { AgentSessionDeleteDialog } from "@/components/agent-session-delete-dialog";
import { AgentSessionRow } from "@/components/agent-session-row";
import { PageHeader } from "@/components/page-header";
import { useAuth } from "@/components/auth-provider";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import { agentSessionLabel } from "@/lib/agent-session-label";
import type { Serialized } from "@/lib/api-write";
import { canChangeAgentSession } from "@/lib/authorization";
import { fetcher } from "@/lib/utils";
import { workspaceRoutes } from "@/lib/routes";
import { mergeRunEvents, nextSinceSeq } from "@/lib/run-timeline";

export const RUN_DETAIL_POLL_MS = 5_000;

export const RUN_DETAIL_ERROR_NOTICE =
  "This run could not be read. It may have been pruned by the trigger's Max runs to keep, or it belongs to another workspace.";

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide mb-2">
      {children}
    </h2>
  );
}

function TriggerRunDetailPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string; runId: string }>;
}) {
  const { orgId, workspaceId, runId } = use(params);
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const { ownsWorkspace } = useAuth();
  const canDelete = canChangeAgentSession(ownsWorkspace);

  // why: the fetcher reads this across polls; SWR's returned data is what renders
  const heldEvents = useRef<RunEvent[]>([]);

  const fetchIncrementally = useCallback(
    async (url: string): Promise<Serialized<TriggerRunDetailResponse>> => {
      const sinceSeq = nextSinceSeq(heldEvents.current);
      const page = await fetcher<Serialized<TriggerRunDetailResponse>>(
        sinceSeq === undefined ? url : `${url}?sinceSeq=${sinceSeq}`,
      );
      heldEvents.current = mergeRunEvents(heldEvents.current, page.events);
      return { run: page.run, events: heldEvents.current };
    },
    [],
  );

  const { data, error, mutate } = useScopedSWR<TriggerRunDetailResponse>(
    `trigger-runs/${runId}`,
    scope,
    {
      fetcher: fetchIncrementally,
      refreshInterval: (latest) =>
        latest?.run.status === "running" || latest?.run.status === "pending"
          ? RUN_DETAIL_POLL_MS
          : 0,
      refreshWhenHidden: false,
      revalidateOnFocus: false,
    },
  );

  useRevalidateOnRestore(() => void mutate());

  const runIsLive =
    data?.run.status === "running" || data?.run.status === "pending";
  const {
    results: delegatedResults,
    error: delegatedError,
    loaded: delegatedLoaded,
    mutate: mutateDelegated,
  } = useAgentSessionPages({
    scope,
    params: { parentAgentSessionId: runId },
    pageSize: 100,
    fetchAll: true,
    refreshInterval: runIsLive ? RUN_DETAIL_POLL_MS : 0,
  });
  const wasRunLive = useRef(runIsLive);
  useEffect(() => {
    const ended = wasRunLive.current && !runIsLive;
    wasRunLive.current = runIsLive;
    if (ended) void mutateDelegated();
  }, [runIsLive, mutateDelegated]);

  const hasDelegatedTasks = delegatedResults.length > 0;
  const {
    results: agents,
    data: agentsData,
    error: agentsError,
  } = useScopedList<AgentResponse>("agents", hasDelegatedTasks ? scope : null);
  const {
    results: archivedAgents,
    data: archivedAgentsData,
    error: archivedAgentsError,
  } = useScopedList<ArchivedAgent>(
    ARCHIVED_AGENTS_ENTITY,
    hasDelegatedTasks ? scope : null,
  );
  const agentNamesLoaded =
    !hasDelegatedTasks ||
    ((agentsData !== undefined || agentsError !== undefined) &&
      (archivedAgentsData !== undefined || archivedAgentsError !== undefined));
  const agentNames = useMemo(
    () =>
      new Map(
        [...agents, ...archivedAgents].map((agent) => [agent.id, agent.name]),
      ),
    [agents, archivedAgents],
  );
  const delegatedTasks = useMemo(
    () =>
      // why: the API lists newest first; reversing first keeps its order for tasks created in the same millisecond
      [...delegatedResults]
        .reverse()
        .sort(
          (a, b) =>
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        ),
    [delegatedResults],
  );

  const deleteFlow = useAgentSessionDeleteFlow({
    scope,
    refreshLists: () => [mutateDelegated()],
  });

  return (
    <div className="flex justify-center py-8">
      <div className="w-full px-4 md:px-8 xl:w-4/5 max-w-4xl">
        <PageHeader
          title="Trigger run"
          description="What this run concluded, and where its time went."
        />

        {error && !data ? (
          <FetchErrorNotice
            error={error}
            subject="run"
            description={RUN_DETAIL_ERROR_NOTICE}
            backHref={workspaceRoutes(orgId, workspaceId).triggerRuns.root}
            backLabel="Trigger runs"
            onRetry={() => void mutate()}
          />
        ) : data ? (
          <div className="flex flex-col gap-6">
            <div className="border rounded-lg">
              <TriggerRunRow
                run={data.run}
                orgId={orgId}
                workspaceId={workspaceId}
                linkToDetail={false}
              />
            </div>

            {data.run.finalText && (
              <section>
                <SectionHeading>Response</SectionHeading>
                <div className="border rounded-lg p-4">
                  <Message
                    from="assistant"
                    className="max-w-full sm:max-w-full [&>div]:flex-1"
                  >
                    <MessageContent className="w-full max-w-full">
                      <MessageResponse>{data.run.finalText}</MessageResponse>
                    </MessageContent>
                  </Message>
                </div>
              </section>
            )}

            {Boolean(delegatedError) && !delegatedLoaded && (
              <section>
                <SectionHeading>Delegated tasks</SectionHeading>
                <ListError
                  error={delegatedError}
                  subject="delegated tasks"
                  onRetry={() => void mutateDelegated()}
                />
              </section>
            )}

            {delegatedTasks.length > 0 && agentNamesLoaded && (
              <section>
                <SectionHeading>Delegated tasks</SectionHeading>
                <div className="border rounded-lg p-1">
                  <ul
                    aria-label="Delegated tasks"
                    className="flex flex-col gap-0.5"
                  >
                    {delegatedTasks.map((task) => {
                      const agentName = task.agentId
                        ? agentNames.get(task.agentId)
                        : undefined;
                      return (
                        <AgentSessionRow
                          key={task.id}
                          session={task}
                          href={workspaceRoutes(
                            orgId,
                            workspaceId,
                          ).sessions.detail(task.id)}
                          counterpart={
                            agentName ? `to ${agentName}` : undefined
                          }
                          showStateLabel
                          canDelete={canDelete}
                          onDelete={deleteFlow.request}
                        />
                      );
                    })}
                  </ul>
                </div>
              </section>
            )}

            <section>
              <SectionHeading>Timeline</SectionHeading>
              <RunTimeline
                events={data.events}
                runStatus={data.run.status}
                eventsTruncated={data.run.eventsTruncated}
              />
            </section>
          </div>
        ) : (
          <LoadingRegion
            label="Loading trigger run"
            className="flex flex-col gap-6"
          >
            <div className="border rounded-lg">
              <TriggerRunRowSkeleton />
            </div>
            <section>
              <div className="flex h-5 items-center mb-2">
                <Skeleton className="h-3.5 w-20" />
              </div>
              <Skeleton className="h-40 w-full rounded-lg" />
            </section>
          </LoadingRegion>
        )}
      </div>
      <AgentSessionDeleteDialog
        scope={scope}
        agentSessionId={deleteFlow.target?.id}
        name={
          deleteFlow.target ? agentSessionLabel(deleteFlow.target) : undefined
        }
        {...deleteFlow.dialogProps}
      />
    </div>
  );
}

export default TriggerRunDetailPage;
