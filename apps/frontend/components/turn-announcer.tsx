"use client";

import { useState } from "react";
import type { ChatStatus } from "ai";
import { isTurnInFlight } from "@/lib/turn-recovery";

const ANNOUNCEMENTS: Partial<Record<ChatStatus, string>> = {
  ready: "Reply complete.",
  error: "The reply failed.",
};

const STOPPED_ANNOUNCEMENT = "Reply stopped.";

// why: a busy transcript never says the reply finished, so announce it once
export function TurnAnnouncer({
  status,
  stopped = false,
  awaitingApproval = false,
}: {
  status: ChatStatus;
  stopped?: boolean;
  awaitingApproval?: boolean;
}) {
  const [prevStatus, setPrevStatus] = useState(status);
  const [message, setMessage] = useState("");
  if (status !== prevStatus) {
    setPrevStatus(status);
    if (isTurnInFlight(status)) setMessage("");
    else if (isTurnInFlight(prevStatus)) {
      if (stopped) setMessage(STOPPED_ANNOUNCEMENT);
      else if (status === "ready" && awaitingApproval) setMessage("");
      else setMessage(ANNOUNCEMENTS[status] ?? "");
    }
  }

  return (
    <div role="status" className="sr-only">
      {message}
    </div>
  );
}
