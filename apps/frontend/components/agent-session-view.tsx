"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { replaceSearchParam } from "@/lib/search-params";
import { TurnAnnouncer } from "./turn-announcer";
import { ConversationOpenAtEnd } from "./conversation-open-at-end";
import { StartWhenIdle } from "./start-when-idle";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  PromptInputButton,
  PromptInputSubmit,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { useChat } from "@ai-sdk/react";
import { useSWRConfig } from "swr";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import {
  BotMessageSquare,
  GlobeIcon,
  Info,
  PaperclipIcon,
  SquareIcon,
} from "lucide-react";
import { nanoid } from "nanoid";
import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type {
  Provider,
  AgentResponse,
  AgentSession,
  ArchivedAgent,
  ToolSet,
  Skill,
  ArtifactList,
} from "@platypus/schemas";
import {
  BUILT_IN_AGENT_SESSION_COMMANDS,
  isBuiltInAgentSessionCommandName,
  nextTurnOccupancy,
  SANDBOX_TOOLSET_ID,
  type AgentSessionInboxDelivery,
  type Sandbox,
  type PlatypusUIMessage,
} from "@platypus/schemas";
import { cn, joinUrl, optionalFetcher } from "@/lib/utils";
import { orgRoutes, SESSIONS_TRAY_PARAM, workspaceRoutes } from "@/lib/routes";
import { agentSessionColumnClass } from "@/lib/artifact-panel-split";
import {
  awaitsToolApproval,
  isTurnInFlight,
  resultWaitingForAutomaticReply,
  runMayBeLive,
  snapshotMessages,
} from "@/lib/turn-recovery";
import { matchesCollectionList, scopedPath, scopedUrl } from "@/lib/api-write";
import { useDelegatedTasks } from "@/hooks/use-delegated-tasks";
import { useSandboxUploads } from "@/hooks/use-sandbox-uploads";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useSidebar } from "@/components/ui/sidebar";
import { ArchivedBadge } from "@/components/archived-badge";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useModelSelection } from "@/hooks/use-model-selection";
import { useAgentSessionTranscript } from "@/hooks/use-agent-session-transcript";
import { prepareTurnRequest } from "@/lib/turn-transport";
import { resolveModel } from "@/lib/resolve-model";
import {
  clearedInputToolCallIds,
  clearedToolCallIds,
} from "@/lib/tool-result-clearing";
import {
  appliedTranscriptSummary,
  occupancyIsStaleAfterSummary,
  summarisingStatusOf,
} from "@/lib/agent-session-summary";
import { TranscriptSummaryDivider } from "./transcript-summary-divider";
import { SessionRecap } from "./session-recap";
import { TurnStatus } from "./turn-status";
import { useStableSet } from "@/hooks/use-stable-set";
import { useTimeout } from "@/hooks/use-timeout";
import { useStreamingFavicon } from "@/hooks/use-streaming-favicon";
import {
  ContextMeter,
  ContextMeterEntrance,
  ContextWindowHint,
} from "./context-meter";
import { useMessageEditing } from "@/hooks/use-message-editing";
import { useTurn } from "@/hooks/use-turn";
import { useStopAgentSession } from "@/hooks/use-stop-agent-session";
import { useMutation } from "@/hooks/use-mutation";
import { silentSubmitError } from "@/lib/silent-submit-error";
import { Dialog, DialogTrigger } from "./ui/dialog";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import {
  canCreateAgent,
  canManageOrgSharedResource,
  canSendAgentSessionMessages,
} from "@/lib/authorization";
import { useCanConfigureWorkspaceResource } from "@/hooks/use-can-configure-workspace-resource";
import { NoProvidersEmptyState } from "./no-providers-empty-state";
import { FirstAgentForm } from "./first-agent-form";
import { shouldOfferFirstAgent } from "@/lib/first-agent";
import { AgentInfoDialog } from "./agent-info-dialog";
import { AgentSessionErrorDialog } from "./agent-session-error-dialog";
import {
  isTooltipEscape,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AgentSessionMessage } from "./agent-session-message";
import { ArtifactViewer, type ArtifactLive } from "./artifact-viewer";
import {
  ARTIFACT_TAB_PARAM,
  parseArtifactTab,
  type ArtifactTab,
} from "@/lib/artifact-params";
import {
  artifactLiveFromPart,
  findArtifactToolPart,
  storedArtifactOf,
  type ArtifactOpenTarget,
} from "./artifact-tool-card";
import { AgentSessionArtifactSplit } from "./agent-session-artifact-split";
import {
  AgentSessionFilesPanel,
  agentSessionArtifactCountEntity,
  agentSessionFilesData,
  isAgentSessionArtifactsKey,
} from "./agent-session-files-panel";
import { HeaderActionsPortal } from "./header-actions";
import { AgentAvatar } from "./agent-avatar";
import { MessageEditor } from "./message-editor";
import { AgentSessionReconnectingNotice } from "./agent-session-reconnecting-notice";
import {
  AgentSessionsButton,
  AgentSessionsPanel,
} from "./agent-sessions-panel";
import { SessionsTrayLink } from "./sessions-tray-link";
import { LongSessionNotice } from "./long-session-notice";
import { MemoryOffNotice } from "./memory-off-notice";
import { useLongSessionNotice } from "@/hooks/use-long-session-notice";
import { useWorkspace } from "@/hooks/use-workspace";
import { startSessionRecap } from "@/lib/agent-session-recap";
import { toast } from "sonner";
import { copyWithToast } from "@/lib/clipboard";
import { AgentSessionComposer } from "./agent-session-composer";
import { AgentSessionInbox } from "./agent-session-inbox";
import { COMPOSER_NOTICE_SLOT, ComposerNotice } from "./composer-notice";
import { RunningTasks } from "./running-tasks";
import { AgentSessionStopButton } from "./agent-session-stop-button";
import { SteeringMessageAnnouncer } from "./steering-message-announcer";
import { useAgentSessionInbox } from "@/hooks/use-agent-session-inbox";
import { useWorkspaceOpenAgent } from "@/hooks/use-workspace-open-agent";
import { useFirstShownMessage } from "@/hooks/use-first-shown-message";
import { useIsHydrating } from "@/hooks/use-is-hydrating";
import { useEndedTaskIds } from "@/hooks/use-ended-task-ids";
import { steeringEntryIdsFromMessages } from "@/lib/steering-messages";
import { messageDisplayText } from "@/lib/message-parts";
import {
  draftFromReturnedEntries,
  inboxCommandRefusal,
  inboxPartsFromMessage,
  inboxPartsHaveAttachments,
  partsForInboxEdit,
  type InboxEntryView,
  type InboxRestore,
} from "@/lib/agent-session-inbox";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { AgentSessionSkeleton } from "./agent-session-skeleton";
import { ListError } from "./list-state";
import { SessionNotFound } from "./session-not-found";
import {
  builtInCommandOf,
  skillsForAgent,
  type SlashCommand,
} from "@/lib/slash-commands";

const ESCAPE_OWNERS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

const COMPACTING_STATUS = "Summarising the conversation...";

function AgentSessionNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-center h-full p-8">
      <div className="w-full xl:w-4/5 max-w-4xl">{children}</div>
    </div>
  );
}

// why: the narrow row bleeds over the footer's padding so the tint reaches the edges
const CONTEXT_FOOTER_PLACEMENT =
  "order-last -mx-3 w-[calc(100%+1.5rem)] sm:order-none sm:mx-0 sm:mr-auto sm:w-auto";

