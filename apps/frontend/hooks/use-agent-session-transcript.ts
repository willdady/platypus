import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentSession as AgentSessionType,
  PlatypusUIMessage,
} from "@platypus/schemas";
import type { ChatStatus as TurnStatus } from "ai";
import { toast } from "sonner";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useRevalidateOnRestore } from "@/hooks/use-revalidate-on-restore";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { optionalFetcher } from "@/lib/utils";
import {
  writeAt,
  type Scope,
  type Serialized,
  type WriteOutcome,
} from "@/lib/api-write";
import {
  alternativePositions,
  type AlternativePosition,
} from "@/lib/agent-session-alternatives";
import {
  turnPollIntervalMs,
  classifyTurnError,
  composerTurnStatus,
  isRunHeldElsewhere,
  isRunOver,
  isTurnInFlight,
  snapshotMayLand,
  snapshotMessages,
  unsavedMessages,
  type RunBelief,
} from "@/lib/turn-recovery";

export type UseAgentSessionTranscriptInput = {
  scope: Scope;
  agentSessionId: string;
  agentSessionUrl: string;
  messages: PlatypusUIMessage[];
  setMessages: (
    update:
      | PlatypusUIMessage[]
      | ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]),
  ) => void;
  status: TurnStatus;
  error: Error | undefined;
  inboxWaiting?: boolean;
  taskRunning?: boolean;
  resultWaiting?: boolean;
  onTurnFinish?: () => void;
  onMessagesRefused?: (messages: PlatypusUIMessage[]) => void;
  onAgentSessionChanged?: () => void;
};

type SwitchRun = { before: PlatypusUIMessage[]; next?: string };

