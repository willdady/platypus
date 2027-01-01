import { Fragment, memo, type ReactNode } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import {
  Message,
  MessageContent,
  MessageResponse,
  MessageActions,
  MessageAction,
  MessageAttachments,
  MessageAttachment,
} from "./ai-elements/message";
import {
  Sources,
  SourcesContent,
  SourcesTrigger,
  Source,
} from "./ai-elements/sources";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "./ai-elements/reasoning";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
  humanizeToolType,
} from "./ai-elements/tool";
import type {
  DynamicToolUIPart,
  FileUIPart,
  ReasoningUIPart,
  SourceUrlUIPart,
  TextUIPart,
  ToolUIPart,
} from "ai";
import { isToolUIPart, type ChatStatus } from "ai";
import remarkBreaks from "remark-breaks";
import { defaultRemarkPlugins } from "streamdown";
import type { Agent } from "@platypus/schemas";
import {
  formatFileSize,
  isPresentableUrl,
  type CappedFilePart,
  type CustomUITools,
  type PlatypusUIMessage,
  type SandboxUpload,
} from "@platypus/schemas";
import {
  isAttachmentsOnlyMessage,
  isImageAttachment,
  messageAttachments,
  messageDisplayText,
  messageSandboxUploads,
  toolFailure,
  toolErrorText,
} from "@/lib/message-parts";
import {
  isSteeringMessagePart,
  steeringMessageText,
  steeringMessageUploads,
} from "@/lib/steering-messages";
import {
  FileIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PencilIcon,
  CopyIcon,
  TrashIcon,
  RefreshCwIcon,
} from "lucide-react";
import { toolCallDurationMs } from "@/lib/tool-duration";
import {
  delegatedRequestState,
  delegatedSessionIdFor,
  type DelegatedSessionState,
} from "@/lib/delegated-sessions";
import { delegatedCallKey } from "@/lib/delegated-tasks";
import type { AlternativePosition } from "@/lib/agent-session-alternatives";
import { isTurnInFlight as isInFlight } from "@/lib/turn-recovery";
import { ResponseMetricsPopover } from "./response-metrics-popover";
import { TurnNotice } from "./turn-notice";
import { TurnStatus } from "./turn-status";
import { MessagePartBoundary } from "./message-part-boundary";
import { LoadSkillTool, ReadSkillFileTool } from "./load-skill-tool";
import { SubAgentTool } from "./sub-agent-tool";
import { TaskResult } from "./task-result";
import {
  ArtifactToolCard,
  isArtifactToolPart,
  replyArtifacts,
  storedArtifactOf,
  type ArtifactOpenTarget,
} from "./artifact-tool-card";
import { ToolApprovalCard } from "./tool-approval-card";
import { OfferedFiles, offeredFiles } from "./offered-files";
import {
  WebToolCard,
  isNormalizedWebToolPart,
  normalizedWebTool,
  webSearchSources,
  webToolTitle,
} from "./web-search-tool";
import { ToolCallGroup, partitionParts } from "./tool-call-group";
import type { Serialized } from "@/lib/api-write";

export const CUT_SHORT_NOTICE =
  "Response cut short at the model's output limit.";

export const STEP_LIMIT_NOTICE =
  "Response cut short at the step limit. Raise Max steps to let it finish.";

// why: the model is never told search failed; this is the only sign
export const SEARCH_UNAVAILABLE_NOTICE =
  "Search was unavailable — this reply was written without it.";

export const CAPPED_FILE_SANDBOX_HINT =
  "Use Upload to Sandbox to let the Agent read it with code.";

// why: the model's own notice and the reply's must name the same label and counts
export function cappedFileNotice(
  { label, includedChars, totalChars }: CappedFilePart,
  canUploadToSandbox: boolean,
): string {
  return `The model was given the first ${includedChars.toLocaleString()} of ${totalChars.toLocaleString()} characters of "${label}".${
    canUploadToSandbox ? ` ${CAPPED_FILE_SANDBOX_HINT}` : ""
  }`;
}

