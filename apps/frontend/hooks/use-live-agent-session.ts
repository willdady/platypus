import { useCallback, useEffect, useMemo, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import type { AgentSession, PlatypusUIMessage } from "@platypus/schemas";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import { useBackendUrl } from "@/components/auth-provider";
import { useAgentSessionInbox } from "@/hooks/use-agent-session-inbox";
import { useAgentSessionTranscript } from "@/hooks/use-agent-session-transcript";
import { useDelegatedTasks } from "@/hooks/use-delegated-tasks";
import { useEndedTaskIds } from "@/hooks/use-ended-task-ids";
import { useRefreshEvery } from "@/hooks/use-refresh-every";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { scopedPath, type Scope } from "@/lib/api-write";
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
  onTurnFinish,
  onMessagesRefused,
  onAgentSessionChanged,
}: {
  scope: Scope;
  agentSessionId: string;
  agents: readonly { id: string; name: string }[];
  onTurnFinish?: () => void;
  onMessagesRefused?: (messages: PlatypusUIMessage[]) => void;
  onAgentSessionChanged?: () => void;
}) {
  const agentSessionEntity = `sessions/${agentSessionId}`;
  const agentSessionUrl = joinUrl(
    useBackendUrl() || "",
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
    refresh: refreshInbox,
    ...inboxWrites
  } = useAgentSessionInbox({ scope, agentSessionId, agentSessionUrl });

  const handleTurnFinish = useCallback(() => {
    onTurnFinish?.();
    refreshInbox();
  }, [onTurnFinish, refreshInbox]);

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
    onAgentSessionChanged,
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
      waiting: inboxEntries.some((entry) => entry.kind === "user"),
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
      refresh: refreshInbox,
    },
    tasks,
  };
}
