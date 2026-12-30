"use client";

import { useEffect, useRef, useState } from "react";

export function SteeringMessageAnnouncer({
  entryIds,
  waitingIds,
  from,
}: {
  entryIds: ReadonlySet<string>;
  waitingIds: ReadonlySet<string>;
  from?: string;
}) {
  const wasWaiting = useRef(new Set<string>());
  const announced = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState({ text: "", sequence: 0 });

  useEffect(() => {
    for (const id of waitingIds) wasWaiting.current.add(id);
    const read = [...entryIds].filter(
      (id) => wasWaiting.current.has(id) && !announced.current.has(id),
    );
    if (read.length === 0) return;
    for (const id of read) announced.current.add(id);
    setAnnouncement((current) => ({
      text:
        read.length === 1
          ? `${from ? `A message from ${from}` : "Your message"} was read by the Agent.`
          : `${read.length} messages were read by the Agent.`,
      sequence: current.sequence + 1,
    }));
  }, [entryIds, waitingIds, from]);

  useEffect(() => {
    if (!announcement.text) return;
    const timer = setTimeout(
      () => setAnnouncement((current) => ({ ...current, text: "" })),
      1000,
    );
    return () => clearTimeout(timer);
  }, [announcement.text, announcement.sequence]);

  return (
    <div role="status" aria-live="polite" className="sr-only">
      <span key={announcement.sequence}>{announcement.text}</span>
    </div>
  );
}