type MessagePart = NonNullable<PlatypusUIMessage["parts"]>[number];

type MessageToolPart = ToolUIPart<CustomUITools>;

type PartOfType<T extends MessagePart["type"]> = Extract<
  MessagePart,
  { type: T }
>;

// why: remark-breaks needs Streamdown's defaults kept, since passing plugins replaces them
const userRemarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  remarkBreaks,
];

function isTextPart(part: MessagePart): part is TextUIPart {
  return part.type === "text";
}

function isReasoningPart(part: MessagePart): part is ReasoningUIPart {
  return part.type === "reasoning";
}

function isBlankReasoningPart(part: MessagePart): boolean {
  return isReasoningPart(part) && part.text.trim() === "";
}

function isSteeringPart(
  part: MessagePart,
): part is PartOfType<"steering-message"> {
  return isSteeringMessagePart(part);
}

function SandboxUploadRow({ upload }: { upload: SandboxUpload }) {
  return (
    <div
      className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      role="group"
      aria-label={`Sandbox upload ${upload.path}`}
    >
      <FileIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-mono font-medium">{upload.path}</span>
      <span className="text-muted-foreground text-xs">
        {formatFileSize(upload.size)}
      </span>
      <span className="rounded bg-muted px-1 text-muted-foreground text-xs">
        Sandbox
      </span>
    </div>
  );
}

function MessageImageContent({
  file,
  eager,
  fallbackAlt,
}: {
  file: FileUIPart;
  eager: boolean;
  fallbackAlt: string;
}) {
  return (
    <MessageContent className="max-w-full">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={file.url}
        alt={file.filename || fallbackAlt}
        className="max-w-full rounded-lg border"
        loading={eager ? "eager" : "lazy"}
        decoding="async"
      />
    </MessageContent>
  );
}

type RequestingAgent = {
  name: string;
  avatarUrl?: string;
  avatarColor?: number;
};

function RequestedBy({ agent }: { agent: RequestingAgent }) {
  return (
    <div className="flex items-center justify-end gap-1.5 text-muted-foreground text-xs">
      <AgentAvatar agent={agent} className="size-5" decorative />
      <p className="min-w-0 break-words">{agent.name}</p>
    </div>
  );
}

function SteeringMessageContent({
  part,
  eagerImages,
  requestedBy,
}: {
  part: PartOfType<"steering-message">;
  eagerImages: boolean;
  requestedBy?: RequestingAgent;
}) {
  const nested = part.parts as unknown as Parameters<
    typeof messageDisplayText
  >[0];
  const text = steeringMessageText(part.parts);
  const files = messageAttachments(nested);
  const uploads = steeringMessageUploads(part.parts);
  const imageFiles = files.filter(isImageAttachment);
  const attachmentFiles = files.filter((file) => !isImageAttachment(file));
  return (
    <div
      role="group"
      aria-label={
        requestedBy ? `Message from ${requestedBy.name}` : "Your message"
      }
      className="flex flex-col gap-2"
    >
      {requestedBy && <RequestedBy agent={requestedBy} />}
      {attachmentFiles.length > 0 && (
        <MessageAttachments>
          {attachmentFiles.map((file, index) => (
            <MessageAttachment key={`${part.id}-file-${index}`} data={file} />
          ))}
        </MessageAttachments>
      )}
      {uploads.length > 0 && (
        <MessageAttachments>
          {uploads.map((upload, index) => (
            <SandboxUploadRow
              key={`${part.id}-sandbox-${index}`}
              upload={upload}
            />
          ))}
        </MessageAttachments>
      )}
      {text && (
        <Message from="user">
          <MessageContent className="max-w-full">
            <MessageResponse remarkPlugins={userRemarkPlugins}>
              {text}
            </MessageResponse>
          </MessageContent>
        </Message>
      )}
      {imageFiles.map((file, index) => (
        <Message key={`${part.id}-image-${index}`} from="user">
          <MessageImageContent
            file={file}
            eager={eagerImages}
            fallbackAlt="Attached image"
          />
        </Message>
      ))}
    </div>
  );
}

