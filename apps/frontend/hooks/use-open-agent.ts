"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import type { AgentSession, AgentSessionListItem } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { activeAgentSessionIdFromPathname } from "@/lib/agent-session-list-poll";
import {
  latestAgentSessionEntity,
  scopedUrl,
  type Serialized,
} from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";
import { fetcher, optionalFetcher } from "@/lib/utils";

type SessionList = { results: Serialized<AgentSessionListItem>[] };

// why: loads the Agent's latest Session into the cache first, so its screen opens complete
export function useOpenAgent(scope: { orgId: string; workspaceId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const backendUrl = useBackendUrl();
  const { ownsWorkspace } = useAuth();
  const { mutate } = useSWRConfig();
  const [opening, setOpening] = useState<{
    agentId: string;
    from: string;
  } | null>(null);
  const latestRequest = useRef(0);

  // why: going anywhere, or leaving the shell, drops an open still loading
  useEffect(
    () => () => {
      latestRequest.current += 1;
      setOpening(null);
    },
    [pathname],
  );

  const openAgent = async (agentId: string) => {
    const { orgId, workspaceId } = scope;
    const routes = workspaceRoutes(orgId, workspaceId);
    const request = ++latestRequest.current;
    setOpening({ agentId, from: pathname });

    let href = routes.agents.sessions(agentId);
    try {
      const { results } = await fetcher<SessionList>(
        scopedUrl(
          backendUrl,
          latestAgentSessionEntity(agentId, ownsWorkspace),
          scope,
        ),
      );
      if (request !== latestRequest.current) return;
      const latest = results[0];
      if (latest) {
        href = routes.sessions.detail(latest.id);
        const openId = activeAgentSessionIdFromPathname(
          pathname,
          orgId,
          workspaceId,
        );
        if (latest.id === openId) {
          setOpening(null);
          return;
        }
        const url = scopedUrl(backendUrl, `sessions/${latest.id}`, scope);
        await mutate(url, optionalFetcher<AgentSession>(url), {
          revalidate: false,
        });
      } else if (ownsWorkspace) {
        href = routes.sessions.forAgent(agentId);
      }
    } catch {
      // why: the page opened below reads again and shows the failure with a retry
    }
    if (request !== latestRequest.current) return;
    // why: between two new Sessions only the query changes, so no new path ends the open
    if (href.split("?")[0] === pathname) setOpening(null);
    router.push(href);
  };

  // why: compared here as well, so the skeleton leaves in the same frame the new page arrives
  const openingAgentId = opening?.from === pathname ? opening.agentId : null;
  return { openAgent, openingAgentId };
}
