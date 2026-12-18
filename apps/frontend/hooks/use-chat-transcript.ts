import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chat as ChatType, PlatypusUIMessage } from "@platypus/schemas";
import type { ChatStatus as TurnStatus } from "ai";
import { toast } from "sonner";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useRevalidateOnRestore } from "@/hooks/use-revalidate-on-restore";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { optionalFetcher } from "@/lib/utils";
import { writeAt, type Scope, type WriteOutcome } from "@/lib/api-write";
import {
  alternativePositions,
  type AlternativePosition,
} from "@/lib/chat-alternatives";
import {
  chatPollIntervalMs,
  classifyChatError,
  composerTurnStatus,
  isRunHeldElsewhere,
  isRunOver,
  isTurnInFlight,
  snapshotMayLand,
  snapshotMessages,
  type RunBelief,
} from "@/lib/chat-recovery";

export type UseChatTranscriptInput = {
  scope: Scope;
  chatId: string;
  chatUrl: string;
  messages: PlatypusUIMessage[];
  setMessages: (
    update:
      | PlatypusUIMessage[]
      | ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]),
  ) => void;
  status: TurnStatus;
  error: Error | undefined;
  onTurnFinish?: () => void;
};

type SwitchRun = { before: PlatypusUIMessage[]; next?: string };