function isTranscriptSummaryStatusPart(
  part: MessagePart,
): part is PartOfType<"data-transcript-summary-status"> {
  return part.type === "data-transcript-summary-status";
}

function isTaskResultPart(
  part: MessagePart,
): part is PartOfType<"data-task-result"> {
  return part.type === "data-task-result";
}

function isDynamicToolPart(part: MessagePart): part is DynamicToolUIPart {
  return part.type === "dynamic-tool";
}

function isLoadSkillPart(
  part: MessagePart,
): part is PartOfType<"tool-loadSkill"> {
  return part.type === "tool-loadSkill";
}

function isReadSkillFilePart(
  part: MessagePart,
): part is PartOfType<"tool-readSkillFile"> {
  return part.type === "tool-readSkillFile";
}

function isSubAgentToolPart(part: MessagePart): part is MessageToolPart {
  return (
    isToolUIPart(part) &&
    (part.type === "tool-delegate" || part.type.startsWith("tool-delegateTo"))
  );
}

// why: only a call that reached output has a file to offer; others fall through
const OFFER_STATES = new Set([
  "input-streaming",
  "input-available",
  "output-available",
]);
function isOfferedFilePart(
  part: MessagePart,
): part is PartOfType<"tool-fsDownload"> {
  return part.type === "tool-fsDownload" && OFFER_STATES.has(part.state);
}

function isWebToolPart(part: MessagePart): part is MessageToolPart {
  return isToolUIPart(part) && isNormalizedWebToolPart(part);
}

// why: a write that stored nothing stays in the body as a card
function isStoredArtifactPart(part: MessagePart): boolean {
  return isArtifactToolPart(part) && storedArtifactOf(part) !== undefined;
}

// why: one list, so isGenericToolPart excludes these without restating them
const specializedToolMatchers: Array<(part: MessagePart) => boolean> = [
  isLoadSkillPart,
  isReadSkillFilePart,
  isWebToolPart,
  isSubAgentToolPart,
  isArtifactToolPart,
  isOfferedFilePart,
];

export function isGenericToolPart(part: MessagePart): part is MessageToolPart {
  return (
    isToolUIPart(part) &&
    !specializedToolMatchers.some((matches) => matches(part))
  );
}

// why: sub-agent, artifact and approval cards stand alone; each ends the group
function isGroupableToolPart(
  part: MessagePart,
): part is MessageToolPart | DynamicToolUIPart {
  return (
    isToolUIPart(part) &&
    !isSubAgentToolPart(part) &&
    !isArtifactToolPart(part) &&
    part.state !== "approval-requested"
  );
}

function isGroupablePart(
  part: MessagePart,
): part is MessageToolPart | DynamicToolUIPart | ReasoningUIPart {
  return isGroupableToolPart(part) || isReasoningPart(part);
}

function toolCallName(part: MessageToolPart | DynamicToolUIPart): string {
  if (isDynamicToolPart(part)) return part.toolName;
  const web = normalizedWebTool(part);
  return web ? webToolTitle(web.kind) : humanizeToolType(part.type);
}

function toolCallErrored(part: MessagePart): boolean {
  if (!isToolUIPart(part)) return false;
  if (isWebToolPart(part) && normalizedWebTool(part)?.error) return true;
  // why: only these cards show an error found in the output; a generic row goes by state
  if (isWebToolPart(part) || isLoadSkillPart(part) || isReadSkillFilePart(part))
    return toolFailure(part) !== null;
  return part.state === "output-error" || part.state === "output-denied";
}

// why: a denial answered by a newer message keeps its answered state for good
function shownAsDenied(part: MessagePart): MessagePart {
  return isToolUIPart(part) &&
    part.state === "approval-responded" &&
    !part.approval.approved
    ? ({ ...part, state: "output-denied" } as MessagePart)
    : part;
}

