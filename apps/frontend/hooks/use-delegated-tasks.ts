"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  delegatedCallsOf,
  type AgentSessionStatus,
  type DelegatedRequest,
  type PlatypusUIMessage,
} from "@platypus/schemas";
import { useRefreshEvery } from "@/hooks/use-refresh-every";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentSessionListEntity, type Scope } from "@/lib/api-write";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import {
  delegatedCallKey,
  delegatedTaskInfoByCall,
  waitingResultIdsOf,
  waitingTaskResults,
  type DelegatedTaskInfo,
} from "@/lib/delegated-tasks";
import type { DelegatedSessionState } from "@/lib/delegated-sessions";
import type { InboxEntryView } from "@/lib/agent-session-inbox";

type DelegatedSessionRow = {
  id: string;
  status?: AgentSessionStatus;
  agentId?: string;
  labelText?: string;
  requests?: DelegatedRequest[];
};

type DelegatedSessionList = {
  results: DelegatedSessionRow[];
  totalCount: number;
};

export type RunningTask = {
  // why: the request, because one Session can run several, one after another
  id: string;
  agentSessionId: string;
  agentName: string;
  task: string;
  // why: nothing works on it yet; it is about to start its own Turn
  waiting?: boolean;
  // why: further requests sent while it works, which its result or the next one answers
  added?: { id: string; task: string; waiting: boolean }[];
};

// why: a request sent too late waits between two Turns, when its Session does not run
function isUnfinished({ status, requests }: DelegatedSessionRow): boolean {
  return (
    status === "running" ||
    (requests ?? []).some((request) => request.status === "waiting")
  );
}

const EMPTY_ROWS: readonly DelegatedSessionRow[] = [];