export function useAgentSessionTranscript({
  scope,
  agentSessionId,
  agentSessionUrl,
  messages,
  setMessages,
  status,
  error,
  inboxWaiting = false,
  taskRunning = false,
  resultWaiting = false,
  onTurnFinish,
  onMessagesRefused,
  onAgentSessionChanged,
}: UseAgentSessionTranscriptInput) {
  const [turnEstablished, setTurnEstablished] = useState(false);
  useResetOnChange(status, () => {
    if (status === "submitted") setTurnEstablished(false);
    else if (status === "streaming") setTurnEstablished(true);
  });

  const {
    data: agentSessionData,
    isLoading: isAgentSessionLoading,
    mutate: mutateAgentSession,
  } = useScopedSWR<AgentSessionType | null>(
    `sessions/${agentSessionId}`,
    scope,
    {
      fetcher: optionalFetcher,
      refreshInterval: (data) =>
        turnPollIntervalMs(
          {
            runStatus: data?.status,
            turnStatus: status,
            turnEstablished,
          },
          inboxWaiting,
          taskRunning,
          resultWaiting,
        ),
    },
  );

  const refreshAgentSession = useCallback(() => {
    void mutateAgentSession().catch(() => {});
  }, [mutateAgentSession]);

  useRevalidateOnRestore(refreshAgentSession);

  const runBelief: RunBelief = {
    runStatus: agentSessionData?.status,
    turnStatus: status,
    turnEstablished,
  };
  const rowIsLive = agentSessionData?.status === "running";

  const switchRef = useRef<SwitchRun | null>(null);
  const seenRef = useRef(new Map<string, PlatypusUIMessage>());

  const finishMachine = useRef<{
    localOwnerAgentSessionId: string | null;
    phase: "idle" | "local" | "poll" | "local-done";
    // why: a terminal read that landed mid-stream already closed this run's generation; a stale row that pre-dates the turn still owes wind-down reads
    localRunClosed: boolean;
    // why: only a run this tab has seen live can be closed by a terminal read; an earlier run's terminal row predates this turn
    sawLive: boolean;
    prevStatus: TurnStatus;
    lastAgentSession: typeof agentSessionData;
    mounted: boolean;
  }>({
    localOwnerAgentSessionId: null,
    phase: "idle",
    localRunClosed: false,
    sawLive: rowIsLive,
    prevStatus: status,
    lastAgentSession: agentSessionData,
    mounted: false,
  });

  useEffect(() => {
    const machine = finishMachine.current;

    const prevStatus = machine.prevStatus;
    const prevAgentSession = machine.lastAgentSession;
    machine.prevStatus = status;
    machine.lastAgentSession = agentSessionData;

    if (!machine.mounted) {
      machine.mounted = true;
      machine.sawLive = rowIsLive;
      if (isTurnInFlight(status)) {
        machine.phase = "local";
        machine.localOwnerAgentSessionId = agentSessionId;
      } else {
        machine.phase = machine.sawLive ? "poll" : "idle";
        machine.localOwnerAgentSessionId = null;
      }
      return;
    }

    const statusChanged = prevStatus !== status;
    const agentSessionArrived = prevAgentSession !== agentSessionData;

    // why: a new submitted/streaming turn takes ownership, including a follow-up after a reported turn
    if (statusChanged && isTurnInFlight(status)) {
      machine.phase = "local";
      machine.localOwnerAgentSessionId = agentSessionId;
      machine.localRunClosed = false;
      machine.sawLive = false;
    }

    // why: only a terminal read after the run was seen live closes this generation; a stale terminal row predates the turn
    if (machine.phase === "local" && agentSessionArrived) {
      if (rowIsLive) {
        machine.sawLive = true;
      }
      if (machine.sawLive && isRunOver(agentSessionData?.status)) {
        machine.localRunClosed = true;
      }
    }

    // why: leaving submitted/streaming ends the local stream only for the Session that started it
    if (
      statusChanged &&
      isTurnInFlight(prevStatus) &&
      !isTurnInFlight(status) &&
      machine.localOwnerAgentSessionId === agentSessionId
    ) {
      refreshAgentSession();
      if (status === "ready") {
        onTurnFinish?.();
        // why: a terminal row seen after this run went live closes it; otherwise wait for wind-down reads
        machine.phase =
          machine.localRunClosed ||
          (agentSessionArrived &&
            machine.sawLive &&
            isRunOver(agentSessionData?.status))
            ? "idle"
            : "local-done";
        return;
      }
      if (status === "error") {
        // why: arm polling and fall through so a terminal read batched into this same commit reports now
        machine.phase = "poll";
      }
    }

    // why: a live row appearing with no local turn is a server-owned run this tab watches
    if (machine.phase === "idle" && agentSessionArrived && rowIsLive) {
      machine.sawLive = true;
      machine.phase = "poll";
      return;
    }

    if (machine.phase === "poll" && agentSessionArrived && rowIsLive) {
      machine.sawLive = true;
    }

    // why: the terminal row after a local-ready report closes that run's generation without a second notification
    if (
      machine.phase === "local-done" &&
      agentSessionArrived &&
      isRunOver(agentSessionData?.status)
    ) {
      machine.phase = "idle";
    }

    // why: polling reports once when the row reaches a terminal status after arming
    if (
      machine.phase === "poll" &&
      agentSessionArrived &&
      isRunOver(agentSessionData?.status)
    ) {
      const sawLive = machine.sawLive;
      machine.sawLive = false;
      // why: a stale terminal row closes through wind-down reads, so a later running row cannot report twice
      machine.phase = sawLive ? "idle" : "local-done";
      onTurnFinish?.();
    }
  }, [
    agentSessionId,
    status,
    agentSessionData,
    rowIsLive,
    refreshAgentSession,
    onTurnFinish,
  ]);

  const errorTreatment = classifyTurnError({ error, ...runBelief });
  const runHeldElsewhere = isRunHeldElsewhere(runBelief);
  const effectiveStatus = composerTurnStatus(runBelief, errorTreatment);

  // why: written in an effect, so hydrate reads the status the last commit rendered
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const snapshot = snapshotMessages(agentSessionData);
    if (!snapshot || isTurnInFlight(statusRef.current) || switchRef.current) {
      return;
    }
    setMessages((held) =>
      snapshotMayLand(snapshot, held, agentSessionData?.status)
        ? snapshot
        : held,
    );
  }, [agentSessionData, setMessages]);

  const agentSessionDataRef = useRef(agentSessionData);
  useEffect(() => {
    agentSessionDataRef.current = agentSessionData;
  }, [agentSessionData]);

  const turnRefused = status === "error" && !turnEstablished;
  useEffect(() => {
    if (!turnRefused) return;
    let superseded = false;
    let held: PlatypusUIMessage[] = [];
    setMessages((current) => {
      held = current;
      return current;
    });
    const settle = async () => {
      // why: SWR's mutate hides a failed read, and only a fresh one says whether the message was saved
      const row = await optionalFetcher<Serialized<AgentSessionType>>(
        agentSessionUrl,
      ).catch(() => undefined);
      if (superseded) return;
      const saved =
        snapshotMessages(
          row === undefined ? agentSessionDataRef.current : row,
        ) ?? [];
      setMessages(saved);
      if (row !== undefined) {
        void mutateAgentSession(row, { revalidate: false });
      }
      const refused = unsavedMessages(held, saved);
      if (refused.length > 0) onMessagesRefused?.(refused);
    };
    void settle();
    return () => {
      superseded = true;
    };
  }, [
    agentSessionUrl,
    mutateAgentSession,
    onMessagesRefused,
    setMessages,
    turnRefused,
  ]);

  const [hydratedAgentSessionId, setHydratedAgentSessionId] = useState<
    string | null
  >(null);
  if (messages.length > 0 && hydratedAgentSessionId !== agentSessionId) {
    setHydratedAgentSessionId(agentSessionId);
  }

  const deleteMessage = useCallback(
    (messageId: string) => {
      void writeAt(`${agentSessionUrl}/messages/${messageId}`, {
        method: "DELETE",
      }).then((outcome) => {
        if (outcome.outcome === "success") {
          refreshAgentSession();
          onAgentSessionChanged?.();
        } else toast.error(outcome.message);
      });
    },
    [agentSessionUrl, onAgentSessionChanged, refreshAgentSession],
  );

  const switchAlternative = useCallback(
    async (fromId: string, toId: string) => {
      let before: PlatypusUIMessage[] = [];
      setMessages((held) => {
        before = held;
        for (const message of held) seenRef.current.set(message.id, message);
        const at = held.findIndex((message) => message.id === fromId);
        const target = seenRef.current.get(toId) ?? {
          id: toId,
          role: held[at].role,
          parts: [],
        };
        return [...held.slice(0, at), target];
      });

      if (switchRef.current) {
        switchRef.current.next = toId;
        return;
      }
      const run: SwitchRun = { before };
      switchRef.current = run;
      const put = (messageId: string) =>
        writeAt<Required<Pick<AgentSessionType, "messages" | "tree">>>(
          `${agentSessionUrl}/active-leaf`,
          {
            method: "PUT",
            data: { messageId },
          },
        );
      let outcome = await put(toId);
      while (run.next) {
        const messageId = run.next;
        run.next = undefined;
        outcome = await put(messageId);
      }
      switchRef.current = null;
      if (isTurnInFlight(statusRef.current)) return;

      if (outcome.outcome === "success") {
        const { messages: landed, tree } = outcome.data;
        setMessages(landed);
        void mutateAgentSession(
          (current) => current && { ...current, messages: landed, tree },
        );
        onAgentSessionChanged?.();
      } else {
        setMessages(run.before);
        toast.error(outcome.message);
      }
    },
    [agentSessionUrl, mutateAgentSession, onAgentSessionChanged, setMessages],
  );

  const compact = useCallback(
    (instruction?: string): Promise<WriteOutcome<unknown>> =>
      writeAt(`${agentSessionUrl}/compact`, {
        method: "POST",
        data: instruction ? { instruction } : {},
      }),
    [agentSessionUrl],
  );

  const tree = agentSessionData?.tree;
  const parentOf = useMemo(
    () => new Map(tree?.map((node) => [node.id, node.parentId])),
    [tree],
  );

  const pathKey = messages.map((message) => message.id).join("\n");
  const positions = useMemo<Map<string, AlternativePosition>>(
    () => alternativePositions(tree, pathKey.split("\n")),
    [tree, pathKey],
  );

  const isRegenerable = (index: number) => {
    const above = messages[index - 1];
    const parentId = parentOf.get(messages[index].id);
    return (
      messages[index].role === "assistant" &&
      above?.role === "user" &&
      (parentId === undefined || parentId === above.id)
    );
  };

  const isTranscriptPending =
    (isAgentSessionLoading && agentSessionData === undefined) ||
    (hydratedAgentSessionId !== agentSessionId &&
      !!snapshotMessages(agentSessionData)?.length);

  return {
    agentSessionData,
    isAgentSessionLoading,
    mutateAgentSession,
    refreshAgentSession,
    runBelief,
    errorTreatment,
    runHeldElsewhere,
    effectiveStatus,
    parentOf,
    positions,
    isRegenerable,
    switchAlternative,
    deleteMessage,
    compact,
    isTranscriptPending,
  };
}