function isImageFilePart(part: MessagePart): part is FileUIPart {
  return part.type === "file" && isImageAttachment(part);
}

type PartRenderContext = {
  reasoningOnly?: boolean;
  singleReasoning?: boolean;
};

type PartRenderer = {
  matches: (part: MessagePart) => boolean;
  render: (
    part: MessagePart,
    i: number,
    context: PartRenderContext,
  ) => ReactNode;
};

function partRenderer<P extends MessagePart>(
  matches: (part: MessagePart) => part is P,
  render: (part: P, i: number, context: PartRenderContext) => ReactNode,
): PartRenderer {
  return {
    matches,
    render: (part, i, context) =>
      matches(part) ? render(part, i, context) : null,
  };
}

type ToolPartCardProps = {
  part: MessageToolPart | DynamicToolUIPart;
  messageMetadata: PlatypusUIMessage["metadata"];
  // why: an MCP name is its identity; ToolHeader truncates a long one
  title?: string;
  label?: string;
  cleared?: boolean;
};

function ToolPartCard({
  part,
  messageMetadata,
  title,
  label,
  cleared,
}: ToolPartCardProps) {
  return (
    <Tool>
      <ToolHeader
        state={part.state}
        type={part.type}
        title={title}
        label={label}
        durationMs={toolCallDurationMs(
          part.toolMetadata,
          messageMetadata,
          part.toolCallId,
        )}
        cleared={cleared}
      />
      <ToolContent>
        <ToolInput input={part.input} />
        <ToolOutput output={part.output} errorText={toolErrorText(part)} />
      </ToolContent>
    </Tool>
  );
}

type AgentSessionMessageProps = {
  message: PlatypusUIMessage;
  isLastMessage: boolean;
  status: ChatStatus;
  // why: gates transcript writes; Copy and metrics are reads
  canSendMessages: boolean;
  // why: the editor replaces the message; it shows parts, attachments and actions itself
  editor?: ReactNode;
  agents: Serialized<Agent>[];
  sessionAgentId?: string;
  onEditStart: (messageId: string) => void;
  onMessageDelete: (messageId: string) => void;
  onRegenerate?: (messageId: string) => void;
  alternatives?: AlternativePosition;
  onSwitchAlternative: (fromId: string, toId: string) => void;
  onCopyMessage: (content: string, messageId: string) => void;
  // why: per message, so copying one leaves every other memo intact
  copied: boolean;
  // why: derived per render from occupancy, never persisted (ADR-0018)
  staleToolCallIds?: ReadonlySet<string>;
  // why: only the Active leaf with no turn running can resume the reply
  onApprovalResponse?: (approvalId: string, approved: boolean) => void;
  artifactScope?: { orgId: string; workspaceId: string };
  onOpenArtifact?: (target: ArtifactOpenTarget) => void;
  // why: absent until the parent Session's delegated Sessions have loaded in full
  delegatedSessionIds?: ReadonlySet<string>;
  delegatedSessions?: ReadonlyMap<string, DelegatedSessionState>;
  waitingResultIds?: ReadonlySet<string>;
  // why: in a delegated Session the requests are the parent Agent's, not the reader's
  requestedBy?: RequestingAgent;
  // why: the notice points at Upload to Sandbox only where the composer offers it
  canUploadToSandbox?: boolean;
};

