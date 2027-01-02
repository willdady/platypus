import { useCallback, useEffect, useMemo, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import type { AgentSession, PlatypusUIMessage } from "@platypus/schemas";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import { useSWRConfig } from "swr";
import { isAgentSessionArtifactsKey } from "@/components/agent-session-files-panel";
import { useBackendUrl } from "@/components/auth-provider";
import { useAgentSessionInbox } from "@/hooks/use-agent-session-inbox";
import { useAgentSessionTranscript } from "@/hooks/use-agent-session-transcript";
import { useDelegatedTasks } from "@/hooks/use-delegated-tasks";
import { useEndedTaskIds } from "@/hooks/use-ended-task-ids";
import { useRefreshEvery } from "@/hooks/use-refresh-every";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { matchesCollectionList, scopedPath, type Scope } from "@/lib/api-write";
import { steeringEntryIdsFromMessages } from "@/lib/steering-messages";
import {
  inboxPollIntervalMs,
  isTurnInFlight,
  resultWaitingForAutomaticReply,
  runMayBeLive,
  snapshotMessages,
  turnPollIntervalMs,
} from "@/lib/turn-recovery";
import { prepareTurnRequest } from "@/lib/turn-transport";
import { joinUrl, optionalFetcher } from "@/lib/utils";

// why: each read comes first and its refresh timer after, so a timer can depend on what every read said
export function useLiveAgentSession({
  scope,
  agentSessionId,
  agents,
  onMessagesRefused,
}: {
  scope: Scope;
  agentSessionId: string;
  agents: readonly { id: string; name: string }[];
  onMessagesRefused?: (messages: PlatypusUIMessage[]) => void;
}) {
  const agentSessionEntity = `sessions/${agentSessionId}`;
  const backendUrl = useBackendUrl() || "";
  const agentSessionUrl = joinUrl(
    backendUrl,
    `${scopedPath("sessions", scope)}/${agentSessionId}`,
  );

  const { data: storedAgentSession } = useScopedSWR<AgentSession | null>(
    agentSessionEntity,
    scope,
    { fetcher: optionalFetcher },
  );
  const transport = useMemo(
    () =>
      new DefaultChatTransport<PlatypusUIMessage>({
        api: `${agentSessionUrl}/turns`,
        credentials: "include",
        prepareSendMessagesRequest: prepareTurnRequest,
      }),
    [agentSessionUrl],
  );
  const {
    messages,
    setMessages,
    sendMessage,
    status,
    regenerate,
    addToolApprovalResponse,
    error,
    stop,
  } = useChat<PlatypusUIMessage>({
    id: agentSessionId,
    // why: a transcript already read shows on the first render, not after an effect
    messages: snapshotMessages(storedAgentSession),
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    experimental_throttle: 50,
  });

  const {
    entries: inboxEntries,
    loadError: inboxLoadError,
    refresh: refreshInbox,
    ...inboxWrites
  } = useAgentSessionInbox({ scope, agentSessionId, agentSessionUrl });

  const { mutate: mutateCache } = useSWRConfig();
  const refreshReads = useCallback(
    (matches: (key: unknown) => boolean) => {
      void mutateCache(matches).catch(() => {});
    },
    [mutateCache],
  );
  const refreshList = useCallback(
    (entity: "sessions" | "agents" | "user-facts") =>
      refreshReads((key) =>
        matchesCollectionList(key, backendUrl, entity, scope),
      ),
    [refreshReads, backendUrl, scope],
  );
  const refreshSessionList = useCallback(
    () => refreshList("sessions"),
    [refreshList],
  );
  const handleTurnFinish = useCallback(() => {
    refreshReads((key) => isAgentSessionArtifactsKey(key, agentSessionId));
    refreshSessionList();
    refreshInbox();
  }, [refreshReads, agentSessionId, refreshSessionList, refreshInbox]);

  const { runBelief, ...transcript } = useAgentSessionTranscript({
    scope,
    agentSessionId,
    agentSessionUrl,
    messages,
    setMessages,
    status,
    error,
    onTurnFinish: handleTurnFinish,
    onMessagesRefused,
    onAgentSessionChanged: refreshSessionList,
  });
  const { agentSessionData, refreshAgentSession, effectiveStatus } = transcript;
  const turnInFlight = isTurnInFlight(effectiveStatus);

  const tasks = useDelegatedTasks({
    scope,
    agentSessionId,
    sessionExists: agentSessionData !== undefined && agentSessionData !== null,
    messages,
    agents,
    inboxEntries,
    turnInFlight,
  });

  const steeringEntryIds = useMemo(
    () => steeringEntryIdsFromMessages(messages),
    [messages],
  );
  const waitingEntries = useMemo(
    () =>
      inboxEntries.filter(
        (entry) => entry.kind === "user" && !steeringEntryIds.has(entry.id),
      ),
    [inboxEntries, steeringEntryIds],
  );
  const entryIds = useMemo(
    () => new Set(inboxEntries.map((entry) => entry.id)),
    [inboxEntries],
  );

  const taskRunning = tasks.runningTasks.length > 0;
  const resultWaiting = resultWaitingForAutomaticReply({
    sessionStatus: agentSessionData?.status,
    automaticRepliesPaused: agentSessionData?.automaticRepliesPaused,
    lastActiveAt: agentSessionData?.lastActiveAt,
    messages,
    inboxEntries,
  });

  useRefreshEvery(
    agentSessionEntity,
    scope,
    turnPollIntervalMs(
      runBelief,
      waitingEntries.length > 0,
      taskRunning,
      resultWaiting,
    ),
    optionalFetcher,
  );
  useRefreshEvery(
    `${agentSessionEntity}/inbox`,
    scope,
    inboxPollIntervalMs({
      waiting:
        inboxEntries.some((entry) => entry.kind === "user") ||
        // why: only its parent Agent sends to a delegated Session, so this tab learns of a message by reading
        (Boolean(agentSessionData?.delegatedBy) && runMayBeLive(runBelief)),
      ownTurnLive: isTurnInFlight(status),
      taskRunning,
      resultWaiting,
    }),
    optionalFetcher,
  );

  useEffect(() => {
    if (status === "streaming" && agentSessionData === null) {
      refreshAgentSession();
    }
  }, [agentSessionData, refreshAgentSession, status]);

  const hadWaitingEntries = useRef(false);
  useEffect(() => {
    const waiting = waitingEntries.length > 0;
    if (hadWaitingEntries.current && !waiting) {
      // why: a claimed entry starts its Turn as the Inbox empties; catch that Turn now
      refreshAgentSession();
    }
    hadWaitingEntries.current = waiting;
  }, [waitingEntries.length, refreshAgentSession]);

  const runningTaskIds = useMemo(
    () => tasks.runningTasks.map((task) => task.id),
    [tasks.runningTasks],
  );
  const endedTasks = useEndedTaskIds(runningTaskIds, agentSessionId);
  const lastEndedSequence = useRef(0);
  useEffect(() => {
    if (endedTasks.sequence === lastEndedSequence.current) return;
    lastEndedSequence.current = endedTasks.sequence;
    refreshInbox();
    refreshAgentSession();
  }, [endedTasks.sequence, refreshInbox, refreshAgentSession]);

  const previousStatus = useRef(effectiveStatus);
  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = effectiveStatus;
    if (previous === effectiveStatus) return;
    const startedOrEnded =
      isTurnInFlight(previous) !== isTurnInFlight(effectiveStatus);
    const submittedToStreaming =
      previous === "submitted" && effectiveStatus === "streaming";
    if (startedOrEnded || submittedToStreaming) refreshList("agents");
    if (submittedToStreaming) refreshSessionList();
  }, [effectiveStatus, refreshList, refreshSessionList]);

  const seenUserFactCalls = useRef(new Set<string>());
  useEffect(() => {
    let changed = false;
    for (const message of messages) {
      for (const part of message.parts) {
        if (!isToolUIPart(part)) continue;
        const toolName = getToolName(part);
        if (toolName !== "rememberFact" && toolName !== "forgetFact") continue;
        if (part.state !== "output-available") continue;
        const key = `${agentSessionId}:${part.toolCallId}`;
        if (seenUserFactCalls.current.has(key)) continue;
        seenUserFactCalls.current.add(key);
        changed = true;
      }
    }
    if (changed) refreshList("user-facts");
  }, [messages, agentSessionId, refreshList]);

  return {
    ...transcript,
    messages,
    error,
    stream: {
      sendMessage,
      regenerate,
      addToolApprovalResponse,
      stop,
      setMessages,
    },
    runLive: runMayBeLive(runBelief),
    turnInFlight,
    steeringEntryIds,
    inbox: {
      ...inboxWrites,
      waitingEntries,
      entryIds,
      loadError: inboxLoadError,
      refresh: refreshInbox,
    },
    tasks,
  };
}
