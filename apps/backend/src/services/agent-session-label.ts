import { and, eq, inArray } from "drizzle-orm";
import { db } from "../index.ts";
import { agentSessionMessage, trigger, triggerRun } from "../db/schema.ts";
import {
  AGENT_SESSION_LABEL_TEXT_MAX_LENGTH,
  ATTACHMENTS_ONLY_TEXT,
} from "@platypus/schemas";
import { activePathOf } from "./agent-session-messages.ts";
import { lastActiveAtOf } from "./agent-session-activity.ts";

export const AGENT_SESSION_LABEL_PREVIEW_MAX_LENGTH =
  AGENT_SESSION_LABEL_TEXT_MAX_LENGTH;
export const AGENT_SESSION_LABEL_FALLBACK = "New session";

type AgentSessionLabelMessage = { role: string; parts: unknown };

type AgentSessionLabelPart = {
  type?: unknown;
  text?: unknown;
  filename?: unknown;
  data?: { path?: unknown } | null;
};

type TreeRow = {
  id: string;
  parentId: string | null;
  role: "user" | "assistant";
  deletedAt: Date | null;
};

const parseParts = (parts: unknown): AgentSessionLabelPart[] =>
  Array.isArray(parts)
    ? parts.filter(
        (part): part is AgentSessionLabelPart =>
          typeof part === "object" && part !== null,
      )
    : [];

const firstLine = (text: string): string | undefined => {
  const line = text.trim().split(/\r?\n/, 1)[0]?.trim();
  if (line) return line;
  return undefined;
};

const messagePreview = (parts: AgentSessionLabelPart[]): string | undefined => {
  const hasAttachments = parts.some(
    (part) => part.type === "file" || part.type === "data-sandbox-upload",
  );
  for (const part of parts) {
    if (part.type === "text" && typeof part.text === "string") {
      const line = firstLine(part.text);
      if (line && !(hasAttachments && line === ATTACHMENTS_ONLY_TEXT)) {
        return line;
      }
    }
  }
  for (const part of parts) {
    if (part.type === "file" && typeof part.filename === "string") {
      const name = part.filename.trim();
      if (name) return name;
    }
  }
  for (const part of parts) {
    if (part.type === "data-sandbox-upload") {
      const path = part.data?.path;
      if (typeof path === "string" && path.trim()) return path.trim();
    }
  }
  return undefined;
};

