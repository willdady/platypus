"use client";

import { useEffect, useMemo, useState } from "react";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { steeringEntryIdsFromMessages } from "@/lib/steering-messages";

export function SteeringMessageAnnouncer({
  messages,
}: {
  messages: readonly PlatypusUIMessage[];
}) {
  const ids = useMemo(() => steeringEntryIdsFromMessages(messages), [messages]);
  const [seen, setSeen] = useState(ids);
  const [announcement, setAnnouncement] = useState("");
  const fresh = [...ids].filter((id) => !seen.has(id));
  if (fresh.length > 0) {
    setSeen(new Set([...seen, ...ids]));
    setAnnouncement(
      fresh.length === 1
        ? "Your message was read by the Agent."
        : `${fresh.length} messages were read by the Agent.`,
    );
  }

  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(""), 1000);
    return () => clearTimeout(timer);
  }, [announcement]);

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {announcement}
    </div>
  );
}
