"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AgentSessionStatus, PlatypusUIMessage } from "@platypus/schemas";
import { useRefreshEvery } from "@/hooks/use-refresh-every";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentSessionListEntity, type Scope } from "@/lib/api-write";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import {
  delegatedTaskInfoById,
  waitingTaskResults,
  type DelegatedTaskInfo,
} from "@/lib/delegated-tasks";
import type { InboxEntryView } from "@/lib/agent-session-inbox";

type DelegatedSessionRow = {
  id: string;
  status?: AgentSessionStatus;
  agentId?: string;
  labelText?: string;
};

type DelegatedSessionList = {
  results: DelegatedSessionRow[];
  totalCount: number;
};

export type RunningTask = {
  id: string;
  agentName: string;
  task: string;
};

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

  const anyRunning =
    allRows.some((row) => row.status === "running") || runningRows.length > 0;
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
    const ids = new Set<string>();
    for (const message of messages) {
      const mapping = message.metadata?.delegatedSessions;
      if (!mapping) continue;
      for (const id of Object.values(mapping)) {
        if (id) ids.add(id);
      }
    }
    return [...ids].sort().join("\n");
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

  const delegatedStatusKey = useMemo(() => {
    const statuses = new Map<string, AgentSessionStatus>();
    for (const row of allRows) {
      if (row.status) statuses.set(row.id, row.status);
    }
    for (const row of runningRows) {
      statuses.set(row.id, "running");
    }
    return [...statuses.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, status]) => `${id}\u0000${status}`)
      .join("\n");
  }, [allRows, runningRows]);
  const delegatedSessionStatuses = useMemo(() => {
    const statuses = new Map<string, AgentSessionStatus>();
    if (!delegatedStatusKey) return statuses;
    for (const line of delegatedStatusKey.split("\n")) {
      const split = line.lastIndexOf("\u0000");
      statuses.set(
        line.slice(0, split),
        line.slice(split + 1) as AgentSessionStatus,
      );
    }
    return statuses;
  }, [delegatedStatusKey]);

  const runningSessions = useMemo(() => {
    const byId = new Map<string, DelegatedSessionRow>();
    for (const row of allRows) {
      if (row.status === "running") byId.set(row.id, row);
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
    () =>
      messages.length > 0
        ? delegatedTaskInfoById(messages)
        : new Map<string, DelegatedTaskInfo>(),
    [messages],
  );
  const agentNames = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent.name])),
    [agents],
  );
  const runningTasks = useMemo<RunningTask[]>(
    () =>
      runningSessions.map((session) => {
        const info = taskInfo.get(session.id);
        const agentName =
          (session.agentId ? agentNames.get(session.agentId) : undefined) ??
          info?.agentName ??
          "Agent";
        return {
          id: session.id,
          agentName,
          task: info?.task?.trim() || session.labelText || "Task",
        };
      }),
    [runningSessions, taskInfo, agentNames],
  );

  const waitingResultIdKey = useMemo(() => {
    const ids = waitingTaskResults(inboxEntries, messages).flatMap(
      ({ taskAgentSessionId }) => taskAgentSessionId ?? [],
    );
    return [...new Set(ids)].sort().join("\n");
  }, [inboxEntries, messages]);
  const waitingResultIds = useMemo(
    () => new Set(waitingResultIdKey.split("\n").filter((id) => id.length > 0)),
    [waitingResultIdKey],
  );

  return {
    delegatedSessionIds,
    lastMessageDelegatedSessionIds,
    delegatedSessionStatuses,
    runningTasks,
    waitingResultIds,
    refresh,
  };
}
