import type { PlatypusUIMessage } from "../types.ts";
import type {
  CachedInputTokens,
  CappedFilePart,
  ConcreteModelId,
  ModelSwitch,
  ModelUsage,
  UnloadedToolSet,
} from "@platypus/schemas";
import type { AgentSessionSummaryRow } from "../services/agent-session-summary.ts";
import type { SessionRunEnding } from "../services/agent-session-run-lifecycle.ts";
import type { RunEventRecorder, RunEventScope } from "./run-events.ts";
import type { GenerationField, RunPlan } from "./run-plan.ts";

export type RunId = string;

export type TurnRequest = {
  agentId: string;
  automatic?: true;
};

export type RunProgress = {
  runId: RunId;
  messages: PlatypusUIMessage[];
  stats: RunStats;
};

export type TurnEnding = SessionRunEnding & { stats: RunStats };

export type DelegatedTurn = {
  agentSessionId: string;
  // why: the Turn record's id, which tells two requests to one Session apart
  turnId: string;
  // why: settles once the Turn's end is saved, however it ended
  ended: Promise<TurnEnding>;
  cancel: () => void;
};

// why: what a call that waits gets for a request sent to a Session that worked
export type SettledRequest =
  | DelegatedTurn
  // why: another call's result answers it
  | { covered: true }
  | { notDone: true };

export type JoinedRequest = {
  agentSessionId: string;
  // why: its message's id, since the Turn that reads it is not known yet
  requestId: string;
  // why: only a parent that waits asks
  settled: () => Promise<SettledRequest>;
};

export type Delegation = {
  // why: a Trigger run or A2A Session waits for each task and cancels it with itself; the User's own Session does neither
  waits: boolean;
  // why: resolves once the Turn is claimed, before its Tools load
  start: (task: {
    agentId: string;
    text: string;
    toolCallId: string;
    // why: a Session this parent delegated earlier, as the model named it; absent to start a new one
    continues?: string;
    // why: aborting it cancels the Turn, also one not claimed yet
    signal?: AbortSignal;
    events?: RunEventScope;
    onProgress?: (progress: RunProgress) => void;
  }) => Promise<DelegatedTurn | JoinedRequest>;
};

export type ParentRunContext = {
  runId: RunId;
  // why: absent for a delegated Turn, which can't delegate
  delegation?: Delegation;
  setDelegateUsage: (delegateRunId: RunId, stats: RunStats) => void;
  setDelegatedSession: (toolCallId: string, agentSessionId: string) => void;
};

export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";

export type FallbackTurn = {
  plan: Pick<RunPlan, Exclude<GenerationField, "system">>;
  system: string;
};

export type RunStats = {
  steps?: number;
  toolCalls?: Array<{ name: string; count: number }>;
  inputTokens?: number;
  outputTokens?: number;
  usageByModel?: ModelUsage[];
  contextOccupancy?: number;
  truncatedByTokenLimit?: true;
  stoppedAtStepLimit?: true;
  fallback?: ModelSwitch;
} & CachedInputTokens;

export type TurnInput = {
  request: TurnRequest;
  messages: PlatypusUIMessage[];
  agentSessionSummaries?: AgentSessionSummaryRow[];
  memorySnapshot?: string;
  includeMemories: boolean;
};

export type RunInput = {
  runId: RunId;
  turnId?: string;
} & TurnInput;

export type TurnFacts = {
  agentId?: string;
  automatic?: true;
  searchUnavailable?: boolean;
  prepDurationMs?: number;
  summaryId?: string;
  cappedFileParts?: CappedFilePart[];
};

export type ResolvedGeneration = {
  agentId: string;
  providerId: string;
  modelId: string;
};

export type ResolvedRunPlan = {
  resolved: ResolvedGeneration;
  resolvedModelId: ConcreteModelId;
  unloadedToolSets?: readonly UnloadedToolSet[];
  contextWindow?: number;
  textBudgetChars?: number;
  readOnlyToolNames?: ReadonlySet<string>;
};

export interface RunSink {
  onStart(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    memorySnapshot?: string;
    events?: RunEventRecorder;
  }): Promise<void>;
  onResolved(ctx: { runId: RunId; plan: ResolvedRunPlan }): Promise<void>;
  onProgress(ctx: RunProgress): Promise<void>;
  onOutput?(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
  }): Promise<void>;
  onSteeringDelivered?(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
  }): Promise<void>;
  onFinish(ctx: {
    runId: RunId;
    status: RunStatus;
    messages: PlatypusUIMessage[];
    stats: RunStats;
    error?: Error;
    finalText?: string;
    stoppedByShutdown?: boolean;
  }): Promise<void>;
}
