"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import { useSidePanelCoversSession } from "@/hooks/use-side-panel-covers-session";
import { withSessionsTray } from "@/lib/routes";

// why: a tray that covers the Session closes on a pick, or the pick would change nothing on screen
export function SessionsTrayLink({
  href,
  agentId,
  trayOpen,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
  agentId: string;
  trayOpen: boolean;
}) {
  const covers = useSidePanelCoversSession();
  return (
    <Link
      href={trayOpen && !covers ? withSessionsTray(href, agentId) : href}
      {...props}
    />
  );
}
