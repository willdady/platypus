import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentSession, PlatypusUIMessage } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import {
  LONG_SESSION_QUIET_MS,
  isLongAgentSession,
} from "@/lib/long-session-notice";

export function useLongSessionNotice({
  agentSessionId,
  agentSessionData,
  messages,
  isRunning,
  isOwner,
  agentAvailable,
  contextWindow,
  maxExtractedTextChars,
}: {
  agentSessionId: string;
  agentSessionData: Serialized<AgentSession> | null | undefined;
  messages: readonly PlatypusUIMessage[];
  isRunning: boolean;
  isOwner: boolean;
  agentAvailable: boolean;
  contextWindow?: number;
  maxExtractedTextChars?: number;
}) {
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  useResetOnChange(agentSessionId, () => setCheckedAt(Date.now()));
  const [sent, setSent] = useState<{
    agentSessionId: string;
    at: number;
  } | null>(null);
  const [ran, setRan] = useState<{
    agentSessionId: string;
    at: number;
  } | null>(null);
  useResetOnChange(`${agentSessionId}:${isRunning}`, () => {
    if (isRunning) setRan({ agentSessionId, at: Date.now() });
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") setCheckedAt(Date.now());
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const markMessageSent = useCallback(() => {
    setSent({ agentSessionId, at: Date.now() });
  }, [agentSessionId]);

  const lastActiveAt = agentSessionData?.lastActiveAt;
  const lastActiveMs =
    lastActiveAt == null ? NaN : new Date(lastActiveAt).getTime();
  const sentAt = sent?.agentSessionId === agentSessionId ? sent.at : undefined;
  const ranAtForSession =
    ran?.agentSessionId === agentSessionId ? ran.at : undefined;
  const lastActivityMs = Math.max(
    lastActiveMs,
    sentAt ?? Number.NEGATIVE_INFINITY,
    ranAtForSession ?? Number.NEGATIVE_INFINITY,
  );
  const eligible =
    agentSessionData != null &&
    agentSessionData.readOnlyReason === undefined &&
    agentSessionData.status !== "running" &&
    !isRunning &&
    isOwner &&
    agentAvailable &&
    Number.isFinite(lastActivityMs) &&
    checkedAt - lastActivityMs >= LONG_SESSION_QUIET_MS;

  const isLong = useMemo(
    () =>
      eligible
        ? isLongAgentSession({
            messages,
            summaries: agentSessionData?.summaries,
            contextWindow,
            maxExtractedTextChars,
          })
        : false,
    [
      eligible,
      messages,
      agentSessionData?.summaries,
      contextWindow,
      maxExtractedTextChars,
    ],
  );

  return { show: eligible && isLong, markMessageSent };
}
