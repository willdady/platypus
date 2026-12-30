import { AsyncLocalStorage } from "node:async_hooks";

export type AgentChain = readonly string[];

const chainStorage = new AsyncLocalStorage<AgentChain>();

export const currentCausingAgents = (): AgentChain =>
  chainStorage.getStore() ?? [];

export function withCausation<T>(chain: AgentChain, fn: () => T): T {
  if (chain.length === 0) return fn();
  return chainStorage.run(chain, fn);
}

export function withAgentCausation<T>(
  agentId: string | undefined,
  fn: () => T,
): T {
  return agentId ? withCausation([agentId], fn) : fn();
}

export const childCausation = (agentId: string): AgentChain => [
  ...currentCausingAgents(),
  agentId,
];

export function withChildCausation<T>(agentId: string, fn: () => T): T {
  return chainStorage.run(childCausation(agentId), fn);
}

const originatingTriggerStorage = new AsyncLocalStorage<{
  triggerId?: string;
}>();

export const currentOriginatingTrigger = (): string | undefined =>
  originatingTriggerStorage.getStore()?.triggerId;

export function withOriginatingTrigger<T>(
  triggerId: string | undefined,
  fn: () => T,
): T {
  return originatingTriggerStorage.run({ triggerId }, fn);
}

// why: a request read into a running Turn brings its own chain; changed in place, because that Turn's work already runs under this one
export const joinCausation = (chain: AgentChain, triggerId?: string): void => {
  const current = chainStorage.getStore() as string[] | undefined;
  current?.push(...chain.filter((id) => !current.includes(id)));
  const origin = originatingTriggerStorage.getStore();
  if (origin) origin.triggerId ??= triggerId;
};

export type RunSource =
  | { kind: "agentSession"; agentSessionId: string }
  | { kind: "triggerRun"; triggerRunId: string };

const runSourceStorage = new AsyncLocalStorage<RunSource>();

export const currentRunSource = (): RunSource | undefined =>
  runSourceStorage.getStore();

export function withRunSource<T>(source: RunSource, fn: () => T): T {
  return runSourceStorage.run(source, fn);
}