export function useChatTranscript({
  scope,
  chatId,
  chatUrl,
  messages,
  setMessages,
  status,
  error,
  onTurnFinish,
}: UseChatTranscriptInput) {
  const [turnEstablished, setTurnEstablished] = useState(false);
  useResetOnChange(status, () => {
    if (status === "submitted") setTurnEstablished(false);
    else if (status === "streaming") setTurnEstablished(true);
  });

  const {
    data: chatData,
    isLoading: isChatLoading,
    mutate: mutateChat,
  } = useScopedSWR<ChatType | null>(`chat/${chatId}`, scope, {
    fetcher: optionalFetcher,
    refreshInterval: (data) =>
      chatPollIntervalMs({
        runStatus: data?.status,
        turnStatus: status,
        turnEstablished,
      }),
  });

  const refreshChat = useCallback(() => {
    void mutateChat().catch(() => {});
  }, [mutateChat]);

  useRevalidateOnRestore(refreshChat);

  const runBelief: RunBelief = {
    runStatus: chatData?.status,
    turnStatus: status,
    turnEstablished,
  };
  const rowIsLive = chatData?.status === "running";

  const switchRef = useRef<SwitchRun | null>(null);
  const seenRef = useRef(new Map<string, PlatypusUIMessage>());

  const finishMachine = useRef<{
    chatId: string;
    localOwnerChatId: string | null;
    phase: "idle" | "local" | "poll" | "local-done";
    // why: a terminal read that landed mid-stream already closed this run's generation; a stale row that pre-dates the turn still owes wind-down reads
    localRunClosed: boolean;
    // why: only a run this tab has seen live can be closed by a terminal read; an earlier run's terminal row predates this turn
    sawLive: boolean;
    prevStatus: TurnStatus;
    lastChat: typeof chatData;
    mounted: boolean;
  }>({
    chatId,
    localOwnerChatId: null,
    phase: "idle",
    localRunClosed: false,
    sawLive: rowIsLive,
    prevStatus: status,
    lastChat: chatData,
    mounted: false,
  });

  useEffect(() => {
    const machine = finishMachine.current;

    // why: sidebar navigation between chats keeps this hook mounted; a new chatId is a fresh ownership boundary
    if (machine.chatId !== chatId) {
      machine.chatId = chatId;
      machine.mounted = true;
      machine.localOwnerChatId = null;
      machine.localRunClosed = false;
      machine.sawLive = rowIsLive;
      machine.prevStatus = status;
      machine.lastChat = chatData;
      // why: an Alternative switch from the previous Chat must not latch this one's transcript
      switchRef.current = null;
      // why: the inherited turn status belongs to the previous chat's stream; the destination row owns arming
      machine.phase = machine.sawLive ? "poll" : "idle";
      return;
    }

    const prevStatus = machine.prevStatus;
    const prevChat = machine.lastChat;
    machine.prevStatus = status;
    machine.lastChat = chatData;

    if (!machine.mounted) {
      machine.mounted = true;
      machine.sawLive = rowIsLive;
      if (isTurnInFlight(status)) {
        machine.phase = "local";
        machine.localOwnerChatId = chatId;
      } else {
        machine.phase = machine.sawLive ? "poll" : "idle";
        machine.localOwnerChatId = null;
      }
      return;
    }

    const statusChanged = prevStatus !== status;
    const chatArrived = prevChat !== chatData;

    // why: a new submitted/streaming turn takes ownership, including a follow-up after a reported turn
    if (statusChanged && isTurnInFlight(status)) {
      machine.phase = "local";
      machine.localOwnerChatId = chatId;
      machine.localRunClosed = false;
      machine.sawLive = false;
    }

    // why: only a terminal read after the run was seen live closes this generation; a stale terminal row predates the turn
    if (machine.phase === "local" && chatArrived) {
      if (rowIsLive) {
        machine.sawLive = true;
      }
      if (machine.sawLive && isRunOver(chatData?.status)) {
        machine.localRunClosed = true;
      }
    }

    // why: leaving submitted/streaming ends the local stream only for the chat that started it
    if (
      statusChanged &&
      isTurnInFlight(prevStatus) &&
      !isTurnInFlight(status) &&
      machine.localOwnerChatId === chatId
    ) {
      refreshChat();
      if (status === "ready") {
        onTurnFinish?.();
        // why: a terminal row seen after this run went live closes it; otherwise wait for wind-down reads
        machine.phase =
          machine.localRunClosed ||
          (chatArrived && machine.sawLive && isRunOver(chatData?.status))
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
    if (machine.phase === "idle" && chatArrived && rowIsLive) {
      machine.sawLive = true;
      machine.phase = "poll";
      return;
    }

    if (machine.phase === "poll" && chatArrived && rowIsLive) {
      machine.sawLive = true;
    }

    // why: the terminal row after a local-ready report closes that run's generation without a second notification
    if (
      machine.phase === "local-done" &&
      chatArrived &&
      isRunOver(chatData?.status)
    ) {
      machine.phase = "idle";
    }

    // why: polling reports once when the row reaches a terminal status after arming
    if (
      machine.phase === "poll" &&
      chatArrived &&
      isRunOver(chatData?.status)
    ) {
      const sawLive = machine.sawLive;
      machine.sawLive = false;
      // why: a stale terminal row closes through wind-down reads, so a later running row cannot report twice
      machine.phase = sawLive ? "idle" : "local-done";
      onTurnFinish?.();
    }
  }, [chatId, status, chatData, rowIsLive, refreshChat, onTurnFinish]);

  const errorTreatment = classifyChatError({ error, ...runBelief });
  const runHeldElsewhere = isRunHeldElsewhere(runBelief);
  const effectiveStatus = composerTurnStatus(runBelief, errorTreatment);

  // why: written in an effect, so hydrate reads the status the last commit rendered
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const snapshot = snapshotMessages(chatData);
    if (!snapshot || isTurnInFlight(statusRef.current) || switchRef.current) {
      return;
    }
    setMessages((held) =>
      snapshotMayLand(snapshot, held, chatData?.status) ? snapshot : held,
    );
  }, [chatData, setMessages]);

  const [hydratedChatId, setHydratedChatId] = useState<string | null>(null);
  if (messages.length > 0 && hydratedChatId !== chatId) {
    setHydratedChatId(chatId);
  }

  const deleteMessage = useCallback(
    (messageId: string) => {
      void writeAt(`${chatUrl}/messages/${messageId}`, {
        method: "DELETE",
      }).then((outcome) => {
        if (outcome.outcome === "success") refreshChat();
        else toast.error(outcome.message);
      });
    },
    [chatUrl, refreshChat],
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
        writeAt<Required<Pick<ChatType, "messages" | "tree">>>(
          `${chatUrl}/active-leaf`,
          {
            method: "PUT",
            data: { messageId },
          },
        );
      let outcome = await put(toId);
      while (run.next) {
        if (switchRef.current !== run) return;
        const messageId = run.next;
        run.next = undefined;
        outcome = await put(messageId);
      }
      if (switchRef.current !== run) return;
      switchRef.current = null;
      if (isTurnInFlight(statusRef.current)) return;

      if (outcome.outcome === "success") {
        const { messages: landed, tree } = outcome.data;
        setMessages(landed);
        void mutateChat(
          (current) => current && { ...current, messages: landed, tree },
          { revalidate: false },
        );
      } else {
        setMessages(run.before);
        toast.error(outcome.message);
      }
    },
    [chatUrl, mutateChat, setMessages],
  );

  const compact = useCallback(
    (instruction?: string): Promise<WriteOutcome<unknown>> =>
      writeAt(`${chatUrl}/compact`, {
        method: "POST",
        data: instruction ? { instruction } : {},
      }),
    [chatUrl],
  );

  const tree = chatData?.tree;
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
    (isChatLoading && chatData === undefined) ||
    (hydratedChatId !== chatId && !!snapshotMessages(chatData)?.length);

  return {
    chatData,
    isChatLoading,
    mutateChat,
    refreshChat,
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
