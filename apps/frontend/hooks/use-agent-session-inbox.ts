import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import type {
  AgentSessionInboxEntry,
  PlatypusUIMessage,
} from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import {
  inboxPollIntervalMs,
  INBOX_POLL_INTERVAL_MS,
} from "@/lib/turn-recovery";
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
}: {
  scope: Scope;
  agentSessionId: string;
  agentSessionUrl: string;
  ownTurnLive: boolean;
}) {
  const { data, mutate } = useScopedSWR<InboxListWire | null>(
    `sessions/${agentSessionId}/inbox`,
    scope,
    {
      fetcher: optionalFetcher,
      refreshInterval: (data) =>
        inboxPollIntervalMs({
          waiting: (data?.results.length ?? 0) > 0,
          ownTurnLive,
        }),
    },
  );

  const entries = useMemo<InboxEntryView[]>(
    () => (data?.results ?? []) as InboxEntryView[],
    [data],
  );

  const refresh = useCallback(() => {
    void Promise.resolve(mutate()).catch(() => {});
  }, [mutate]);

  const queueEntry = useCallback(
    async ({
      id,
      parts,
      search,
    }: {
      id: string;
      parts: PlatypusUIMessage["parts"];
      search: boolean;
    }) => {
      const outcome = await writeAt<AgentSessionInboxEntry>(
        `${agentSessionUrl}/inbox`,
        {
          method: "POST",
          data: { id, parts, delivery: "queue", search },
        },
      );
      if (outcome.outcome === "success") refresh();
      return outcome;
    },
    [agentSessionUrl, refresh],
  );

  const updateEntry = useCallback(
    async (entry: InboxEntryView, text: string): Promise<boolean> => {
      let parts: PlatypusUIMessage["parts"];
      try {
        parts = await partsForInboxEdit(entry.parts, text);
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Couldn't read an attached file.",
        );
        return false;
      }
      const outcome = await writeAt<AgentSessionInboxEntry>(
        `${agentSessionUrl}/inbox/${entry.id}`,
        { method: "PATCH", data: { parts } },
      );
      if (outcome.outcome === "success") {
        refresh();
        return true;
      }
      if (outcome.outcome === "conflict" || outcome.outcome === "notFound") {
        toast.error(outcome.message);
        refresh();
        return true;
      }
      toast.error(outcome.message);
      return false;
    },
    [agentSessionUrl, refresh],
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
        toast.error(outcome.message);
        refresh();
        return true;
      }
      toast.error(outcome.message);
      return false;
    },
    [agentSessionUrl, mutate, refresh],
  );

  return {
    entries,
    refresh,
    queueEntry,
    updateEntry,
    removeEntry,
  };
}

export { INBOX_POLL_INTERVAL_MS };