const cutPreview = (value: string): string => {
  const chars = Array.from(value);
  if (chars.length <= AGENT_SESSION_LABEL_PREVIEW_MAX_LENGTH) return value;
  return `${chars
    .slice(0, AGENT_SESSION_LABEL_PREVIEW_MAX_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
};

export const agentSessionDateLabel = (lastActiveAt: Date): string =>
  lastActiveAt.toISOString().slice(0, 10);

export type AgentSessionLabelEntry = {
  labelText?: string;
  label: string;
};

type AgentSessionActivity = {
  lastTurnAt: Date | null;
  createdAt: Date;
};

const labelEntry = (
  labelText: string,
  activity: AgentSessionActivity,
): AgentSessionLabelEntry => ({
  labelText,
  label: `${agentSessionDateLabel(lastActiveAtOf(activity))} · ${labelText}`,
});

export const agentSessionLabelTextFromParts = (parts: unknown): string => {
  const preview = messagePreview(parseParts(parts));
  return cutPreview(preview ?? AGENT_SESSION_LABEL_FALLBACK);
};

export const agentSessionLabelFromParts = ({
  createdAt,
  lastTurnAt,
  parts,
}: AgentSessionActivity & {
  parts: unknown;
}): string =>
  labelEntry(agentSessionLabelTextFromParts(parts), { createdAt, lastTurnAt })
    .label;

export const agentSessionLabelTextFromMessages = (
  messages: AgentSessionLabelMessage[],
): string => {
  const firstUser = messages.find((message) => message.role === "user");
  return agentSessionLabelTextFromParts(firstUser?.parts);
};

export const agentSessionLabelFromMessages = ({
  createdAt,
  lastTurnAt,
  messages,
}: AgentSessionActivity & {
  messages: AgentSessionLabelMessage[];
}): string =>
  labelEntry(agentSessionLabelTextFromMessages(messages), {
    createdAt,
    lastTurnAt,
  }).label;

export const triggerAgentSessionLabel = ({
  triggerName,
  startedAt,
}: {
  triggerName: string;
  startedAt: Date;
}): string =>
  `${triggerName} · ${startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export type AgentSessionLabelSource = AgentSessionActivity & {
  id: string;
  activeLeafId: string | null;
  title: string | null;
  triggerLabel?: { triggerName: string; startedAt?: Date | null } | null;
};

const triggerLabelOf = (
  info: { triggerName: string; startedAt?: Date | null },
  createdAt: Date,
): string =>
  triggerAgentSessionLabel({
    triggerName: info.triggerName,
    startedAt: info.startedAt ?? createdAt,
  });

const firstUserMessageId = (
  nodes: Map<string, TreeRow>,
  activeLeafId: string | null,
): string | undefined =>
  activePathOf([...nodes.values()], activeLeafId).find(
    (node) => node.role === "user",
  )?.id;

// why: reads only the tree structure and the first User message's parts, never whole Transcripts
export const loadAgentSessionLabels = async (
  agentSessions: AgentSessionLabelSource[],
): Promise<Map<string, AgentSessionLabelEntry>> => {
  const labels = new Map<string, AgentSessionLabelEntry>();
  const needsMessageLabel = agentSessions.filter(
    (agentSession) => !agentSession.triggerLabel && agentSession.title == null,
  );
  for (const agentSession of agentSessions) {
    if (agentSession.triggerLabel) {
      labels.set(agentSession.id, {
        label: triggerLabelOf(
          agentSession.triggerLabel,
          agentSession.createdAt,
        ),
      });
    } else if (agentSession.title != null) {
      labels.set(
        agentSession.id,
        labelEntry(agentSession.title, {
          createdAt: agentSession.createdAt,
          lastTurnAt: agentSession.lastTurnAt,
        }),
      );
    }
  }
  if (needsMessageLabel.length === 0) return labels;

  const agentSessionIds = needsMessageLabel.map(
    (agentSession) => agentSession.id,
  );
  const treeRows = await db
    .select({
      agentSessionId: agentSessionMessage.agentSessionId,
      id: agentSessionMessage.id,
      parentId: agentSessionMessage.parentId,
      role: agentSessionMessage.role,
      deletedAt: agentSessionMessage.deletedAt,
    })
    .from(agentSessionMessage)
    .where(inArray(agentSessionMessage.agentSessionId, agentSessionIds));

  const nodesByAgentSession = new Map<string, Map<string, TreeRow>>();
  for (const row of treeRows) {
    let nodes = nodesByAgentSession.get(row.agentSessionId);
    if (!nodes) {
      nodes = new Map<string, TreeRow>();
      nodesByAgentSession.set(row.agentSessionId, nodes);
    }
    nodes.set(row.id, row);
  }

  const firstIds = new Map<string, string>();
  const emptyNodes = new Map<string, TreeRow>();
  for (const agentSession of needsMessageLabel) {
    const id = firstUserMessageId(
      nodesByAgentSession.get(agentSession.id) ?? emptyNodes,
      agentSession.activeLeafId,
    );
    if (id) firstIds.set(agentSession.id, id);
  }

  const partsByAgentSession = new Map<string, Map<string, unknown>>();
  const wantedIds = [...new Set(firstIds.values())];
  if (wantedIds.length > 0) {
    const partRows = await db
      .select({
        agentSessionId: agentSessionMessage.agentSessionId,
        id: agentSessionMessage.id,
        parts: agentSessionMessage.parts,
      })
      .from(agentSessionMessage)
      .where(
        and(
          inArray(agentSessionMessage.agentSessionId, agentSessionIds),
          inArray(agentSessionMessage.id, wantedIds),
        ),
      );
    for (const row of partRows) {
      let byId = partsByAgentSession.get(row.agentSessionId);
      if (!byId) {
        byId = new Map();
        partsByAgentSession.set(row.agentSessionId, byId);
      }
      byId.set(row.id, row.parts);
    }
  }

  for (const agentSession of needsMessageLabel) {
    const id = firstIds.get(agentSession.id);
    const parts = id
      ? partsByAgentSession.get(agentSession.id)?.get(id)
      : undefined;
    labels.set(
      agentSession.id,
      labelEntry(agentSessionLabelTextFromParts(parts), {
        createdAt: agentSession.createdAt,
        lastTurnAt: agentSession.lastTurnAt,
      }),
    );
  }
  return labels;
};

export const triggerLabelForRun = async (
  triggerRunId: string,
): Promise<{
  triggerName: string;
  startedAt: Date | null | undefined;
} | null> => {
  const [row] = await db
    .select({
      triggerName: trigger.name,
      startedAt: triggerRun.startedAt,
    })
    .from(triggerRun)
    .innerJoin(trigger, eq(trigger.id, triggerRun.triggerId))
    .where(eq(triggerRun.id, triggerRunId))
    .limit(1);
  return row ?? null;
};

export const agentSessionLabelForLoaded = async ({
  agentSession,
  messages,
}: {
  agentSession: AgentSessionActivity & {
    triggerRunId: string | null;
    title: string | null;
  };
  messages: AgentSessionLabelMessage[];
}): Promise<AgentSessionLabelEntry> => {
  if (agentSession.triggerRunId) {
    const info = await triggerLabelForRun(agentSession.triggerRunId);
    if (info) {
      return { label: triggerLabelOf(info, agentSession.createdAt) };
    }
  }
  if (agentSession.title != null) {
    return labelEntry(agentSession.title, {
      createdAt: agentSession.createdAt,
      lastTurnAt: agentSession.lastTurnAt,
    });
  }
  return labelEntry(agentSessionLabelTextFromMessages(messages), {
    createdAt: agentSession.createdAt,
    lastTurnAt: agentSession.lastTurnAt,
  });
};

type AgentSessionLabelLookupTarget = AgentSessionActivity & { id: string };

export const agentSessionLabelFromLookup = (
  labels: ReadonlyMap<string, AgentSessionLabelEntry>,
  agentSession: AgentSessionLabelLookupTarget,
): AgentSessionLabelEntry =>
  labels.get(agentSession.id) ??
  labelEntry(agentSessionLabelTextFromParts(undefined), {
    createdAt: agentSession.createdAt,
    lastTurnAt: agentSession.lastTurnAt,
  });

export const agentSessionLabelTextFromLookup = (
  labels: ReadonlyMap<string, AgentSessionLabelEntry>,
  agentSession: AgentSessionLabelLookupTarget,
): string =>
  agentSessionLabelFromLookup(labels, agentSession).labelText ??
  agentSessionLabelTextFromParts(undefined);
