"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, RotateCcw } from "lucide-react";
import type { ArchivedAgent } from "@platypus/schemas";
import { AgentAvatar } from "@/components/agent-avatar";
import { ArchivedBadge } from "@/components/archived-badge";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { ListError } from "@/components/list-state";
import { Button } from "@/components/ui/button";
import { useRestoreArchivedAgent } from "@/hooks/use-restore-archived-agent";
import { useScopedList } from "@/hooks/use-scoped-list";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import type { Scope } from "@/lib/api-write";

export function ArchivedAgentsSection({
  scope,
  canRestore,
  hrefOf,
  onRestored,
  className,
}: {
  scope: Scope;
  canRestore: boolean;
  hrefOf?: (agentId: string) => string;
  onRestored: () => Promise<unknown>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const {
    data,
    results: agents,
    error,
    isLoading,
    mutate,
  } = useScopedList<ArchivedAgent>(ARCHIVED_AGENTS_ENTITY, scope);
  const { restoringId, restore } = useRestoreArchivedAgent(scope);

  if (isLoading) return null;

  if (error && !data) {
    return (
      <section className={className} aria-label="Archived agents">
        <ListError
          error={error}
          subject="archived agents"
          onRetry={() => void mutate()}
        />
      </section>
    );
  }

  if (agents.length === 0) return null;

  return (
    <section className={className} aria-label="Archived agents">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 h-7 px-2! text-muted-foreground"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          className={
            open
              ? "size-4 rotate-90 transition-transform"
              : "size-4 transition-transform"
          }
        />
        Archived
      </Button>
      {open && (
        <ul className="mt-2 border rounded-lg divide-y" aria-label="Archived">
          {agents.map((agent) => {
            const detached = agent.reason === "detached";
            return (
              <li key={agent.id} className="flex items-center gap-3 px-3 py-2">
                <AgentAvatar
                  agent={agent}
                  className="size-8 shrink-0"
                  decorative
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {hrefOf ? (
                    <Link href={hrefOf(agent.id)} className="hover:underline">
                      {agent.name}
                    </Link>
                  ) : (
                    agent.name
                  )}
                </span>
                {hrefOf && detached && <ArchivedBadge label="Detached" />}
                {canRestore && !detached && (
                  <RowActionsMenu
                    name={agent.name}
                    size="icon-xs"
                    actions={[
                      {
                        label: "Restore",
                        icon: <RotateCcw />,
                        disabled: restoringId === agent.id,
                        onSelect: () =>
                          void restore(agent, async () => {
                            await Promise.all([onRestored(), mutate()]);
                          }),
                      },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
