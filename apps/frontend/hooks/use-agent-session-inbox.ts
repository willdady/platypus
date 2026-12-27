import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import type {
  AgentSessionInboxDelivery,
  AgentSessionInboxEntry,
  PlatypusUIMessage,
} from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useRefreshEvery } from "@/hooks/use-refresh-every";
import { inboxPollIntervalMs } from "@/lib/turn-recovery";
import { optionalFetcher } from "@/lib/utils";
import {
  partsForInboxEdit,
  type InboxEntryView,
} from "@/lib/agent-session-inbox";
import { writeAt, type Scope } from "@/lib/api-write";

type InboxEntryWire = Omit<InboxEntryView, "parts"> & { parts: unknown };
type InboxListWire = { results: InboxEntryWire[] };

export function useAgentSessionInbox({
  scope,
  agentSessionId,
  agentSessionUrl,
  ownTurnLive,
  taskRunning = false,
  resultWaiting = false,
}: {
  scope: Scope;
  agentSessionId: string;
  agentSessionUrl: string;
  ownTurnLive: boolean;
  taskRunning?: boolean;
  resultWaiting?: boolean;
}) {
  const { data, mutate } = useScopedSWR<InboxListWire | null>(
    `sessions/${agentSessionId}/inbox`,
    scope,
    { fetcher: optionalFetcher },
  );
  useRefreshEvery(
    `sessions/${agentSessionId}/inbox`,
    scope,
    inboxPollIntervalMs({
      waiting: (data?.results ?? []).some((entry) => entry.kind === "user"),
      ownTurnLive,
      taskRunning,
      resultWaiting,
    }),
  );

  const entries = useMemo<InboxEntryView[]>(
    () => (data?.results ?? []) as InboxEntryView[],
    [data],
  );

  const refresh = useCallback(() => {
    void Promise.resolve(mutate()).catch(() => {});
  }, [mutate]);

  const handleUnavailable = useCallback(
    (message: string) => {
      toast.error(message);
      refresh();
      return true;
    },
    [refresh],
  );

  const saveEntry = useCallback(
    async ({
      id,
      parts,
      search,
      delivery,
    }: {
      id: string;
      parts: PlatypusUIMessage["parts"];
      search: boolean;
      delivery: AgentSessionInboxDelivery;
    }) => {
      const outcome = await writeAt<AgentSessionInboxEntry>(
        `${agentSessionUrl}/inbox`,
        {
          method: "POST",
          data: { id, parts, delivery, search },
        },
      );
      if (outcome.outcome === "success") refresh();
      return outcome;
    },
    [agentSessionUrl, refresh],
  );

  const updateEntry = useCallback(
    async (entry: InboxEntryView, text: string): Promise<boolean> => {
      const parts = partsForInboxEdit(entry.parts, text);
      const outcome = await writeAt<AgentSessionInboxEntry>(
        `${agentSessionUrl}/inbox/${entry.id}`,
        { method: "PATCH", data: { parts } },
      );
      if (outcome.outcome === "success") {
        toast.success("Message updated");
        refresh();
        return true;
      }
      if (outcome.outcome === "conflict" || outcome.outcome === "notFound") {
        return handleUnavailable(outcome.message);
      }
      toast.error(outcome.message);
      return false;
    },
    [agentSessionUrl, handleUnavailable, refresh],
  );

  const changeDelivery = useCallback(
    async (
      entry: InboxEntryView,
      delivery: AgentSessionInboxDelivery,
    ): Promise<boolean> => {
      const outcome = await writeAt<AgentSessionInboxEntry>(
        `${agentSessionUrl}/inbox/${entry.id}`,
        { method: "PATCH", data: { delivery } },
      );
      if (outcome.outcome === "success") {
        toast.success(
          delivery === "steer"
            ? "Message will wait for the next step"
            : "Message queued",
        );
        refresh();
        return true;
      }
      if (outcome.outcome === "conflict" || outcome.outcome === "notFound") {
        return handleUnavailable(outcome.message);
      }
      toast.error(outcome.message);
      return false;
    },
    [agentSessionUrl, handleUnavailable, refresh],
  );

  const removeEntry = useCallback(
    async (entry: InboxEntryView): Promise<boolean> => {
      const outcome = await writeAt(`${agentSessionUrl}/inbox/${entry.id}`, {
        method: "DELETE",
      });
      if (outcome.outcome === "success") {
        void Promise.resolve(
          mutate(
            (current: InboxListWire | null | undefined) =>
              current
                ? {
                    ...current,
                    results: current.results.filter(
                      (row: InboxEntryWire) => row.id !== entry.id,
                    ),
                  }
                : current,
            { revalidate: false },
          ),
        ).catch(() => {});
        return true;
      }
      if (outcome.outcome === "conflict" || outcome.outcome === "notFound") {
        return handleUnavailable(outcome.message);
      }
      toast.error(outcome.message);
      return false;
    },
    [agentSessionUrl, handleUnavailable, mutate],
  );

  return {
    entries,
    refresh,
    saveEntry,
    updateEntry,
    changeDelivery,
    removeEntry,
  };
}
