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
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentSessionListEntity, type Scope } from "@/lib/api-write";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { hasDelegatedSessions } from "@/lib/delegated-sessions";
import {
  delegatedTaskInfoById,
  waitingTaskResultSessionIds,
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
  messages,
  agents,
  inboxEntries,
  turnInFlight,
}: {
  scope: Scope;
  agentSessionId: string;
  messages: readonly PlatypusUIMessage[];
  agents: readonly { id: string; name: string }[];
  inboxEntries: readonly InboxEntryView[];
  turnInFlight: boolean;
}) {
  const active = useMemo(() => hasDelegatedSessions(messages), [messages]);
  const [pollInterval, setPollInterval] = useState(0);

  const all = useScopedSWR<DelegatedSessionList>(
    agentSessionListEntity({
      parentAgentSessionId: agentSessionId,
      limit: 100,
    }),
    active ? scope : null,
    {
      refreshInterval: pollInterval,
      dedupingInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    },
  );
  const mutateAll = all.mutate;

  const allRows = all.data?.results ?? EMPTY_ROWS;
  const needsRunningList =
    active &&
    all.data !== undefined &&
    all.data.totalCount > all.data.results.length;

  const running = useScopedSWR<DelegatedSessionList>(
    agentSessionListEntity({
      parentAgentSessionId: agentSessionId,
      status: "running",
      limit: 100,
    }),
    needsRunningList ? scope : null,
    {
      refreshInterval: pollInterval,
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
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPollInterval(anyRunning ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0);
  }, [anyRunning]);

  const refresh = useCallback(() => {
    if (!active) return Promise.resolve();
    const mutations = [mutateAll()];
    if (needsRunningList) mutations.push(mutateRunning());
    return Promise.allSettled(mutations).then(() => undefined);
  }, [active, mutateAll, mutateRunning, needsRunningList]);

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
    if (!active) {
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
  }, [active, delegatedIdsKey, refresh]);

  const previousTurnInFlight = useRef(turnInFlight);
  const [refreshPending, setRefreshPending] = useState(false);
  const refreshSequence = useRef(0);
  useLayoutEffect(() => {
    const wasRunning = previousTurnInFlight.current;
    previousTurnInFlight.current = turnInFlight;
    if (!wasRunning || turnInFlight || !active) return;
    const sequence = ++refreshSequence.current;
    setRefreshPending(true);
    void refresh().finally(() => {
      if (refreshSequence.current === sequence) setRefreshPending(false);
    });
  }, [turnInFlight, active, refresh]);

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

  const delegatedSessionStatuses = useMemo(() => {
    const statuses = new Map<string, AgentSessionStatus>();
    for (const row of allRows) {
      if (row.status) statuses.set(row.id, row.status);
    }
    for (const row of runningRows) {
      statuses.set(row.id, "running");
    }
    return statuses;
  }, [allRows, runningRows]);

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
      active
        ? delegatedTaskInfoById(messages)
        : new Map<string, DelegatedTaskInfo>(),
    [active, messages],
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

  const waitingResultIds = useMemo(
    () => waitingTaskResultSessionIds(inboxEntries, messages),
    [inboxEntries, messages],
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
