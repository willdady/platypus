import { formatDate, type DateFormatOptions } from "./format-date";

type AgentSessionLabelLike = {
  labelText?: string;
  label?: string;
  createdAt: Date | string | number;
};

// why: the API sends normal labels' text separately from the date; a Trigger run's complete label has no date added
export function agentSessionLabel(
  agentSession: AgentSessionLabelLike,
  locale?: string,
  options?: DateFormatOptions,
): string {
  if (agentSession.labelText === undefined)
    return agentSession.label ?? "New session";
  const createdAt = new Date(agentSession.createdAt);
  if (Number.isNaN(createdAt.getTime())) return agentSession.labelText;
  return `${formatDate(createdAt, locale, options)} · ${agentSession.labelText}`;
}
