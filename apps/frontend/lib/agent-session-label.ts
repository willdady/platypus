import { formatDate, type DateFormatOptions } from "./format-date";

type AgentSessionLabelLike = {
  labelText?: string;
  label?: string;
  triggerName?: string;
  lastActiveAt?: Date | string | number | null;
  createdAt: Date | string | number;
};

// why: the API sends normal labels' text separately from the date; a Trigger run's complete label has no date added
export function agentSessionLabel(
  agentSession: AgentSessionLabelLike,
  locale?: string,
  options?: DateFormatOptions,
): string {
  const text = agentSessionLabelText(agentSession);
  if (
    agentSession.triggerName === undefined &&
    agentSession.labelText === undefined
  )
    return text;
  const activeAt = new Date(
    agentSession.lastActiveAt ?? agentSession.createdAt,
  );
  if (Number.isNaN(activeAt.getTime())) return text;
  return `${formatDate(activeAt, locale, options)} · ${text}`;
}

export function agentSessionLabelText(
  agentSession: AgentSessionLabelLike,
): string {
  return (
    agentSession.triggerName ??
    agentSession.labelText ??
    agentSession.label ??
    "New session"
  );
}

export function groupAgentSessionsByDate<T extends AgentSessionLabelLike>(
  agentSessions: readonly T[],
  locale?: string,
  options?: DateFormatOptions,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const agentSession of agentSessions) {
    const date = formatDate(
      agentSession.lastActiveAt ?? agentSession.createdAt,
      locale,
      options,
    );
    const group = groups.get(date);
    if (group) group.push(agentSession);
    else groups.set(date, [agentSession]);
  }
  return groups;
}