export function useDelegatedTasks({
  scope,
  agentSessionId,
  sessionExists,
  messages,
  agents,
  inboxEntries,
  turnInFlight,
}: {
  scope: Scope;
  agentSessionId: string;
  sessionExists: boolean;
  messages: readonly PlatypusUIMessage[];
  agents: readonly { id: string; name: string }[];
  inboxEntries: readonly InboxEntryView[];
  turnInFlight: boolean;
}) {
  const allEntity = agentSessionListEntity({
    parentAgentSessionId: agentSessionId,
    limit: 100,
  });
  const allScope = sessionExists ? scope : null;
  const all = useScopedSWR<DelegatedSessionList>(allEntity, allScope, {
    dedupingInterval: 0,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
  const mutateAll = all.mutate;

  const allRows = all.data?.results ?? EMPTY_ROWS;
  const needsRunningList =
    sessionExists &&
    all.data !== undefined &&
    all.data.totalCount > all.data.results.length;

  const runningEntity = agentSessionListEntity({
    parentAgentSessionId: agentSessionId,
    status: "running",
    limit: 100,
  });
  const runningScope = needsRunningList ? scope : null;
  const running = useScopedSWR<DelegatedSessionList>(
    runningEntity,
    runningScope,
    {
      dedupingInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    },
  );
  const mutateRunning = running.mutate;
  const runningRows = needsRunningList
    ? (running.data?.results ?? EMPTY_ROWS)
    : EMPTY_ROWS;

  const loadError: unknown =
    (all.data ? undefined : all.error) ??
    (needsRunningList && !running.data ? running.error : undefined);

  const anyRunning = allRows.some(isUnfinished) || runningRows.length > 0;
  const pollInterval = anyRunning ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0;
  useRefreshEvery(allEntity, allScope, pollInterval);
  useRefreshEvery(runningEntity, runningScope, pollInterval);

  const refresh = useCallback(() => {
    if (!sessionExists) return Promise.resolve();
    const mutations = [mutateAll()];
    if (needsRunningList) mutations.push(mutateRunning());
    return Promise.allSettled(mutations).then(() => undefined);
  }, [sessionExists, mutateAll, mutateRunning, needsRunningList]);

  const delegatedIdsKey = useMemo(() => {
    // why: a further request to a known Session is new too, so each call counts and not only its Session
    const calls = messages.flatMap((message) =>
      delegatedCallsOf([message]).map((call) =>
        [message.id, ...call].join(" "),
      ),
    );
    return calls.sort().join("\n");
  }, [messages]);
  const previousIdsKey = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionExists) {
      previousIdsKey.current = null;
      return;
    }
    if (previousIdsKey.current === null) {
      previousIdsKey.current = delegatedIdsKey;
      return;
    }
    if (previousIdsKey.current !== delegatedIdsKey) {
      previousIdsKey.current = delegatedIdsKey;
      void refresh();
    }
  }, [sessionExists, delegatedIdsKey, refresh]);

  const previousTurnInFlight = useRef(turnInFlight);
  const [refreshPending, setRefreshPending] = useState(false);
  const refreshSequence = useRef(0);
  useLayoutEffect(() => {
    const wasRunning = previousTurnInFlight.current;
    previousTurnInFlight.current = turnInFlight;
    if (!wasRunning || turnInFlight || !sessionExists) return;
    const sequence = ++refreshSequence.current;
    setRefreshPending(true);
    void refresh().finally(() => {
      if (refreshSequence.current === sequence) setRefreshPending(false);
    });
  }, [turnInFlight, sessionExists, refresh]);

  const delegatedSessionIdKey = useMemo(() => {
    if (!all.data) return undefined;
    if (all.data.totalCount !== all.data.results.length) return undefined;
    return all.data.results.map((session) => session.id).join("\n");
  }, [all.data]);
  const delegatedSessionIds = useMemo(
    () =>
      delegatedSessionIdKey === undefined
        ? undefined
        : new Set(
            delegatedSessionIdKey.split("\n").filter((id) => id.length > 0),
          ),
    [delegatedSessionIdKey],
  );
  const lastMessageDelegatedSessionIds =
    turnInFlight || refreshPending ? undefined : delegatedSessionIds;

  const delegatedSessionsKey = useMemo(() => {
    const sessions = new Map<string, DelegatedSessionState>();
    for (const { id, status, requests } of [...allRows, ...runningRows]) {
      sessions.set(id, { status, requests });
    }
    return JSON.stringify(
      [...sessions].sort(([left], [right]) => left.localeCompare(right)),
    );
  }, [allRows, runningRows]);
  const delegatedSessions = useMemo(
    () =>
      new Map(
        JSON.parse(delegatedSessionsKey) as [string, DelegatedSessionState][],
      ),
    [delegatedSessionsKey],
  );

  const runningSessions = useMemo(() => {
    const byId = new Map<string, DelegatedSessionRow>();
    for (const row of allRows) {
      if (isUnfinished(row)) byId.set(row.id, row);
    }
    for (const row of runningRows) {
      const known = byId.get(row.id);
      byId.set(row.id, {
        ...known,
        ...row,
        id: row.id,
        status: "running",
      });
    }
    return [...byId.values()];
  }, [allRows, runningRows]);

  const taskInfo = useMemo<Map<string, DelegatedTaskInfo>>(
    () => delegatedTaskInfoByCall(messages),
    [messages],
  );
  const agentNames = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent.name])),
    [agents],
  );
  const runningTasks = useMemo<RunningTask[]>(
    () =>
      runningSessions.map((session) => {
        const requests = session.requests ?? [];
        const infoOf = (request: DelegatedRequest | undefined) =>
          taskInfo.get(
            request?.toolCallId
              ? delegatedCallKey(session.id, request.toolCallId)
              : session.id,
          );
        const unfinished = requests.filter(
          ({ status }) => status === "running" || status === "waiting",
        );
        const request =
          unfinished.findLast(
            ({ status, joined }) => status === "running" && !joined,
          ) ?? unfinished[0];
        const info = infoOf(request);
        const added = unfinished
          .filter((other) => other !== request)
          .map((other, index) => ({
            id: other.messageId ?? `${index}`,
            task: infoOf(other)?.task?.trim() || other.task || "Task",
            waiting: other.status === "waiting",
          }));
        const agentName =
          (session.agentId ? agentNames.get(session.agentId) : undefined) ??
          info?.agentName ??
          "Agent";
        // why: the label is the first request's text, which is wrong for any later one
        const label = requests.length > 1 ? undefined : session.labelText;
        return {
          id: request?.turnId ?? request?.messageId ?? session.id,
          agentSessionId: session.id,
          agentName,
          task: info?.task?.trim() || request?.task || label || "Task",
          ...(request?.status === "waiting" ? { waiting: true } : {}),
          ...(added.length > 0 ? { added } : {}),
        };
      }),
    [runningSessions, taskInfo, agentNames],
  );

  const waitingResultIdKey = useMemo(() => {
    const ids = waitingTaskResults(inboxEntries, messages).flatMap(
      waitingResultIdsOf,
    );
    return JSON.stringify([...new Set(ids)].sort());
  }, [inboxEntries, messages]);
  const waitingResultIds = useMemo(
    () => new Set(JSON.parse(waitingResultIdKey) as string[]),
    [waitingResultIdKey],
  );

  return {
    delegatedSessionIds,
    lastMessageDelegatedSessionIds,
    delegatedSessions,
    runningTasks,
    waitingResultIds,
    loadError,
    refresh,
  };
}
