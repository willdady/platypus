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
import type { WorkspaceScope } from "../scope.ts";
import type { RunTimeouts } from "./run-registry.ts";
import type { RunEventRecorder } from "./run-events.ts";
import type { GenerationField, RunPlan } from "./run-plan.ts";

export type RunId = string;

export type TurnRequest = {
  agentId: string;
  automatic?: true;
};

// why: resolves with the delegated Session's id once its Turn is claimed, before its Tools load
export type StartDelegatedTurn = (task: {
  agentId: string;
  text: string;
  toolCallId: string;
}) => Promise<string>;

export type ParentRunContext = {
  runId: RunId;
  // why: absent for a Trigger run or A2A Session, whose Agent waits for each task instead
  startDelegatedTurn?: StartDelegatedTurn;
  scope: WorkspaceScope;
  timeouts?: RunTimeouts;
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
  onProgress(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    stats: RunStats;
  }): Promise<void>;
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
