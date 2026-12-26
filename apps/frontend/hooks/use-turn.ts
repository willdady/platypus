import { useCallback, useMemo } from "react";
import type { FileUIPart, UIMessage } from "ai";
import type { SandboxUpload } from "@platypus/schemas";
import { toast } from "sonner";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import type { ModelSelection } from "@/hooks/use-model-selection";
import type { Scope } from "@/lib/api-write";
import { cancelAgentSession } from "@/lib/agent-session-cancel";
import { turnRequest, type TurnRequest } from "@/lib/turn";
import { ATTACHMENTS_ONLY_TEXT } from "@/lib/message-parts";
import type { InboxEntryView } from "@/lib/agent-session-inbox";

type TurnOptions = { body: Record<string, unknown> };

export type TurnMessage = PromptInputMessage & {
  sandboxUploads?: SandboxUpload[];
};

type Outgoing =
  | { text: string; files: FileUIPart[] }
  | {
      parts: (
        | FileUIPart
        | { type: "data-sandbox-upload"; data: SandboxUpload }
        | { type: "text"; text: string }
      )[];
    };

function outgoing({ text, files, sandboxUploads }: TurnMessage): Outgoing {
  const words = text || ATTACHMENTS_ONLY_TEXT;
  if (!sandboxUploads?.length) return { text: words, files };
  return {
    parts: [
      ...files,
      ...sandboxUploads.map((data) => ({
        type: "data-sandbox-upload" as const,
        data,
      })),
      { type: "text", text: words },
    ],
  };
}

export type UseTurnInput<T extends UIMessage> = {
  selection: ModelSelection;
  search: boolean;
  runHeldElsewhere: boolean;
  agentSession: {
    sendMessage: (message: Outgoing, options: TurnOptions) => unknown;
    regenerate: (options: TurnOptions & { messageId: string }) => unknown;
    addToolApprovalResponse: (response: {
      id: string;
      approved: boolean;
      options: TurnOptions;
    }) => unknown;
    stop: () => unknown;
    setMessages: (update: (held: T[]) => T[]) => void;
  };
  refreshAgentSession: () => void;
  backendUrl: string | undefined;
  scope: Scope;
  agentSessionId: string;
  onInboxReturned?: (entries: InboxEntryView[]) => void;
};

export function useTurn<T extends UIMessage>({
  selection,
  search,
  runHeldElsewhere,
  agentSession: {
    sendMessage,
    regenerate: regenerateTurn,
    addToolApprovalResponse,
    stop,
    setMessages,
  },
  refreshAgentSession,
  backendUrl,
  scope,
  agentSessionId,
  onInboxReturned,
}: UseTurnInput<T>) {
  const request = useMemo<TurnRequest>(
    () => turnRequest({ selection, search }),
    [selection, search],
  );

  const start = useCallback(
    (dispatch: (options: TurnOptions) => void): boolean => {
      if (runHeldElsewhere) return false;
      if (!request.ok) {
        toast.error(request.reason);
        return false;
      }
      dispatch({ body: request.body });
      refreshAgentSession();
      return true;
    },
    [refreshAgentSession, request, runHeldElsewhere],
  );

  const send = useCallback(
    (message: TurnMessage) =>
      start((options) => sendMessage(outgoing(message), options)),
    [sendMessage, start],
  );

  const regenerate = useCallback(
    (messageId: string) =>
      start((options) => regenerateTurn({ ...options, messageId })),
    [regenerateTurn, start],
  );

  const resendEdited = useCallback(
    (truncateAt: number, message: TurnMessage, parentId?: string | null) =>
      start((options) => {
        setMessages((held) => held.slice(0, truncateAt));
        sendMessage(
          outgoing(message),
          parentId === undefined
            ? options
            : { body: { ...options.body, parentId } },
        );
      }),
    [sendMessage, setMessages, start],
  );

  const respond = useCallback(
    (approvalId: string, approved: boolean): boolean => {
      if (runHeldElsewhere) return false;
      if (!request.ok) {
        toast.error(request.reason);
        return false;
      }
      addToolApprovalResponse({
        id: approvalId,
        approved,
        options: { body: request.body },
      });
      return true;
    },
    [addToolApprovalResponse, request, runHeldElsewhere],
  );

  const cancel = useCallback(() => {
    // why: stop() doesn't cancel the server run; the POST does, and a failure is toasted
    void cancelAgentSession(backendUrl, scope, agentSessionId).then(
      (outcome) => {
        if (outcome.outcome !== "success") {
          toast.error(outcome.message);
          return;
        }
        const returned = Array.isArray(outcome.data.returned)
          ? (outcome.data.returned as InboxEntryView[])
          : [];
        onInboxReturned?.(returned);
      },
    );
    stop();
  }, [backendUrl, agentSessionId, onInboxReturned, scope, stop]);

  return { send, regenerate, resendEdited, respond, cancel };
}
