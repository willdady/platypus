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
  if (agentSession.triggerName !== undefined) {
    const activeAt = new Date(
      agentSession.lastActiveAt ?? agentSession.createdAt,
    );
    if (Number.isNaN(activeAt.getTime())) return agentSession.triggerName;
    return `${formatDate(activeAt, locale, options)} · ${agentSession.triggerName}`;
  }
  if (agentSession.labelText === undefined)
    return agentSession.label ?? "New session";
  const activeAt = new Date(
    agentSession.lastActiveAt ?? agentSession.createdAt,
  );
  if (Number.isNaN(activeAt.getTime())) return agentSession.labelText;
  return `${formatDate(activeAt, locale, options)} · ${agentSession.labelText}`;
}