export const AgentSessionMessage = memo(function AgentSessionMessage({
  message,
  isLastMessage,
  status,
  canSendMessages,
  editor,
  agents,
  sessionAgentId,
  onEditStart,
  onMessageDelete,
  onRegenerate,
  alternatives,
  onSwitchAlternative,
  onCopyMessage,
  copied,
  staleToolCallIds,
  onApprovalResponse,
  artifactScope,
  onOpenArtifact,
  delegatedSessionIds,
  delegatedSessions,
  waitingResultIds,
  requestedBy,
  canUploadToSandbox = false,
}: AgentSessionMessageProps) {
  // why: the editor shows them itself, so rendering them here duplicates them
  if (editor) {
    return (
      <div key={message.id} className="w-full">
        {editor}
      </div>
    );
  }

  // why: a Trigger run's reply is saved without its Agent
  const messageAgentId = message.metadata?.agentId ?? sessionAgentId;
  const messageAgent = messageAgentId
    ? agents.find((a) => a.id === messageAgentId)
    : undefined;
  // why: only the first part names the agent, or a screen reader repeats it per part
  const firstAvatarPart = message.parts?.findIndex(
    (part) => part.type === "text" || isImageFilePart(part),
  );
  const assistantAvatar = (partIndex: number) =>
    message.role === "assistant" &&
    (messageAgent ? (
      <AgentAvatar
        agent={messageAgent}
        className="size-6"
        alt={partIndex === firstAvatarPart ? messageAgent.name : ""}
      />
    ) : (
      <AgentAvatar agent={{ name: "" }} className="size-6" />
    ));
  const fileParts = message.parts?.filter(
    (part): part is FileUIPart =>
      part.type === "file" && !isImageFilePart(part),
  );
  // why: titled by the vendor, a javascript: or data: citation would look ordinary
  const sourceUrlParts = message.parts?.filter(
    (part): part is SourceUrlUIPart =>
      part.type === "source-url" && isPresentableUrl(part.url),
  );
  // why: backend search citations join the one Sources row (ADR-0014)
  const pluginSearchSources = webSearchSources(message.parts);
  // why: the vetted plugin pill wins; exact strings, so no URL normalising
  const pluginSearchUrls = new Set(pluginSearchSources.map((s) => s.url));
  const nativeSourceParts = sourceUrlParts?.filter(
    (part) => !pluginSearchUrls.has(part.url),
  );
  const sourceCount =
    (nativeSourceParts?.length ?? 0) + pluginSearchSources.length;

  const textContent = messageDisplayText(message.parts, message.role);
  const sandboxUploads = messageSandboxUploads(message.parts);

  // why: matches are mutually exclusive, so order doesn't matter
  const isTurnInFlight = isInFlight(status);
  const isAwaitedReply =
    message.role === "assistant" && isLastMessage && isTurnInFlight;

  const partRenderers: PartRenderer[] = [
    // why: only the in-flight turn shows it; the composer is the live region (ADR-0023)
    partRenderer(isTranscriptSummaryStatusPart, (statusPart, i) =>
      isAwaitedReply ? (
        <TurnStatus
          key={`${message.id}-${i}`}
          announce={false}
          className="pl-8"
        >
          {statusPart.data.text}
        </TurnStatus>
      ) : null,
    ),
    partRenderer(isTaskResultPart, (part, i) => (
      <TaskResult
        key={`${message.id}-${i}`}
        data={part.data}
        scope={artifactScope}
      />
    )),
    partRenderer(isSteeringPart, (steeringPart, i) => (
      <SteeringMessageContent
        key={`${message.id}-${i}`}
        part={steeringPart}
        eagerImages={isLastMessage}
        requestedBy={requestedBy}
      />
    )),
    partRenderer(isTextPart, (textPart, i) => (
      <Message
        key={`${message.id}-${i}`}
        from={message.role}
        avatar={assistantAvatar(i)}
      >
        <MessageContent className="max-w-full">
          <MessageResponse
            remarkPlugins={
              message.role === "user" ? userRemarkPlugins : undefined
            }
          >
            {textPart.text}
          </MessageResponse>
        </MessageContent>
      </Message>
    )),
    partRenderer(isReasoningPart, (reasoningPart, i, context) => {
      const reasoningOnly = context.reasoningOnly === true;
      const singleReasoning = context.singleReasoning === true;
      // why: ToolCallGroup already heads a lone thought, so an inner trigger duplicates it
      return (
        <Reasoning
          key={`${message.id}-${i}`}
          isStreaming={
            status === "streaming" &&
            i === (message.parts?.length ?? 0) - 1 &&
            isLastMessage
          }
          defaultOpen={reasoningOnly}
          autoClose={!reasoningOnly}
        >
          {!singleReasoning && <ReasoningTrigger />}
          <ReasoningContent
            data-testid="reasoning-content"
            className={singleReasoning ? "mt-0 pl-0" : undefined}
          >
            {reasoningPart.text}
          </ReasoningContent>
        </Reasoning>
      );
    }),
    partRenderer(isDynamicToolPart, (toolPart, i) => (
      <ToolPartCard
        key={`${message.id}-${i}`}
        part={toolPart}
        messageMetadata={message.metadata}
        title={toolPart.toolName}
        cleared={staleToolCallIds?.has(toolPart.toolCallId)}
      />
    )),
    partRenderer(isLoadSkillPart, (part, i) => (
      <LoadSkillTool
        key={`${message.id}-${i}`}
        toolPart={part}
        cleared={staleToolCallIds?.has(part.toolCallId)}
      />
    )),
    partRenderer(isReadSkillFilePart, (part, i) => (
      <ReadSkillFileTool
        key={`${message.id}-${i}`}
        toolPart={part}
        cleared={staleToolCallIds?.has(part.toolCallId)}
      />
    )),
    partRenderer(isWebToolPart, (part, i) => (
      <WebToolCard
        key={`${message.id}-${i}`}
        toolPart={part}
        messageMetadata={message.metadata}
        cleared={staleToolCallIds?.has(part.toolCallId)}
      />
    )),
    partRenderer(isArtifactToolPart, (part, i) => (
      <ArtifactToolCard
        key={`${message.id}-${i}`}
        toolPart={part}
        scope={artifactScope}
        onOpen={(target) => onOpenArtifact?.(target)}
      />
    )),
    partRenderer(isSubAgentToolPart, (part, i) => {
      const delegatedSessionId = delegatedSessionIdFor(
        message.metadata,
        part.toolCallId,
      );
      const request = delegatedRequestState(
        delegatedSessionId
          ? delegatedSessions?.get(delegatedSessionId)
          : undefined,
        part.toolCallId,
        part.output,
      );
      return (
        <SubAgentTool
          key={`${message.id}-${i}`}
          toolPart={part}
          messageMetadata={message.metadata}
          cleared={staleToolCallIds?.has(part.toolCallId)}
          scope={artifactScope}
          delegatedSessionIds={delegatedSessionIds}
          requestStatus={request.status}
          requestJoined={request.joined}
          waitingResult={[
            request.turnId,
            delegatedSessionId,
            delegatedSessionId &&
              delegatedCallKey(delegatedSessionId, part.toolCallId),
          ].some((id) => id !== undefined && waitingResultIds?.has(id))}
          isAwaitedReply={isAwaitedReply}
        />
      );
    }),
    partRenderer(isGenericToolPart, (toolPart, i) => {
      const toolInput = toolPart.input as Record<string, unknown> | undefined;
      const toolLabel = (toolInput?.label ?? toolInput?.name) as
        string | undefined;
      return (
        <ToolPartCard
          key={`${message.id}-${i}`}
          part={toolPart}
          messageMetadata={message.metadata}
          label={toolLabel}
          cleared={staleToolCallIds?.has(toolPart.toolCallId)}
        />
      );
    }),
    // why: a backend or data: URL can't go through the Next image optimizer
    partRenderer(isImageFilePart, (filePart, i) => (
      <Message
        key={`${message.id}-${i}`}
        from={message.role}
        avatar={assistantAvatar(i)}
      >
        <MessageImageContent
          file={filePart}
          eager={isLastMessage}
          fallbackAlt={
            message.role === "user" ? "Attached image" : "Generated image"
          }
        />
      </Message>
    )),
  ];

  // why: a held call has nothing to show until it runs, whatever the tool
  const renderApproval = (part: MessagePart) => {
    if (!isToolUIPart(part) || part.state !== "approval-requested") return null;
    const approvalId = part.approval.id;
    return (
      <ToolApprovalCard
        name={toolCallName(part)}
        type={part.type}
        input={part.input}
        reason={part.approval.requestReason}
        onRespond={
          onApprovalResponse &&
          ((approved) => onApprovalResponse(approvalId, approved))
        }
      />
    );
  };

  const renderPart = (
    part: MessagePart,
    i: number,
    context: PartRenderContext = {},
  ) => {
    const approval = renderApproval(part);
    const renderer = partRenderers.find((r) => r.matches(part));
    const render = approval
      ? () => approval
      : renderer && (() => renderer.render(part, i, context));
    return render ? (
      <MessagePartBoundary
        key={`${message.id}-${i}`}
        resetKey={part}
        render={render}
      />
    ) : null;
  };
  // why: an artifact moves to the tray only once the reply is finished
  const attachmentsOnly = isAttachmentsOnlyMessage(message.parts, message.role);
  const hiddenFromBody = (part: MessagePart) =>
    isOfferedFilePart(part) ||
    (!isAwaitedReply && isStoredArtifactPart(part)) ||
    isBlankReasoningPart(part) ||
    (attachmentsOnly && part.type === "text");
  const segments = partitionParts(
    (message.parts ?? []).map(shownAsDenied),
    isGroupablePart,
    hiddenFromBody,
  );
  const files = offeredFiles(message.parts ?? []);
  const artifacts = replyArtifacts(message.parts ?? []);
  // why: named for what it sits under, never version or branch (ADR-0026)
  const alternativeNoun = message.role === "user" ? "Message" : "Response";
  const alternativeLabel =
    alternatives &&
    `${alternativeNoun} ${alternatives.index + 1} of ${alternatives.count}`;

  return (
    <Fragment key={message.id}>
      {message.role === "assistant" && message.metadata?.automatic && (
        <p
          className="pl-8 text-muted-foreground text-xs"
          data-testid="automatic-reply-notice"
        >
          Started automatically by a finished task.
        </p>
      )}
      {message.role === "user" && requestedBy && (
        <RequestedBy agent={requestedBy} />
      )}
      {fileParts && fileParts.length > 0 && (
        <MessageAttachments key={`${message.id}-attachments`}>
          {fileParts.map((part, i) => (
            <MessageAttachment key={`${message.id}-${i}`} data={part} />
          ))}
        </MessageAttachments>
      )}
      {sandboxUploads.length > 0 && (
        // why: a link would serve the path's current bytes, not the upload (ADR-0028)
        <MessageAttachments key={`${message.id}-sandbox-uploads`}>
          {sandboxUploads.map((upload, i) => (
            <SandboxUploadRow
              key={`${message.id}-sandbox-${i}`}
              upload={upload}
            />
          ))}
        </MessageAttachments>
      )}
      {message.role === "assistant" && sourceCount > 0 && (
        <Sources className="pl-8" data-testid="sources">
          <SourcesTrigger count={sourceCount} />
          {nativeSourceParts?.map((part, i) => (
            <SourcesContent key={`${message.id}-${i}`}>
              <Source href={part.url} title={part.title || part.url} />
            </SourcesContent>
          ))}
          {pluginSearchSources.map((source) => (
            <SourcesContent key={`${message.id}-search-${source.url}`}>
              <Source href={source.url} title={source.title} />
            </SourcesContent>
          ))}
        </Sources>
      )}
      {segments.map((segment, segmentIndex) => {
        if (segment.kind === "part")
          return renderPart(segment.part, segment.index);
        const entries = segment.entries;
        const toolParts = entries
          .map(({ part }) => part)
          .filter(isGroupableToolPart);
        const reasoningOnly = toolParts.length === 0;
        const singleReasoning = reasoningOnly && entries.length === 1;
        return (
          <ToolCallGroup
            key={`${message.id}-${entries[0].index}`}
            names={toolParts.map(toolCallName)}
            errored={toolParts.some(toolCallErrored)}
            active={isAwaitedReply && segmentIndex === segments.length - 1}
          >
            {entries.map(({ part, index }) =>
              renderPart(part, index, { reasoningOnly, singleReasoning }),
            )}
          </ToolCallGroup>
        );
      })}
      {message.role === "assistant" && (
        <>
          {message.metadata?.cappedFileParts?.map((file, i, files) => (
            <TurnNotice key={`${message.id}-capped-${i}`} className="pl-8">
              {cappedFileNotice(
                file,
                canUploadToSandbox && i === files.length - 1,
              )}
            </TurnNotice>
          ))}
          {message.metadata?.searchUnavailable && (
            <TurnNotice className="pl-8">
              {SEARCH_UNAVAILABLE_NOTICE}
            </TurnNotice>
          )}
          {message.metadata?.truncatedByTokenLimit && (
            <TurnNotice className="pl-8">{CUT_SHORT_NOTICE}</TurnNotice>
          )}
          {message.metadata?.stoppedAtStepLimit && (
            <TurnNotice className="pl-8">{STEP_LIMIT_NOTICE}</TurnNotice>
          )}
        </>
      )}
      {!isAwaitedReply && (files.length > 0 || artifacts.length > 0) && (
        <OfferedFiles
          files={files}
          artifacts={artifacts}
          scope={artifactScope}
          onOpen={onOpenArtifact}
        />
      )}
      {!isAwaitedReply && (
        <MessageActions
          className={message.role === "user" ? "justify-end" : "pl-8"}
        >
          {canSendMessages && alternatives && (
            <div
              role="group"
              aria-label={alternativeLabel}
              className="flex items-center"
            >
              <MessageAction
                className="text-muted-foreground"
                disabled={isTurnInFlight || !alternatives.previousId}
                onClick={() =>
                  onSwitchAlternative(message.id, alternatives.previousId!)
                }
                variant="ghost"
                size="icon"
                label={`Previous ${alternativeNoun.toLowerCase()}`}
              >
                <ChevronLeftIcon className="size-4" />
              </MessageAction>
              <span className="cursor-default text-xs tabular-nums text-muted-foreground">
                {alternatives.index + 1}/{alternatives.count}
              </span>
              <MessageAction
                className="text-muted-foreground"
                disabled={isTurnInFlight || !alternatives.nextId}
                onClick={() =>
                  onSwitchAlternative(message.id, alternatives.nextId!)
                }
                variant="ghost"
                size="icon"
                label={`Next ${alternativeNoun.toLowerCase()}`}
              >
                <ChevronRightIcon className="size-4" />
              </MessageAction>
            </div>
          )}
          {message.role === "assistant" && (
            // why: not beside Delete, so a frequent control doesn't invite mis-clicks
            <ResponseMetricsPopover metadata={message.metadata} />
          )}
          {canSendMessages && message.role === "user" && (
            <MessageAction
              className="text-muted-foreground"
              onClick={() => onEditStart(message.id)}
              variant="ghost"
              size="icon"
              label="Edit"
            >
              <PencilIcon className="size-4" />
            </MessageAction>
          )}
          <MessageAction
            className="text-muted-foreground"
            onClick={() => onCopyMessage(textContent, message.id)}
            variant={copied ? "secondary" : "ghost"}
            size="icon"
            label="Copy"
          >
            <CopyIcon className="size-4" />
          </MessageAction>
          {canSendMessages && (
            <MessageAction
              className="text-muted-foreground"
              onClick={() => onMessageDelete(message.id)}
              variant="ghost"
              size="icon"
              label="Delete"
            >
              <TrashIcon className="size-4" />
            </MessageAction>
          )}
          {canSendMessages && message.role === "assistant" && onRegenerate && (
            <MessageAction
              className="text-muted-foreground"
              // why: a second turn can't start while one runs, and would cut this reply off
              disabled={isTurnInFlight}
              onClick={() => onRegenerate(message.id)}
              variant="ghost"
              size="icon"
              label="Regenerate"
            >
              <RefreshCwIcon className="size-4" />
            </MessageAction>
          )}
        </MessageActions>
      )}
    </Fragment>
  );
});
