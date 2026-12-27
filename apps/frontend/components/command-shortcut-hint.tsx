"use client";

import { Search } from "lucide-react";
import { Kbd } from "@/components/ui/kbd";
import { isMacPlatform } from "@/lib/agent-session-inbox";
import { useIsHydrating } from "@/hooks/use-is-hydrating";

export function CommandShortcutHint() {
  const isHydrating = useIsHydrating();
  if (isHydrating) return null;

  return (
    <Kbd className="hidden text-sm font-sans xl:flex">
      <Search className="size-4" /> {isMacPlatform() ? "⌘K" : "Ctrl+K"}
    </Kbd>
  );
}