const CONTEXT_FOOTER_BAND =
  "mt-1.5 rounded-b-md bg-foreground/5 px-3 py-1.5 sm:mt-0 sm:rounded-none sm:bg-transparent sm:p-0";

const ARTIFACT_PARAM = "artifact";
const ARTIFACT_FULL_SCREEN_PARAM = "artifactFullScreen";
const FILES_PARAM = "files";
const PARAM_ON = "1";
const CALL_PREFIX = "call:";

function artifactParamOf(target: ArtifactOpenTarget): string {
  return "id" in target
    ? `${target.id}:${target.version}`
    : `${CALL_PREFIX}${target.toolCallId}`;
}

function artifactTargetFromParam(
  value: string | null,
): ArtifactOpenTarget | null {
  if (!value) return null;
  if (value.startsWith(CALL_PREFIX)) {
    return { toolCallId: value.slice(CALL_PREFIX.length) };
  }
  const split = value.lastIndexOf(":");
  const version = Number(value.slice(split + 1));
  return split > 0 && Number.isInteger(version) && version > 0
    ? { id: value.slice(0, split), version }
    : null;
}

// why: outlives the Session remount between Sessions; keyed by Session so another Session or Workspace starts fresh
const filesCountBySession = new Map<string, number>();

export function AgentSessionView({
  orgId,
  workspaceId,
  agentSessionId,
  initialAgentId,
  isNewSessionRoute = false,
}: {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  initialAgentId?: string;
  isNewSessionRoute?: boolean;
}) {
  const { actor, ownsWorkspace, isAuthLoading } = useAuth();
  const { open: sidebarOpen, isMobile } = useSidebar();
  const canConfigureProviders = useCanConfigureWorkspaceResource("provider");
  const canSendMessages = canSendAgentSessionMessages(ownsWorkspace);
  const canCreateAgents = canCreateAgent(ownsWorkspace);
  const backendUrl = useBackendUrl();
  const { data: workspace } = useWorkspace(orgId, workspaceId);
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const { mutate: mutateCache } = useSWRConfig();
  const refreshArtifacts = useCallback(() => {
    void mutateCache((key) =>
      isAgentSessionArtifactsKey(key, agentSessionId),
    ).catch(() => {});
  }, [mutateCache, agentSessionId]);
  const refreshAgentSessionList = useCallback(() => {
    void mutateCache((key) =>
      matchesCollectionList(key, backendUrl || "", "sessions", scope),
    ).catch(() => {});
  }, [mutateCache, backendUrl, scope]);
  const refreshAgentList = useCallback(() => {
    void mutateCache((key) =>
      matchesCollectionList(key, backendUrl || "", "agents", scope),
    ).catch(() => {});
  }, [mutateCache, backendUrl, scope]);
  const refreshAgentSessionAfterTurn = useCallback(() => {
    refreshArtifacts();
    refreshAgentSessionList();
  }, [refreshArtifacts, refreshAgentSessionList]);
  const refreshMemoryFacts = useCallback(() => {
    void mutateCache((key) =>
      matchesCollectionList(key, backendUrl || "", "user-facts", scope),
    ).catch(() => {});
  }, [mutateCache, backendUrl, scope]);
  const searchParams = useSearchParams();
  const artifactParam = searchParams.get(ARTIFACT_PARAM);
  const openArtifact = useMemo(
    () => artifactTargetFromParam(artifactParam),
    [artifactParam],
  );
  // why: in the URL beside the open Artifact, so a refresh or a link keeps it
  const artifactFullScreen =
    openArtifact !== null &&
    searchParams.get(ARTIFACT_FULL_SCREEN_PARAM) === PARAM_ON;
  // why: in the URL too, so a refresh lands on the tab the user was on
  const artifactTab = parseArtifactTab(searchParams.get(ARTIFACT_TAB_PARAM));
  const setArtifactTab = useCallback(
    (tab: ArtifactTab) => replaceSearchParam(ARTIFACT_TAB_PARAM, tab),
    [],
  );
  const setOpenArtifact = useCallback(
    (target: ArtifactOpenTarget | null) =>
      replaceSearchParam(ARTIFACT_PARAM, target && artifactParamOf(target)),
    [],
  );
  // why: the Files panel's open flag lives in the URL beside the Artifact's
  const filesPanelOpen = searchParams.get(FILES_PARAM) === PARAM_ON;
  const setFilesPanelOpen = useCallback(
    (open: boolean) => replaceSearchParam(FILES_PARAM, open ? PARAM_ON : null),
    [],
  );
  const setArtifactFullScreen = useCallback(
    (on: boolean) =>
      replaceSearchParam(ARTIFACT_FULL_SCREEN_PARAM, on ? PARAM_ON : null),
    [],
  );
  // why: the count remounts the panel, so re-clicking the same Card resets it
  const [openArtifactCount, setOpenArtifactCount] = useState(0);
  const openArtifactFromCard = useCallback(
    (target: ArtifactOpenTarget) => {
      setOpenArtifact(target);
      setOpenArtifactCount((count) => count + 1);
      setArtifactFullScreen(false);
      replaceSearchParam(ARTIFACT_TAB_PARAM, null);
    },
    [setOpenArtifact, setArtifactFullScreen],
  );
  const sessionsTrayParam = searchParams.get(SESSIONS_TRAY_PARAM);
  const sessionsTrayOpen = sessionsTrayParam !== null;
  // why: clearing the Artifact clears the trays' flags too, as the URL contract requires
  const closeArtifact = useCallback(() => {
    setOpenArtifact(null);
    setArtifactFullScreen(false);
    replaceSearchParam(ARTIFACT_TAB_PARAM, null);
    replaceSearchParam(FILES_PARAM, null);
    replaceSearchParam(SESSIONS_TRAY_PARAM, null);
  }, [setOpenArtifact, setArtifactFullScreen]);
  const agentSessionUrl = joinUrl(
    backendUrl || "",
    `${scopedPath("sessions", scope)}/${agentSessionId}`,
  );

  const {
    data: providersData,
    results: providers,
    error: providersError,
    isLoading,
    mutate: mutateProviders,
  } = useScopedList<Provider>("providers", scope);

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    isLoading: agentsLoading,
    mutate: mutateAgents,
  } = useScopedList<AgentResponse>("agents", scope);

  const { results: archivedAgents } = useScopedList<ArchivedAgent>(
    ARCHIVED_AGENTS_ENTITY,
    scope,
  );

  const agentsIfLoaded = agentsData?.results;

  const { results: toolSets } = useScopedList<ToolSet>("tools", scope);

  const { data: sandbox } = useScopedSWR<Sandbox | null>("sandbox", scope, {
    fetcher: optionalFetcher,
  });
  const sandboxUploads = useSandboxUploads(
    scopedUrl(backendUrl || "", "sandbox/file", scope),
  );

  const { results: skills } = useScopedList<Skill>("skills", scope);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<PlatypusUIMessage>({
        api: scopedUrl(
          backendUrl || "",
          `sessions/${agentSessionId}/turns`,
          scope,
        ),
        credentials: "include",
        prepareSendMessagesRequest: prepareTurnRequest,
      }),
    [backendUrl, agentSessionId, scope],
  );

  const { data: storedAgentSession } = useScopedSWR<AgentSession | null>(
    `sessions/${agentSessionId}`,
    scope,
    { fetcher: optionalFetcher },
  );
  const {
    messages,
    setMessages,
    sendMessage,
    status,
    regenerate,
    addToolApprovalResponse,
    error,
    stop,
  } = useChat<PlatypusUIMessage>({
    id: agentSessionId,
    // why: a transcript already read shows on the first render, not after an effect
    messages: snapshotMessages(storedAgentSession),
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    experimental_throttle: 50,
  });

  // why: the label holds a date in the reader's locale, which the server doesn't know
  const isHydrating = useIsHydrating();
  const firstShownMessage = useFirstShownMessage(
    agentSessionId,
    messages.length,
  );

  const steeringEntryIds = useMemo(
    () => steeringEntryIdsFromMessages(messages),
    [messages],
  );
  const [taskRunning, setTaskRunning] = useState(false);
  const [resultWaiting, setResultWaiting] = useState(false);
  const {
    entries: inboxEntries,
    refresh: refreshInbox,
    saveEntry: saveInboxEntry,
    updateEntry: updateInboxEntry,
    changeDelivery: changeInboxDelivery,
    removeEntry: removeInboxEntry,
  } = useAgentSessionInbox({
    scope,
    agentSessionId,
    agentSessionUrl,
    ownTurnLive: isTurnInFlight(status),
    taskRunning,
    resultWaiting,
  });
  const waitingInboxEntries = useMemo(
    () =>
      inboxEntries.filter(
        (entry) => entry.kind === "user" && !steeringEntryIds.has(entry.id),
      ),
    [inboxEntries, steeringEntryIds],
  );
  const inboxWaitingIds = useMemo(
    () => new Set(inboxEntries.map((entry) => entry.id)),
    [inboxEntries],
  );
  const [restoreDraft, setRestoreDraft] = useState<InboxRestore | null>(null);
  const restoreSequence = useRef(0);
  const handleRestoreApplied = useCallback((id: number) => {
    setRestoreDraft((current) => (current?.id === id ? null : current));
  }, []);
  const returnToComposer = useCallback(
    (entries: Parameters<typeof draftFromReturnedEntries>[0]) => {
      const draft = draftFromReturnedEntries(entries);
      if (
        !draft.text &&
        draft.files.length === 0 &&
        draft.sandboxUploads.length === 0
      ) {
        return;
      }
      restoreSequence.current += 1;
      setRestoreDraft({ ...draft, id: restoreSequence.current });
    },
    [],
  );
  const handleInboxReturned = useCallback(
    (entries: InboxEntryView[]) => {
      refreshInbox();
      returnToComposer(
        entries.filter((entry) => !steeringEntryIds.has(entry.id)),
      );
    },
    [refreshInbox, returnToComposer, steeringEntryIds],
  );

  const handleTurnFinish = useCallback(() => {
    refreshAgentSessionAfterTurn();
    refreshInbox();
  }, [refreshAgentSessionAfterTurn, refreshInbox]);

  const seenMemoryFactCalls = useRef(new Set<string>());
  useEffect(() => {
    let refreshed = false;
    for (const message of messages) {
      for (const part of message.parts) {
        if (!isToolUIPart(part)) continue;
        const toolName = getToolName(part);
        if (toolName !== "rememberFact" && toolName !== "forgetFact") continue;
        if (part.state !== "output-available") continue;
        const key = `${agentSessionId}:${part.toolCallId}`;
        if (seenMemoryFactCalls.current.has(key)) continue;
        seenMemoryFactCalls.current.add(key);
        refreshed = true;
      }
    }
    if (refreshed) refreshMemoryFacts();
  }, [messages, agentSessionId, refreshMemoryFacts]);

  const openArtifactPart = useMemo(
    () =>
      openArtifact && "toolCallId" in openArtifact
        ? findArtifactToolPart(messages, openArtifact.toolCallId)
        : undefined,
    [messages, openArtifact],
  );
  const openStoredArtifact =
    openArtifact && "id" in openArtifact
      ? openArtifact
      : openArtifactPart && storedArtifactOf(openArtifactPart);
  const openLiveArtifact: ArtifactLive | undefined = openArtifactPart
    ? artifactLiveFromPart(openArtifactPart)
    : undefined;
  const artifactPanelOpen = Boolean(
    openArtifact && (openStoredArtifact || openLiveArtifact),
  );
  // why: the files list sits in the same split as an Artifact, so the Session column fills its side the same way
  const sidePanelOpen = artifactPanelOpen || sessionsTrayOpen || filesPanelOpen;

  const filesData = useMemo(() => agentSessionFilesData(messages), [messages]);
  const { data: agentSessionArtifactsData } = useScopedSWR<ArtifactList>(
    agentSessionArtifactCountEntity(agentSessionId),
    scope,
  );
  const filesCount =
    (agentSessionArtifactsData?.totalCount ?? 0) +
    filesData.attachments.length +
    filesData.uploads.length +
    filesData.offered.length;

  const {
    agentSessionData,
    isAgentSessionLoading,
    refreshAgentSession,
    runBelief,
    errorTreatment,
    runHeldElsewhere,
    effectiveStatus,
    parentOf,
    positions,
    isRegenerable,
    switchAlternative,
    deleteMessage,
    compact,
    isTranscriptPending,
  } = useAgentSessionTranscript({
    scope,
    agentSessionId,
    agentSessionUrl,
    messages,
    setMessages,
    status,
    error,
    inboxWaiting: waitingInboxEntries.length > 0,
    taskRunning,
    resultWaiting,
    onTurnFinish: handleTurnFinish,
    onMessagesRefused: returnToComposer,
    onAgentSessionChanged: refreshAgentSessionList,
  });
  const resultWaitingNow = resultWaitingForAutomaticReply({
    sessionStatus: agentSessionData?.status,
    automaticRepliesPaused: agentSessionData?.automaticRepliesPaused,
    lastActiveAt: agentSessionData?.lastActiveAt,
    messages,
    inboxEntries,
  });
  if (resultWaiting !== resultWaitingNow) setResultWaiting(resultWaitingNow);
  useStreamingFavicon(runMayBeLive(runBelief));

  const [hasSeenStoredAgentSession, setHasSeenStoredAgentSession] = useState(
    Boolean(agentSessionData),
  );
  if (agentSessionData && !hasSeenStoredAgentSession) {
    setHasSeenStoredAgentSession(true);
  }
  useEffect(() => {
    if (!agentSessionData) return;
    if (!new URLSearchParams(window.location.search).has("agentId")) return;
    replaceSearchParam("agentId", null);
  }, [agentSessionData]);

  const { selection, isResolved } = useModelSelection({
    agentSessionData: agentSessionData ?? undefined,
    agents: agentsIfLoaded,
    isAgentSessionLoading:
      isAgentSessionLoading && agentSessionData === undefined,
    initialAgentId,
  });

  const [isAgentInfoDialogOpen, setIsAgentInfoDialogOpen] = useState(false);
  const [showErrorDialog, setShowErrorDialog] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const scheduleCopiedReset = useTimeout();

  useResetOnChange(error, () => {
    if (error && errorTreatment === "failure") {
      setShowErrorDialog(true);
    }
  });

  const { agentId } = selection;

  const selectedAgent = useMemo(
    () => (agentId ? (agents.find((a) => a.id === agentId) ?? null) : null),
    [agentId, agents],
  );
  const archivedSelectedAgent = useMemo(
    () =>
      !selectedAgent && agentId
        ? (archivedAgents.find((a) => a.id === agentId) ?? null)
        : null,
    [agentId, archivedAgents, selectedAgent],
  );
  const displayAgent = selectedAgent ?? archivedSelectedAgent;
  const openingAgentId = useWorkspaceOpenAgent()?.openingAgentId;
  const openingAgent = agents.find((agent) => agent.id === openingAgentId);
  // why: the skeleton already stands for the Agent being opened, so the header names that one
  const headerAgent = openingAgent ?? displayAgent;
  const agentDetachedReadOnly =
    agentSessionData?.readOnlyReason === "agent_detached";
  const agentArchivedReadOnly =
    agentSessionData?.readOnlyReason === "agent_archived";
  const agentIsDetached =
    archivedSelectedAgent?.reason === "detached" || agentDetachedReadOnly;
  const agentIsArchived =
    archivedSelectedAgent?.reason === "archived" || agentArchivedReadOnly;

  const agentSessionHasNoAgent =
    Boolean(agentSessionData) && !agentSessionData?.agentId;
  const a2aClientReadOnly = agentSessionData?.readOnlyReason === "a2a_client";
  const triggerRunReadOnly = agentSessionData?.readOnlyReason === "trigger_run";
  const delegatedTaskReadOnly =
    agentSessionData?.readOnlyReason === "delegated_task";
  const delegatedBy = agentSessionData?.delegatedBy;
  const delegatedReadOnlyReason = delegatedTaskReadOnly
    ? `This task was delegated by ${delegatedBy?.agentName ?? "another Agent"}, so you can't reply to it.`
    : null;
  const agentSessionReadOnlyReason =
    delegatedReadOnlyReason ??
    (a2aClientReadOnly
      ? agentSessionData?.a2aClientName
        ? `This session belongs to ${agentSessionData.a2aClientName}, an A2A client. Only it can add messages.`
        : "This session belongs to an A2A client. Only it can add messages."
      : triggerRunReadOnly
        ? "This session belongs to a Trigger run, so it can't be changed here."
        : agentDetachedReadOnly
          ? "This agent is no longer attached to this workspace. An organization admin must attach it again to continue this session."
          : agentArchivedReadOnly
            ? ownsWorkspace
              ? "This agent is archived. Restore it to continue this session."
              : "This agent is archived."
            : agentSessionHasNoAgent
              ? "This session has no Agent, so it can't be continued."
              : null);
  const canInteract = canSendMessages && !agentSessionReadOnlyReason;

  const agentSkills = useMemo(
    () => skillsForAgent(skills, selectedAgent ? selectedAgent.skillIds : []),
    [selectedAgent, skills],
  );

  const resolvedModel = resolveModel({
    providers,
    agents,
    selection: { agentId },
  });

  const contextWindow = resolvedModel?.contextWindow;

  // why: an Organization Provider is read-only from Workspace settings
  const contextWindowHref =
    resolvedModel?.providerScope === "organization"
      ? canManageOrgSharedResource(actor)
        ? orgRoutes(orgId).settings.providers
        : undefined
      : canConfigureProviders
        ? workspaceRoutes(orgId, workspaceId).settings.providers
        : undefined;
  const [search, setSearch] = useState(false);
  const { run: compactAgentSession, pending: compacting } = useMutation(
    async (argument?: string) => {
      const outcome = await compact(argument);
      if (outcome.outcome !== "success") {
        toast.error(outcome.message);
        throw silentSubmitError();
      }
      refreshAgentSession();
    },
  );

  useResetOnChange(
    resolvedModel === null ? null : resolvedModel.canSearch,
    () => {
      if (resolvedModel && !resolvedModel.canSearch) setSearch(false);
    },
  );

  useEffect(() => {
    if (!isAgentInfoDialogOpen) return;
    void mutateAgents().catch(() => {});
  }, [isAgentInfoDialogOpen, mutateAgents]);

  useEffect(() => {
    if (status === "streaming" && agentSessionData === null) {
      refreshAgentSession();
    }
  }, [agentSessionData, refreshAgentSession, status]);

  const hadWaitingEntries = useRef(false);
  useEffect(() => {
    const waiting = waitingInboxEntries.length > 0;
    if (hadWaitingEntries.current && !waiting) {
      // why: a claimed entry starts its Turn as the Inbox empties; catch that Turn now
      refreshAgentSession();
    }
    hadWaitingEntries.current = waiting;
  }, [waitingInboxEntries.length, refreshAgentSession]);

  const turnInFlight = isTurnInFlight(effectiveStatus);
  const { stop: stopAgentSession, stopPending: agentSessionStopPending } =
    useStopAgentSession({
      scope,
      agentSessionId,
      running: turnInFlight,
      onStopped: refreshAgentSession,
    });
  const {
    delegatedSessionIds,
    lastMessageDelegatedSessionIds,
    delegatedSessionStatuses,
    runningTasks,
    waitingResultIds,
    refresh: refreshDelegatedTasks,
  } = useDelegatedTasks({
    scope,
    agentSessionId,
    sessionExists: agentSessionData !== undefined && agentSessionData !== null,
    messages,
    agents,
    inboxEntries,
    turnInFlight,
  });
  const anyTaskRunning = runningTasks.length > 0;
  if (taskRunning !== anyTaskRunning) setTaskRunning(anyTaskRunning);
  const runningTaskIds = useMemo(
    () => runningTasks.map((task) => task.id),
    [runningTasks],
  );
  const endedRunningTasks = useEndedTaskIds(runningTaskIds, agentSessionId);
  const lastInboxRefreshSequence = useRef(0);
  useEffect(() => {
    if (endedRunningTasks.sequence === lastInboxRefreshSequence.current) return;
    lastInboxRefreshSequence.current = endedRunningTasks.sequence;
    refreshInbox();
    refreshAgentSession();
  }, [endedRunningTasks.sequence, refreshInbox, refreshAgentSession]);
  const previousTurnStatus = useRef(effectiveStatus);
  useEffect(() => {
    const previous = previousTurnStatus.current;
    previousTurnStatus.current = effectiveStatus;
    if (previous === effectiveStatus) return;
    const startedOrEnded =
      isTurnInFlight(previous) !== isTurnInFlight(effectiveStatus);
    const submittedToStreaming =
      previous === "submitted" && effectiveStatus === "streaming";
    if (startedOrEnded || submittedToStreaming) refreshAgentList();
  }, [effectiveStatus, refreshAgentList]);
  const composerStatus = sandboxUploads.uploading
    ? "submitted"
    : effectiveStatus;

  const turn = useTurn({
    selection,
    search,
    runHeldElsewhere,
    agentSession: {
      sendMessage,
      regenerate,
      addToolApprovalResponse,
      stop,
      setMessages,
    },
    refreshAgentSession,
    backendUrl,
    scope,
    agentSessionId,
    onInboxReturned: handleInboxReturned,
  });

  const { show: showLongSessionNotice, markMessageSent } = useLongSessionNotice(
    {
      agentSessionId,
      agentSessionData,
      messages,
      isRunning: turnInFlight,
      isOwner: ownsWorkspace,
      agentAvailable: Boolean(agentId && selectedAgent),
      contextWindow,
      maxExtractedTextChars: resolvedModel?.maxExtractedTextChars,
    },
  );

  const { resendEdited } = turn;
  const resendEdit = useCallback(
    (truncateAt: number, message: PromptInputMessage) => {
      const started = resendEdited(
        truncateAt,
        message,
        parentOf.get(messages[truncateAt]?.id),
      );
      if (started) markMessageSent();
      return started;
    },
    [markMessageSent, parentOf, messages, resendEdited],
  );

  const {
    editing,
    handleMessageEditStart,
    handleMessageEditCancel,
    handleMessageEditSubmit,
  } = useMessageEditing(messages, resendEdit);

  const { cancel } = turn;
  const [replyStopped, setReplyStopped] = useState(false);
  const cancelTurn = useCallback(() => {
    setReplyStopped(true);
    cancel();
  }, [cancel]);
  useResetOnChange(turnInFlight, () => {
    if (turnInFlight) setReplyStopped(false);
  });
  const canEscapeCancel = turnInFlight && !editing;
  useEffect(() => {
    if (!canEscapeCancel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        (event.defaultPrevented && !isTooltipEscape(event)) ||
        event.isComposing ||
        event.repeat ||
        (event.target instanceof Element && event.target.closest(ESCAPE_OWNERS))
      ) {
        return;
      }
      if (a2aClientReadOnly || delegatedTaskReadOnly) {
        stopAgentSession();
        return;
      }
      cancelTurn();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    canEscapeCancel,
    cancelTurn,
    a2aClientReadOnly,
    delegatedTaskReadOnly,
    stopAgentSession,
  ]);

  const handleCopyMessage = useCallback(
    async (content: string, messageId: string) => {
      if (await copyWithToast(content)) {
        setCopiedMessageId(messageId);
        scheduleCopiedReset(() => setCopiedMessageId(null), 2000);
      }
    },
    [setCopiedMessageId, scheduleCopiedReset],
  );

  // why: a reported null is carried on purpose; it hides the meter until the next turn
  const contextOccupancy = messages
    .filter(
      (m) => m.role === "assistant" && "contextOccupancy" in (m.metadata ?? {}),
    )
    .at(-1)?.metadata?.contextOccupancy;

  const projectedOccupancy = nextTurnOccupancy(contextOccupancy);

  const appliedSummary = appliedTranscriptSummary(
    messages,
    agentSessionData?.summaries,
  );

  const occupancyAfterSummary = occupancyIsStaleAfterSummary(
    messages,
    agentSessionData?.summaries,
  );

  const summarisingStatus = summarisingStatusOf(messages, turnInFlight);

  const clearingReading = {
    occupancy: projectedOccupancy,
    contextWindow: resolvedModel?.contextWindow,
  };
  const resultClearedIds = clearedToolCallIds(messages, clearingReading);
  const inputClearedIds = clearedInputToolCallIds(messages, clearingReading);
  const staleToolCallIds = useStableSet(
    inputClearedIds.size === 0
      ? resultClearedIds
      : new Set([...resultClearedIds, ...inputClearedIds]),
  );

  const filesLoading =
    isLoading ||
    !providersData ||
    isAuthLoading ||
    isTranscriptPending ||
    !agentSessionArtifactsData;
  const sessionKey = `${orgId}/${workspaceId}/${agentSessionId}`;
  useEffect(() => {
    if (filesLoading) return;
    filesCountBySession.set(sessionKey, filesCount);
  }, [filesCount, filesLoading, sessionKey]);
  const shownFilesCount = filesLoading
    ? filesCountBySession.get(sessionKey)
    : filesCount;

  // why: an Artifact opened from the list replaces it, so the button reads off
  const filesListShown =
    filesPanelOpen && !artifactPanelOpen && !sessionsTrayOpen;
  const filesButton = (
    <Button
      variant="ghost"
      size="sm"
      className="size-7 p-0! aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:hover:bg-accent lg:w-auto lg:px-2.5!"
      aria-pressed={filesListShown}
      aria-label={
        shownFilesCount === undefined
          ? "Files in this session"
          : `Files in this session, ${shownFilesCount} items`
      }
      onClick={() => {
        if (filesListShown) {
          setFilesPanelOpen(false);
          closeArtifact();
          return;
        }
        closeArtifact();
        setFilesPanelOpen(true);
      }}
    >
      <PaperclipIcon />
      {shownFilesCount !== undefined && (
        <span className="hidden lg:inline">{shownFilesCount}</span>
      )}
    </Button>
  );

  const sessionsListShown = sessionsTrayOpen && !artifactPanelOpen;
  // why: `agentId` is empty, not missing, while a Session loads
  const trayAgentId =
    (agentSessionData?.agentId ?? agentId) || sessionsTrayParam || undefined;
  const sessionsButton = (
    <AgentSessionsButton
      scope={scope}
      agentId={trayAgentId}
      agentSessionId={agentSessionId}
      turnInFlight={turnInFlight}
      pressed={sessionsListShown}
      onClick={() => {
        closeArtifact();
        if (!sessionsListShown && trayAgentId)
          replaceSearchParam(SESSIONS_TRAY_PARAM, trayAgentId);
      }}
    />
  );
  const filesPanel = filesPanelOpen ? (
    <AgentSessionFilesPanel
      scope={scope}
      agentSessionId={agentSessionId}
      data={filesData}
      onOpenArtifact={openArtifactFromCard}
      onClose={() => setFilesPanelOpen(false)}
    />
  ) : null;
  const sessionsPanel =
    sessionsListShown && trayAgentId ? (
      <AgentSessionsPanel
        scope={scope}
        agentId={trayAgentId}
        agentSessionId={agentSessionId}
        isNewSession={agentSessionData === null}
        turnInFlight={turnInFlight}
        openSessionIsDelegated={delegatedTaskReadOnly || Boolean(delegatedBy)}
        onClose={closeArtifact}
      />
    ) : null;

  const startRecapBeforeLeaving = useCallback(() => {
    if (!workspace?.memoryExtractionProviderId) return;
    if (messages.length === 0) return;
    startSessionRecap(backendUrl, scope, agentSessionId);
  }, [
    backendUrl,
    scope,
    agentSessionId,
    workspace?.memoryExtractionProviderId,
    messages.length,
  ]);
  const newSessionLoading =
    isLoading ||
    !providersData ||
    isAuthLoading ||
    isTranscriptPending ||
    (agentSessionData === null && agentsLoading);
  const newSessionDisabled = (
    <Button
      size="sm"
      className="size-7 p-0! lg:w-auto lg:p-2.5!"
      disabled
      aria-label="New session"
    >
      <BotMessageSquare />
      <span className="hidden lg:inline">New session</span>
    </Button>
  );
  const newSessionButton =
    !canSendMessages ||
    a2aClientReadOnly ||
    triggerRunReadOnly ||
    delegatedTaskReadOnly ||
    agentIsArchived ||
    agentIsDetached ? null : newSessionLoading ? (
      newSessionDisabled
    ) : agentId && selectedAgent ? (
      messages.length === 0 ? (
        newSessionDisabled
      ) : (
        <Button asChild size="sm" className="size-7 p-0! lg:w-auto lg:p-2.5!">
          <SessionsTrayLink
            href={workspaceRoutes(orgId, workspaceId).sessions.forAgent(
              agentId,
            )}
            agentId={agentId}
            trayOpen={sessionsListShown}
            aria-label="New session"
            onClick={startRecapBeforeLeaving}
          >
            <BotMessageSquare />
            <span className="hidden lg:inline">New session</span>
          </SessionsTrayLink>
        </Button>
      )
    ) : null;
  // why: a hidden Agent's row sits in a collapsed section and an archived or detached one has none, so only the header names it
  const namedInSidebar =
    sidebarOpen &&
    !isMobile &&
    Boolean(selectedAgent) &&
    !selectedAgent?.isHidden &&
    !agentIsArchived &&
    !agentIsDetached;
  // why: the name fades in only as the sidebar hands it over, not on every Session opened with it collapsed
  const [wasNamedInSidebar, setWasNamedInSidebar] = useState(false);
  if (namedInSidebar && !wasNamedInSidebar) setWasNamedInSidebar(true);
  const agentHeader = headerAgent ? (
    // why: no width of its own on a phone, or a long name would wrap the bar onto a second line
    <div
      data-testid="header-agent"
      className={cn(
        "flex min-w-0 items-center gap-2 max-md:w-0 max-md:grow",
        // why: the sidebar's own slide timing; the discrete transition keeps the name on screen until its fade-out ends
        "transition-[opacity,display] transition-discrete duration-200 ease-linear motion-reduce:transition-none",
        namedInSidebar
          ? "hidden opacity-0"
          : wasNamedInSidebar && "starting:opacity-0",
      )}
    >
      <Separator orientation="vertical" className="hidden h-5! md:block" />
      <AgentAvatar agent={headerAgent} className="size-5 shrink-0" decorative />
      <span className="truncate text-sm font-medium">{headerAgent.name}</span>
      {openingAgent ? null : agentIsDetached ? (
        <ArchivedBadge label="Detached" />
      ) : (
        agentIsArchived && <ArchivedBadge />
      )}
    </div>
  ) : null;
  const headerActions = (
    <>
      <HeaderActionsPortal side="start">{agentHeader}</HeaderActionsPortal>
      <HeaderActionsPortal>
        <div className="flex min-w-0 items-center gap-0 sm:gap-0.5 xl:gap-1.5">
          {newSessionButton}
          {sessionsButton}
          {filesButton}
          <Separator
            orientation="vertical"
            className="mx-1 hidden h-5! sm:block"
          />
        </div>
      </HeaderActionsPortal>
    </>
  );

  // why: the same split as the loaded view, so an open tray stays put while a Session loads
  const sidePanelFor = (artifact: ReactNode | null, filesOpen: boolean) =>
    artifact ?? sessionsPanel ?? (filesOpen ? filesPanel : null);
  const loadingPanel = sidePanelFor(null, filesListShown);
  const loadingView = (transcript: boolean) => (
    <AgentSessionArtifactSplit
      panel={loadingPanel}
      fullScreen={false}
      onClose={closeArtifact}
    >
      {headerActions}
      <AgentSessionSkeleton
        transcript={transcript}
        readOnly={!isAuthLoading && !canSendMessages}
        panelOpen={loadingPanel !== null}
      />
    </AgentSessionArtifactSplit>
  );

  const showSessionNotFound =
    agentSessionData === null &&
    !isNewSessionRoute &&
    (hasSeenStoredAgentSession ||
      (initialAgentId
        ? agentsIfLoaded !== undefined &&
          !agentsIfLoaded.some((agent) => agent.id === initialAgentId)
        : true));
  if (showSessionNotFound) {
    return <SessionNotFound />;
  }

  if (providersError && !providersData) {
    return (
      <>
        {headerActions}
        <AgentSessionNotice>
          <ListError
            error={providersError}
            subject="providers"
            onRetry={() => void mutateProviders()}
          />
        </AgentSessionNotice>
      </>
    );
  }

  if (isLoading || !providersData || isAuthLoading) {
    return loadingView(isTranscriptPending || messages.length > 0);
  }

  if (providers.length === 0) {
    return (
      <AgentSessionNotice>
        <NoProvidersEmptyState orgId={orgId} workspaceId={workspaceId} />
      </AgentSessionNotice>
    );
  }

  if (isTranscriptPending) {
    return loadingView(true);
  }

  if (agentSessionData === null && agentsLoading) {
    return loadingView(false);
  }

  if (agentsError && !agentsData && !isResolved) {
    return (
      <>
        {headerActions}
        <AgentSessionNotice>
          <ListError
            error={agentsError}
            subject="agents"
            onRetry={() => void mutateAgents()}
          />
        </AgentSessionNotice>
      </>
    );
  }

  const offerFirstAgent =
    agentSessionData === null &&
    shouldOfferFirstAgent({
      canCreate: canCreateAgents,
      isLoading: agentsLoading,
      agentsData,
      agents,
      agentsError,
      providersData,
      providers,
    });

  if (offerFirstAgent) {
    return (
      <AgentSessionNotice>
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
          <FirstAgentForm
            orgId={orgId}
            workspaceId={workspaceId}
            providers={providers}
          />
        </div>
      </AgentSessionNotice>
    );
  }

  const isRecoveringRun = errorTreatment === "recovering";

  // why: a recap older than the last turn is out of date; the id check hides it until that turn's Session read lands
  const currentRecap =
    agentSessionData?.recap &&
    !turnInFlight &&
    messages.at(-1)?.id === agentSessionData.messages?.at(-1)?.id &&
    new Date(agentSessionData.recap.updatedAt) >=
      new Date(agentSessionData.lastActiveAt)
      ? agentSessionData.recap
      : null;

  const canUploadToSandbox = Boolean(
    sandbox?.transfer.upload &&
    (selectedAgent?.toolSetIds.includes(SANDBOX_TOOLSET_ID) ?? false),
  );

  const slashCommands: SlashCommand[] = [
    ...(messages.length > 0 ? BUILT_IN_AGENT_SESSION_COMMANDS : []),
    ...agentSkills.filter(
      (skill) => !isBuiltInAgentSessionCommandName(skill.name),
    ),
  ];

  const messageSandboxFiles = (message: PromptInputMessage) => ({
    files: message.files ?? [],
    sandboxFiles: message.sandboxFiles ?? [],
    existingUploads: message.sandboxUploads ?? [],
  });

  const sendableUploads = async (message: PromptInputMessage) => {
    const { sandboxFiles, existingUploads } = messageSandboxFiles(message);
    return [...existingUploads, ...(await sandboxUploads.upload(sandboxFiles))];
  };

  const handleSubmit = async (message: PromptInputMessage) => {
    if (compacting) {
      throw silentSubmitError();
    }
    if (turnInFlight) {
      throw new Error("A reply is still running");
    }
    const { files, sandboxFiles, existingUploads } =
      messageSandboxFiles(message);
    const builtIn = files.length ? null : builtInCommandOf(message.text);
    if (builtIn?.name === "compact") {
      await compactAgentSession(builtIn.argument);
      return;
    }
    if (
      !message.text &&
      !files.length &&
      !sandboxFiles.length &&
      !existingUploads.length
    ) {
      return;
    }
    const uploads = await sendableUploads(message);
    if (!turn.send({ ...message, sandboxUploads: uploads })) {
      if (runHeldElsewhere) {
        throw new Error("A reply is still running");
      }
      // why: useTurn already toasted its refusal (e.g. no Agent selected)
      throw silentSubmitError();
    }
    markMessageSent();
  };

  const handleSaveWaiting = async (
    message: PromptInputMessage,
    delivery: AgentSessionInboxDelivery,
  ) => {
    const { files, sandboxFiles, existingUploads } =
      messageSandboxFiles(message);
    const hasAttachments = Boolean(
      files.length || sandboxFiles.length || existingUploads.length,
    );
    if (!message.text && !hasAttachments) {
      return;
    }
    const refusal = inboxCommandRefusal({
      delivery,
      text: message.text,
      hasAttachments,
      skills: agentSkills,
    });
    if (refusal) {
      throw new Error(refusal);
    }
    const uploads = await sendableUploads(message);
    const outcome = await saveInboxEntry({
      id: nanoid(),
      parts: inboxPartsFromMessage(message, uploads),
      search,
      delivery,
    });
    if (outcome.outcome !== "success") {
      throw new Error(outcome.message);
    }
    markMessageSent();
  };

  const handleQueue = (message: PromptInputMessage) =>
    handleSaveWaiting(message, "queue");
  const handleSteer = (message: PromptInputMessage) =>
    handleSaveWaiting(message, "steer");

  const handleUpdateInboxEntry = async (
    entry: Parameters<typeof updateInboxEntry>[0],
    text: string,
  ) => {
    const refusal = inboxCommandRefusal({
      delivery: entry.delivery === "steer" ? "steer" : "queue",
      text,
      hasAttachments: inboxPartsHaveAttachments(
        partsForInboxEdit(entry.parts, text),
      ),
      skills: agentSkills,
    });
    if (refusal) {
      toast.error(refusal);
      return false;
    }
    return updateInboxEntry(entry, text);
  };

  const handleChangeInboxDelivery = async (
    entry: Parameters<typeof changeInboxDelivery>[0],
    delivery: AgentSessionInboxDelivery,
  ) => {
    if (delivery === "steer") {
      const refusal = inboxCommandRefusal({
        delivery,
        text: messageDisplayText(entry.parts),
        hasAttachments: inboxPartsHaveAttachments(entry.parts),
        skills: agentSkills,
      });
      if (refusal) {
        toast.error(refusal);
        return false;
      }
    }
    return changeInboxDelivery(entry, delivery);
  };

  return (
    <AgentSessionArtifactSplit
      panel={sidePanelFor(
        artifactPanelOpen ? (
          <ArtifactViewer
            key={openArtifactCount}
            orgId={orgId}
            workspaceId={workspaceId}
            artifactId={openStoredArtifact?.id}
            version={openStoredArtifact?.version}
            live={openLiveArtifact}
            onClose={closeArtifact}
            fullScreen={{
              active: artifactFullScreen,
              onToggle: () => setArtifactFullScreen(!artifactFullScreen),
            }}
            tab={artifactTab}
            onTabChange={setArtifactTab}
            onVersionChange={(version) => {
              if (!openStoredArtifact) return;
              setOpenArtifact({ id: openStoredArtifact.id, version });
            }}
            className="size-full"
          />
        ) : null,
        filesPanelOpen,
      )}
      fullScreen={artifactFullScreen}
      onClose={closeArtifact}
    >
      <div
        className={cn(
          "relative flex h-full min-w-0 flex-1 flex-col overflow-hidden",
          messages.length === 0 && "justify-center",
        )}
      >
        {headerActions}
        <h1 className="sr-only">
          {isHydrating
            ? "Session"
            : agentSessionData
              ? agentSessionLabel(agentSessionData)
              : "New session"}
        </h1>
        <Conversation
          className={cn(
            "overflow-y-hidden",
            messages.length === 0 && "flex-none",
          )}
          data-conversation
          // why: code blocks and images grow after first paint; only a streaming reply should animate the follow
          resize={turnInFlight ? "smooth" : "instant"}
          aria-busy={
            // why: a screen reader waits for the reply rather than reading every token
            turnInFlight
          }
        >
          <ConversationContent>
            <div className="flex justify-center">
              <div
                className={cn(
                  "flex flex-col gap-4",
                  agentSessionColumnClass(sidePanelOpen),
                )}
                data-testid="agent-session-column"
              >
                {agentSessionData?.a2aClientName && (
                  <p className="text-center text-xs text-muted-foreground">
                    Over A2A from {agentSessionData.a2aClientName}
                  </p>
                )}
                {delegatedBy && (
                  <p className="max-w-full break-words text-center text-xs text-muted-foreground">
                    <Link
                      href={
                        delegatedBy.triggerRunId
                          ? workspaceRoutes(
                              orgId,
                              workspaceId,
                            ).triggerRuns.detail(delegatedBy.triggerRunId)
                          : workspaceRoutes(orgId, workspaceId).sessions.detail(
                              delegatedBy.agentSessionId,
                            )
                      }
                      className="underline underline-offset-4 hover:text-foreground"
                    >
                      Delegated by {delegatedBy.agentName}
                    </Link>
                  </p>
                )}
                {messages.map((message, messageIndex) => (
                  // why: containment on the last message too, or its height is lost and scroll resets
                  <div
                    key={message.id}
                    className="-m-1 flex flex-col gap-4 p-1 [contain-intrinsic-size:auto_160px] [content-visibility:auto]"
                  >
                    {messageIndex < firstShownMessage ? (
                      // why: as tall as the wrapper's estimate, so nothing moves when the message fills in
                      <div className="h-40" />
                    ) : (
                      <StartWhenIdle>
                        <AgentSessionMessage
                          message={message}
                          isLastMessage={messageIndex === messages.length - 1}
                          status={effectiveStatus}
                          canSendMessages={canInteract}
                          editor={
                            canInteract && editing?.messageId === message.id ? (
                              // why: remounted per message, or the editor keeps the last one's text and files
                              <MessageEditor
                                key={editing.messageId}
                                initialText={editing.text}
                                initialAttachments={editing.attachments}
                                passthroughFileTypes={
                                  resolvedModel?.passthroughFileTypes ?? []
                                }
                                maxExtractedTextChars={
                                  resolvedModel?.maxExtractedTextChars
                                }
                                onSubmit={handleMessageEditSubmit}
                                onCancel={handleMessageEditCancel}
                              />
                            ) : undefined
                          }
                          agents={agents}
                          onEditStart={handleMessageEditStart}
                          onMessageDelete={deleteMessage}
                          onRegenerate={
                            canInteract && isRegenerable(messageIndex)
                              ? turn.regenerate
                              : undefined
                          }
                          alternatives={positions.get(message.id)}
                          onSwitchAlternative={switchAlternative}
                          onCopyMessage={handleCopyMessage}
                          copied={copiedMessageId === message.id}
                          staleToolCallIds={staleToolCallIds}
                          artifactScope={scope}
                          onOpenArtifact={openArtifactFromCard}
                          delegatedSessionIds={
                            messageIndex === messages.length - 1
                              ? lastMessageDelegatedSessionIds
                              : delegatedSessionIds
                          }
                          delegatedSessionStatuses={delegatedSessionStatuses}
                          waitingResultIds={waitingResultIds}
                          canUploadToSandbox={canInteract && canUploadToSandbox}
                          onApprovalResponse={
                            canInteract &&
                            !turnInFlight &&
                            messageIndex === messages.length - 1
                              ? turn.respond
                              : undefined
                          }
                        />
                        {appliedSummary?.anchorIndex === messageIndex && (
                          <TranscriptSummaryDivider
                            summary={appliedSummary.summary}
                          />
                        )}
                      </StartWhenIdle>
                    )}
                  </div>
                ))}
                {currentRecap && (
                  <SessionRecap key={agentSessionId} recap={currentRecap} />
                )}
              </div>
            </div>
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
        <TurnAnnouncer
          status={effectiveStatus}
          stopped={replyStopped || agentSessionData?.status === "cancelled"}
          awaitingApproval={awaitsToolApproval(messages)}
        />
        <SteeringMessageAnnouncer
          key={agentSessionId}
          entryIds={steeringEntryIds}
          waitingIds={inboxWaitingIds}
        />
        <div className="grid shrink-0 gap-4 p-4">
          <div className="flex justify-center min-w-0">
            <div
              className={cn(
                "relative min-w-0",
                agentSessionColumnClass(sidePanelOpen),
              )}
              data-testid="agent-session-column"
            >
              {isRecoveringRun && <AgentSessionReconnectingNotice />}
              {(summarisingStatus || compacting) && (
                // why: the live region here, because the transcript's copy sits inside the busy log
                <TurnStatus className="mb-2 sm:mb-1">
                  {summarisingStatus ?? COMPACTING_STATUS}
                </TurnStatus>
              )}
              <RunningTasks
                key={agentSessionId}
                tasks={runningTasks}
                scope={scope}
                canStop={ownsWorkspace}
                canStopAll={
                  ownsWorkspace &&
                  !triggerRunReadOnly &&
                  !a2aClientReadOnly &&
                  !delegatedTaskReadOnly
                }
                agentSessionId={agentSessionId}
                onStopped={refreshDelegatedTasks}
              />
              <AgentSessionInbox
                entries={waitingInboxEntries}
                canEdit={canInteract}
                onSave={handleUpdateInboxEntry}
                onChangeDelivery={handleChangeInboxDelivery}
                onRemove={removeInboxEntry}
              />
              {canInteract ? (
                <AgentSessionComposer
                  onSubmit={handleSubmit}
                  onQueue={agentSessionData ? handleQueue : undefined}
                  onSteer={agentSessionData ? handleSteer : undefined}
                  replyInFlight={turnInFlight}
                  restore={restoreDraft}
                  onRestoreApplied={handleRestoreApplied}
                  canUploadToSandbox={canUploadToSandbox}
                  commands={slashCommands}
                  slashEnabled={slashCommands.length > 0}
                  className={messages.length === 0 ? "min-h-24" : undefined}
                  placeholder={
                    runHeldElsewhere
                      ? "Run in progress..."
                      : selectedAgent?.inputPlaceholder ||
                        "What would you like to know?"
                  }
                  status={composerStatus}
                  disabled={compacting}
                  passthroughFileTypes={
                    resolvedModel?.passthroughFileTypes ?? []
                  }
                  maxExtractedTextChars={resolvedModel?.maxExtractedTextChars}
                  tools={
                    <>
                      {resolvedModel?.canSearch && (
                        <Tooltip delayDuration={1000}>
                          <TooltipTrigger asChild>
                            <PromptInputButton
                              aria-label="Search"
                              aria-pressed={search}
                              onClick={() => setSearch(!search)}
                              variant={search ? "default" : "ghost"}
                            >
                              <GlobeIcon size={16} />
                            </PromptInputButton>
                          </TooltipTrigger>
                          <TooltipContent>Search</TooltipContent>
                        </Tooltip>
                      )}
                      {agentId && selectedAgent && (
                        <Dialog
                          open={isAgentInfoDialogOpen}
                          onOpenChange={setIsAgentInfoDialogOpen}
                        >
                          <Tooltip delayDuration={1000}>
                            <DialogTrigger asChild>
                              <TooltipTrigger asChild>
                                <PromptInputButton aria-label="Agent info">
                                  <Info />
                                </PromptInputButton>
                              </TooltipTrigger>
                            </DialogTrigger>
                            <TooltipContent>Agent info</TooltipContent>
                          </Tooltip>
                          <AgentInfoDialog
                            agent={selectedAgent}
                            agents={agents}
                            toolSets={toolSets}
                            skills={skills}
                            providers={providers}
                            onClose={() => setIsAgentInfoDialogOpen(false)}
                          />
                        </Dialog>
                      )}
                    </>
                  }
                  notice={
                    <>
                      {agentSessionData?.automaticRepliesPaused && (
                        <ComposerNotice
                          tone="info"
                          className={COMPOSER_NOTICE_SLOT}
                        >
                          {agentSessionData.automaticRepliesPaused === "limit"
                            ? "Task results are waiting. This Agent has reached its limit for automatic replies and will read them with your next message."
                            : "Task results are waiting. The Agent will read them with your next message."}
                        </ComposerNotice>
                      )}
                      {messages.length === 0 && (
                        <MemoryOffNotice
                          orgId={orgId}
                          workspaceId={workspaceId}
                        />
                      )}
                      {showLongSessionNotice && agentId && (
                        <LongSessionNotice
                          href={workspaceRoutes(
                            orgId,
                            workspaceId,
                          ).sessions.forAgent(agentId)}
                          agentId={agentId}
                          trayOpen={sessionsListShown}
                          onNewSession={startRecapBeforeLeaving}
                        />
                      )}
                      {contextWindow == null && resolvedModel && (
                        <ContextWindowHint href={contextWindowHref} />
                      )}
                    </>
                  }
                  footerContent={
                    <ContextMeterEntrance className={CONTEXT_FOOTER_PLACEMENT}>
                      {contextWindow != null &&
                        (occupancyAfterSummary || projectedOccupancy != null) &&
                        (occupancyAfterSummary ? (
                          <span className="mt-1.5 inline-block text-xs text-muted-foreground tabular-nums sm:mt-0">
                            —
                          </span>
                        ) : (
                          <ContextMeter
                            className={cn(
                              CONTEXT_FOOTER_BAND,
                              "justify-center sm:justify-start",
                            )}
                            occupancy={projectedOccupancy}
                            contextWindow={contextWindow}
                          />
                        ))}
                    </ContextMeterEntrance>
                  }
                  submit={
                    // why: a tooltip closes on Escape and would swallow the press meant to stop
                    <PromptInputSubmit
                      status={composerStatus}
                      disabled={compacting}
                      {...(turnInFlight && {
                        type: "button",
                        onClick: (
                          event: ReactMouseEvent<HTMLButtonElement>,
                        ) => {
                          // why: the button turns into the submit button when the run ends, so cancel the click's default action
                          event.preventDefault();
                          cancelTurn();
                        },
                        "aria-label": "Stop (Esc)",
                      })}
                      className={
                        turnInFlight
                          ? "size-8 shrink-0 justify-center gap-1.5 p-0 md:w-auto md:px-2.5 md:has-[>svg]:px-2.5"
                          : undefined
                      }
                    >
                      {turnInFlight ? (
                        <>
                          <SquareIcon className="size-4" />
                          <span className="hidden md:inline">Stop</span>
                        </>
                      ) : undefined}
                    </PromptInputSubmit>
                  }
                />
              ) : (
                <div>
                  {messages.length === 0 && (
                    <MemoryOffNotice orgId={orgId} workspaceId={workspaceId} />
                  )}
                  <div className="flex min-w-0 items-center justify-center gap-3 py-4 px-6 border rounded-lg bg-muted/50">
                    <div className="min-w-0 break-words text-sm text-muted-foreground">
                      <p>
                        {agentSessionReadOnlyReason ??
                          "Read-only mode. Only the workspace owner can send messages."}
                      </p>
                      {delegatedTaskReadOnly &&
                        agentSessionData?.status === "failed" && (
                          <p>It did not finish.</p>
                        )}
                      {delegatedTaskReadOnly &&
                        agentSessionData?.status === "cancelled" && (
                          <p>It was stopped.</p>
                        )}
                    </div>
                    {(a2aClientReadOnly || delegatedTaskReadOnly) &&
                      canSendMessages &&
                      turnInFlight && (
                        <AgentSessionStopButton
                          disabled={agentSessionStopPending}
                          onClick={stopAgentSession}
                        />
                      )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <ConversationOpenAtEnd />

        {sandboxUploads.dialog}

        <AgentSessionErrorDialog
          isOpen={showErrorDialog}
          onOpenChange={setShowErrorDialog}
          error={error}
          canUploadToSandbox={canUploadToSandbox}
        />
      </div>
    </AgentSessionArtifactSplit>
  );
}
