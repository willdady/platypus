import { describe, it, expect, beforeEach, vi } from "vitest";
import { memo, useEffect } from "react";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type ChatStatus,
  type FileUIPart,
} from "ai";
import type {
  PlatypusUIMessage,
  RunEvent,
  TriggerRunDetail,
} from "@platypus/schemas";
import type { DelegatedSessionState } from "@/lib/delegated-sessions";
import { alternativesRow, reportPdf } from "@/test/agent-session-test-fixtures";
import { triggerRunDetail } from "@/test/trigger-run-fixtures";
import {
  navigationMock,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
} from "@/test/test-utils";
import type { AlternativePosition } from "@/lib/agent-session-alternatives";
import type { ArtifactOpenTarget } from "./artifact-tool-card";
import { isSilentSubmitError } from "@/lib/silent-submit-error";
import { formatDate } from "@/lib/format-date";
import { layOutRow, stubWideViewport } from "@/test/panel-split-harness";

// why: the transcript here is a stand-in with no scroll container
vi.mock("use-stick-to-bottom", () => ({
  useStickToBottomContext: () => ({ stopScroll: () => {} }),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  ...navigationMock,
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));

type SwrCall = {
  key: string;
  fetcher: unknown;
  config: Record<string, unknown> | undefined;
};

type TurnOptions = { body: unknown };

function turnOptions(body: unknown): TurnOptions {
  return { body };
}

function sentBody(init: RequestInit | undefined): Record<string, unknown> {
  if (!init || typeof init.body !== "string") {
    throw new Error("The request carried no JSON body");
  }
  const parsed: unknown = JSON.parse(init.body);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The request body was not an object");
  }
  return parsed as Record<string, unknown>;
}

const { harness } = vi.hoisted(() => ({
  harness: {
    swrCalls: [] as SwrCall[],
    data: new Map<string, unknown>(),
    responses: new Map<string, unknown>(),
    auth: { user: { id: "u1" }, ownsWorkspace: true, isAuthLoading: false },
    turn: {
      status: "ready",
      error: undefined as Error | undefined,
      messages: [] as PlatypusUIMessage[],
    },
    setMessages:
      vi.fn<
        (
          update:
            | PlatypusUIMessage[]
            | ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]),
        ) => void
      >(),
    sendMessage: vi.fn<(message: unknown, options: TurnOptions) => void>(),
    regenerate:
      vi.fn<(options: TurnOptions & { messageId?: string }) => void>(),
    addToolApprovalResponse:
      vi.fn<
        (options: {
          id: string;
          approved: boolean;
          options: TurnOptions;
        }) => void
      >(),
    stop: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    toastInfo: vi.fn(),
    sandboxFiles: [] as File[],
    sandboxUploads: [] as { path: string; size: number }[],
    files: [] as FileUIPart[],
    textareaDisabled: false,
    attachmentCount: 0,
    queueCurrent: null as null | (() => void),
    steerCurrent: null as null | (() => void),
    incomingRestore: null as null | {
      id: number;
      text: string;
      files: FileUIPart[];
      sandboxUploads: { path: string; size: number }[];
    },
    incomingRestoreCurrent: null as null | {
      id: number;
      text: string;
      files: FileUIPart[];
      sandboxUploads: { path: string; size: number }[];
    },
    currentText: "",
    agentSessionMutate: vi.fn(),
    inboxMutate: vi.fn(),
    delegatedSessionsMutate: vi.fn(),
    agentsMutate: vi.fn(),
    cacheMutate: vi.fn(),
    agentSessionOptions: undefined as
      | undefined
      | {
          transport: DefaultChatTransport<PlatypusUIMessage>;
          experimental_throttle?: number;
          sendAutomaticallyWhen?: unknown;
        },
  },
}));

const agentSessionMessageRendered = vi.hoisted(() =>
  vi.fn<(messageId: string) => void>(),
);
function rendersOf(messageId: string) {
  return agentSessionMessageRendered.mock.calls.filter(
    ([id]) => id === messageId,
  ).length;
}

let lastAgentSessionMessageProps: null | {
  status: string;
  canSendMessages: boolean;
  onMessageDelete: (messageId: string) => void;
  onRegenerate?: (messageId: string) => void;
  onSwitchAlternative: (fromId: string, toId: string) => void;
  staleToolCallIds?: ReadonlySet<string>;
  onApprovalResponse?: (approvalId: string, approved: boolean) => void;
  delegatedSessionIds?: ReadonlySet<string>;
  delegatedSessions?: ReadonlyMap<string, DelegatedSessionState>;
  waitingResultIds?: ReadonlySet<string>;
  sessionAgentId?: string;
} = null;
function recordAgentSessionMessageProps(
  props: NonNullable<typeof lastAgentSessionMessageProps>,
) {
  lastAgentSessionMessageProps = props;
}

vi.mock("swr", () => ({
  __esModule: true,
  default: (
    key: string | null,
    fetcher: unknown,
    config: Record<string, unknown> | undefined,
  ) => {
    if (!key) return { data: undefined, isLoading: false, mutate: vi.fn() };
    harness.swrCalls.push({ key, fetcher, config });
    let response = harness.responses.get(key);
    if (!response) {
      const match = [...harness.data.entries()].find(([suffix]) =>
        key.endsWith(suffix),
      );
      let data = match ? match[1] : undefined;
      if (!match && key.endsWith("/agents")) {
        data = {
          results: [
            {
              id: "a1",
              name: "Agent",
              providerId: "p1",
              modelId: "m1",
              toolSetIds: [],
              skillIds: [],
              subAgentIds: [],
            },
          ],
        };
      }
      if (
        match &&
        data &&
        typeof data === "object" &&
        key.includes("/sessions/") &&
        !key.endsWith("/inbox") &&
        !("agentId" in data)
      ) {
        data = { ...(data as Record<string, unknown>), agentId: "a1" };
      }
      response = {
        data,
        isLoading: false,
        mutate: key.endsWith("/inbox")
          ? harness.inboxMutate
          : key.includes("/sessions/")
            ? harness.agentSessionMutate
            : key.includes("parentAgentSessionId")
              ? harness.delegatedSessionsMutate
              : key.endsWith("/agents")
                ? harness.agentsMutate
                : vi.fn(),
      };
      harness.responses.set(key, response);
    }
    return response;
  },
  useSWRConfig: () => ({ mutate: harness.cacheMutate }),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: (options: typeof harness.agentSessionOptions) => {
    harness.agentSessionOptions = options;
    return useChatState();
  },
}));

function useChatState() {
  return {
    messages: harness.turn.messages,
    setMessages: harness.setMessages,
    sendMessage: harness.sendMessage,
    status: harness.turn.status,
    error: harness.turn.error,
    regenerate: harness.regenerate,
    addToolApprovalResponse: harness.addToolApprovalResponse,
    stop: harness.stop,
  };
}

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => harness.auth,
}));
vi.mock("sonner", () => ({
  toast: {
    error: harness.toastError,
    success: harness.toastSuccess,
    info: harness.toastInfo,
  },
}));
vi.mock("@/lib/clipboard", () => ({ copyWithToast: async () => true }));

vi.mock("@/components/ai-elements/conversation", () => ({
  Conversation: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ConversationContent: ({ children }: { children?: React.ReactNode }) => (
    <div data-conversation>{children}</div>
  ),
  ConversationScrollButton: () => null,
}));

vi.mock("@/components/ai-elements/prompt-input", () => ({
  PromptInput: ({
    children,
    onSubmit,
    onQueue,
    onSteer,
    incomingRestore,
    onAttachmentsChange,
  }: {
    children?: React.ReactNode;
    onSubmit: (message: {
      text: string;
      files: FileUIPart[];
      sandboxFiles: File[];
      sandboxUploads?: { path: string; size: number }[];
    }) => Promise<void> | void;
    onQueue?: (message: {
      text: string;
      files: FileUIPart[];
      sandboxFiles: File[];
      sandboxUploads?: { path: string; size: number }[];
    }) => Promise<void> | void;
    onSteer?: (message: {
      text: string;
      files: FileUIPart[];
      sandboxFiles: File[];
      sandboxUploads?: { path: string; size: number }[];
    }) => Promise<void> | void;
    incomingRestore?: {
      id: number;
      text: string;
      files: FileUIPart[];
      sandboxUploads: { path: string; size: number }[];
    } | null;
    onAttachmentsChange?: (count: number) => void;
  }) => {
    if (incomingRestore) harness.incomingRestore = incomingRestore;
    harness.incomingRestoreCurrent = incomingRestore ?? null;
    useEffect(() => {
      onAttachmentsChange?.(harness.attachmentCount);
    }, [onAttachmentsChange]);
    const callSave = (
      save:
        | ((message: {
            text: string;
            files: FileUIPart[];
            sandboxFiles: File[];
            sandboxUploads?: { path: string; size: number }[];
          }) => Promise<void> | void)
        | undefined,
      fallback: string,
    ) => {
      if (!save) return;
      const text = harness.currentText || "Hello";
      void Promise.resolve(
        save({
          text,
          files: [],
          sandboxFiles: harness.sandboxFiles,
          ...(harness.sandboxUploads.length > 0
            ? { sandboxUploads: harness.sandboxUploads }
            : {}),
        }),
      ).catch((error: unknown) => {
        harness.toastError(
          error instanceof Error && error.message ? error.message : fallback,
        );
      });
    };
    harness.queueCurrent = () =>
      callSave(onQueue, "Your message couldn't be queued. Try again.");
    harness.steerCurrent = () =>
      callSave(onSteer, "Your message couldn't be sent. Try again.");
    return (
      <form
        data-testid="prompt-form"
        onSubmit={(event) => {
          event.preventDefault();
          void Promise.resolve(
            onSubmit({
              text: harness.textareaDisabled
                ? ""
                : harness.currentText || "Hello",
              files: harness.files,
              sandboxFiles: harness.sandboxFiles,
            }),
          ).catch((error: unknown) => {
            if (isSilentSubmitError(error)) return;
            harness.toastError(
              error instanceof Error && error.message
                ? error.message
                : "Your message couldn't be sent. Try again.",
            );
          });
        }}
      >
        {children}
      </form>
    );
  },
  PromptInputBody: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PromptInputFooter: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PromptInputTools: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PromptInputAttachments: () => null,
  PromptInputAttachment: () => null,
  PromptInputActionMenu: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PromptInputActionMenuTrigger: () => null,
  PromptInputActionMenuContent: ({
    children,
  }: {
    children?: React.ReactNode;
  }) => <div>{children}</div>,
  PromptInputActionAddAttachments: () => null,
  PromptInputActionAddSandboxUploads: () => <div>Upload to Sandbox</div>,
  usePromptInputAttachments: () => ({
    files: [],
    sandboxFiles: [],
    chips: [],
    remove: vi.fn(),
    queue: () => harness.queueCurrent?.(),
    steer: () => harness.steerCurrent?.(),
  }),
  PromptInputButton: ({
    children,
    variant,
    ...props
  }: React.ComponentProps<"button"> & { variant?: string }) => (
    <button type="button" data-variant={variant} {...props}>
      {children}
    </button>
  ),
  PromptInputSpeechButton: () => null,
  PromptInputTextarea: ({
    placeholder,
    disabled,
    status,
    value,
    onChange,
  }: {
    placeholder?: string;
    disabled?: boolean;
    status?: string;
    value?: string;
    onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
  }) => {
    harness.currentText = value ?? "";
    harness.textareaDisabled = !!disabled;
    return (
      <textarea
        placeholder={placeholder}
        disabled={disabled}
        data-status={status}
        value={value}
        onChange={onChange}
      />
    );
  },
  PromptInputSubmit: ({
    status,
    ...props
  }: React.ComponentProps<"button"> & { status?: string }) => (
    <button
      type="submit"
      data-testid="submit"
      data-status={status}
      {...props}
    />
  ),
}));

vi.mock("./agent-session-message", () => ({
  AgentSessionMessage: memo(function AgentSessionMessageStub({
    message,
    status,
    canSendMessages = true,
    editor,
    onEditStart,
    onMessageDelete,
    onRegenerate,
    alternatives,
    onSwitchAlternative,
    onCopyMessage,
    staleToolCallIds,
    onApprovalResponse,
    onOpenArtifact,
    delegatedSessionIds,
    delegatedSessions,
    waitingResultIds,
    sessionAgentId,
  }: {
    message: PlatypusUIMessage;
    status: string;
    canSendMessages?: boolean;
    editor?: React.ReactNode;
    onEditStart: (messageId: string) => void;
    onMessageDelete: (messageId: string) => void;
    onRegenerate?: (messageId: string) => void;
    alternatives?: AlternativePosition;
    onSwitchAlternative: (fromId: string, toId: string) => void;
    onCopyMessage: (content: string, messageId: string) => void;
    staleToolCallIds?: ReadonlySet<string>;
    onApprovalResponse?: (approvalId: string, approved: boolean) => void;
    onOpenArtifact?: (target: ArtifactOpenTarget) => void;
    delegatedSessionIds?: ReadonlySet<string>;
    delegatedSessions?: ReadonlyMap<string, DelegatedSessionState>;
    waitingResultIds?: ReadonlySet<string>;
    sessionAgentId?: string;
  }) {
    agentSessionMessageRendered(message.id);
    recordAgentSessionMessageProps({
      status,
      canSendMessages,
      onMessageDelete,
      onRegenerate,
      onSwitchAlternative,
      staleToolCallIds,
      onApprovalResponse,
      delegatedSessionIds,
      delegatedSessions,
      waitingResultIds,
      sessionAgentId,
    });
    return (
      <div>
        {editor ?? (
          <>
            {canSendMessages && (
              <button type="button" onClick={() => onEditStart(message.id)}>
                Edit {message.id}
              </button>
            )}
            {canSendMessages && (
              <button type="button" onClick={() => onMessageDelete(message.id)}>
                Delete {message.id}
              </button>
            )}
            <button
              type="button"
              onClick={() => onCopyMessage(`text of ${message.id}`, message.id)}
            >
              Copy {message.id}
            </button>
            {canSendMessages && onRegenerate && (
              <button type="button" onClick={() => onRegenerate(message.id)}>
                Regenerate {message.id}
              </button>
            )}
            {canSendMessages && onApprovalResponse && (
              <button
                type="button"
                onClick={() => onApprovalResponse("ap1", true)}
              >
                Approve {message.id}
              </button>
            )}
            {onOpenArtifact && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onOpenArtifact({ id: "artifact-1", version: 1 })
                  }
                >
                  Open artifact {message.id}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenArtifact({ toolCallId: STREAMING_TOOL_CALL_ID })
                  }
                >
                  Open streaming artifact {message.id}
                </button>
              </>
            )}
            {canSendMessages && alternatives && (
              <span>
                {message.id} {alternatives.index + 1}/{alternatives.count}
              </span>
            )}
            {canSendMessages && alternatives?.previousId && (
              <button
                type="button"
                onClick={() =>
                  onSwitchAlternative(message.id, alternatives.previousId!)
                }
              >
                Previous {message.id}
              </button>
            )}
            {canSendMessages && alternatives?.nextId && (
              <button
                type="button"
                onClick={() =>
                  onSwitchAlternative(message.id, alternatives.nextId!)
                }
              >
                Next {message.id}
              </button>
            )}
          </>
        )}
      </div>
    );
  }),
}));

vi.mock("./message-editor", () => ({
  MessageEditor: ({
    initialText,
    initialAttachments,
    onSubmit,
  }: {
    initialText: string;
    initialAttachments: FileUIPart[];
    onSubmit: (message: { text: string; files: FileUIPart[] }) => void;
  }) => (
    <div data-testid="editor" data-text={initialText}>
      {initialAttachments.map((file) => (
        <span key={file.url}>{file.filename}</span>
      ))}
      <button
        type="button"
        onClick={() =>
          onSubmit({
            text: `${initialText} (edited)`,
            files: initialAttachments,
          })
        }
      >
        Save
      </button>
    </div>
  ),
}));
vi.mock("./artifact-viewer", () => ({
  ArtifactViewer: ({
    artifactId,
    version,
    tab,
    onTabChange,
    onVersionChange,
    live,
    onClose,
    fullScreen,
  }: {
    artifactId?: string;
    version?: number;
    tab?: string;
    onTabChange?: (tab: string) => void;
    onVersionChange?: (version: number) => void;
    live?: { status: string; content: string };
    onClose?: () => void;
    fullScreen?: { active: boolean; onToggle: () => void };
  }) => (
    <div>
      Artifact panel {artifactId ?? "streaming"} v{version}
      <span>Tab {tab ?? "none"}</span>
      <button type="button" onClick={() => onTabChange?.("code")}>
        Switch to code
      </button>
      <button type="button" onClick={() => onVersionChange?.(2)}>
        Pick version 2
      </button>
      {live && (
        <div>
          Live {live.status} {live.content}
        </div>
      )}
      {fullScreen && (
        <button type="button" onClick={fullScreen.onToggle}>
          {fullScreen.active ? "Exit full screen" : "View full screen"}
        </button>
      )}
      {onClose && (
        <button type="button" onClick={onClose}>
          Close artifact panel
        </button>
      )}
    </div>
  ),
}));

vi.mock("./context-meter", async (importOriginal) => {
  const contextMeter = await importOriginal<typeof import("./context-meter")>();
  return {
    ...contextMeter,
    ContextMeter: () => null,
    ContextMeterEntrance: ({ children }: { children?: React.ReactNode }) => (
      <div>{children}</div>
    ),
  };
});
vi.mock("./file-compatibility-warning", () => ({
  FileCompatibilityWarning: () => null,
}));
vi.mock("./no-providers-empty-state", () => ({
  NoProvidersEmptyState: () => null,
}));
vi.mock("./agent-info-dialog", () => ({
  AgentInfoDialog: ({ onClose }: { onClose: () => void }) => (
    <button type="button" onClick={onClose}>
      Close info
    </button>
  ),
}));

vi.mock("./agent-session-error-dialog", () => ({
  AgentSessionErrorDialog: ({
    isOpen,
    onOpenChange,
  }: {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
  }) =>
    isOpen ? (
      <div role="dialog">
        Session Error
        <button type="button" onClick={() => onOpenChange(false)}>
          Dismiss error
        </button>
      </div>
    ) : null,
}));

import { OpenAgentContext } from "@/hooks/use-workspace-open-agent";
import { AgentSessionView } from "./agent-session-view";
import { CommandMenu } from "./command-menu";
const sidebar = vi.hoisted(() => ({ open: true, isMobile: false }));
vi.mock("@/components/ui/sidebar", () => ({ useSidebar: () => sidebar }));

import { HeaderActionsProvider, HeaderActionsSlot } from "./header-actions";
import { prepareTurnRequest } from "@/lib/turn-transport";
import { optionalFetcher } from "@/lib/utils";

const AGENT_SESSION_ID = "agent-session-1";
const STREAMING_TOOL_CALL_ID = "call-1";
const AGENT_SESSION_KEY = `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}`;

const provider = {
  id: "p1",
  name: "OpenRouter",
  modelIds: [{ id: "m1", passthroughFileTypes: [], contextWindow: 1000 }],
};

function message(id: string, text: string): PlatypusUIMessage {
  return {
    id,
    role: id.startsWith("u") ? "user" : "assistant",
    parts: [{ type: "text", text }],
  };
}

function agentSessionView(agentSessionId = AGENT_SESSION_ID) {
  return (
    <HeaderActionsProvider>
      <header data-testid="agent-session-top-bar">
        <HeaderActionsSlot side="start" />
        <HeaderActionsSlot />
        <kbd>⌘K</kbd>
      </header>
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={agentSessionId}
      />
    </HeaderActionsProvider>
  );
}

function renderAgentSession(agentSessionId = AGENT_SESSION_ID) {
  return render(agentSessionView(agentSessionId));
}

describe("Session Artifact panel", () => {
  beforeEach(() => {
    stubWideViewport(true, true);
    layOutRow(1440);
  });

  function artifactCall(over: Record<string, unknown>): PlatypusUIMessage {
    return {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-createArtifact",
          toolCallId: STREAMING_TOOL_CALL_ID,
          input: {
            title: "Release notes",
            type: "markdown",
            content: "# Half",
          },
          ...over,
        },
      ],
    } as unknown as PlatypusUIMessage;
  }

  it("keeps the centred Session column while the panel is closed", () => {
    harness.turn.messages = [message("a1", "Hello")];
    renderAgentSession();

    const columns = screen.getAllByTestId("agent-session-column");
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(column).toHaveClass("xl:w-4/5");
    }
  });

  it("fills the Session column while the panel is open", () => {
    harness.turn.messages = [message("a1", "Hello")];
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));

    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();
    const columns = screen.getAllByTestId("agent-session-column");
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(column).not.toHaveClass("max-w-4xl");
    }
  });

  it("opens the viewer beside the transcript and closes it", async () => {
    harness.turn.messages = [message("a1", "Hello")];
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));

    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("complementary")).not.toBeInTheDocument(),
    );

    expect(
      screen.queryByText("Artifact panel artifact-1 v1"),
    ).not.toBeInTheDocument();
  });

  it("keeps the composer's draft when the panel opens and closes", () => {
    harness.turn.messages = [message("a1", "Hello")];
    renderAgentSession();
    const currentComposer = () =>
      screen.getByPlaceholderText<HTMLTextAreaElement>(/^Message/);

    fireEvent.change(currentComposer(), {
      target: { value: "half a message" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));
    expect(currentComposer().value).toBe("half a message");

    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );
    expect(currentComposer().value).toBe("half a message");
  });

  it("keeps the open Artifact in the URL, so a refresh reopens it", () => {
    harness.turn.messages = [message("a1", "Hello")];
    const first = renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));
    expect(window.location.search).toBe("?artifact=artifact-1%3A1");

    first.unmount();
    renderAgentSession();
    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );
    expect(window.location.search).toBe("");
  });

  it("reads the tab from the URL, so a refresh lands on it", () => {
    harness.turn.messages = [message("a1", "Hello")];
    window.history.replaceState(
      null,
      "",
      "?artifact=artifact-1%3A1&artifactTab=code",
    );

    renderAgentSession();

    expect(screen.getByText("Tab code")).toBeInTheDocument();
  });

  it("writes the tab to the URL and clears it when the Artifact closes", () => {
    harness.turn.messages = [message("a1", "Hello")];
    renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));

    fireEvent.click(screen.getByRole("button", { name: "Switch to code" }));
    expect(window.location.search).toBe(
      "?artifact=artifact-1%3A1&artifactTab=code",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );
    expect(window.location.search).toBe("");
  });

  it("keeps a version picked in the panel after a refresh", () => {
    harness.turn.messages = [message("a1", "Hello")];
    const first = renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));

    fireEvent.click(screen.getByRole("button", { name: "Pick version 2" }));
    expect(window.location.search).toBe("?artifact=artifact-1%3A2");

    first.unmount();
    renderAgentSession();
    expect(
      screen.getByText("Artifact panel artifact-1 v2"),
    ).toBeInTheDocument();
  });

  const artifactPresentation = () =>
    screen.getByRole("complementary").getAttribute("data-presentation");

  it("comes back in full screen after a refresh that carries it in the URL", () => {
    harness.turn.messages = [message("a1", "Hello")];
    window.history.replaceState(
      null,
      "",
      "?artifact=artifact-1%3A1&artifactFullScreen=1",
    );

    renderAgentSession();

    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();
    expect(artifactPresentation()).toBe("full-screen");
    expect(
      screen.getByRole("button", { name: "Exit full screen" }),
    ).toBeInTheDocument();
  });

  it("writes full screen to the URL and clears it on the way out", () => {
    harness.turn.messages = [message("a1", "Hello")];
    const first = renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));
    expect(artifactPresentation()).not.toBe("full-screen");

    fireEvent.click(screen.getByRole("button", { name: "View full screen" }));

    expect(window.location.search).toBe(
      "?artifact=artifact-1%3A1&artifactFullScreen=1",
    );
    expect(artifactPresentation()).toBe("full-screen");

    first.unmount();
    const second = renderAgentSession();
    expect(artifactPresentation()).toBe("full-screen");

    fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }));

    expect(window.location.search).toBe("?artifact=artifact-1%3A1");
    expect(artifactPresentation()).not.toBe("full-screen");

    second.unmount();
    renderAgentSession();
    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();
    expect(artifactPresentation()).not.toBe("full-screen");
  });

  it("clears both params when the Artifact is closed from full screen", async () => {
    harness.turn.messages = [message("a1", "Hello")];
    window.history.replaceState(
      null,
      "",
      "?artifact=artifact-1%3A1&artifactFullScreen=1",
    );
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );

    expect(window.location.search).toBe("");
    await waitFor(() =>
      expect(screen.queryByRole("complementary")).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));
    expect(artifactPresentation()).not.toBe("full-screen");
  });

  it("lands in split view on the default tab when a Card is opened from full screen", () => {
    harness.turn.messages = [message("a1", "Hello")];
    window.history.replaceState(
      null,
      "",
      "?artifact=artifact-1%3A1&artifactFullScreen=1&artifactTab=code",
    );
    renderAgentSession();
    expect(artifactPresentation()).toBe("full-screen");

    fireEvent.click(screen.getByRole("button", { name: "Open artifact a1" }));

    expect(window.location.search).toBe("?artifact=artifact-1%3A1");
    expect(artifactPresentation()).not.toBe("full-screen");
    expect(screen.getByText("Tab none")).toBeInTheDocument();
  });

  it("falls back to the default tab for an unparseable tab", () => {
    harness.turn.messages = [message("a1", "Hello")];
    window.history.replaceState(
      null,
      "",
      "?artifact=artifact-1%3A1&artifactTab=bogus",
    );

    renderAgentSession();

    expect(screen.getByText("Tab none")).toBeInTheDocument();
  });

  it.each([
    "?artifactFullScreen=1",
    "?artifact=nope&artifactFullScreen=1",
    "?artifact=artifact-1%3Ax",
    "?artifactTab=code",
    "?files=0",
    "?files=yes",
  ])(
    "shows the Session alone for %s, full screen with no Artifact to show",
    (search) => {
      harness.turn.messages = [message("a1", "Hello")];
      window.history.replaceState(null, "", search);

      renderAgentSession();

      expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Open artifact a1" }),
      ).toBeInTheDocument();
    },
  );

  it("opens a Card whose content is still streaming and follows the call to the stored version", () => {
    harness.turn.messages = [artifactCall({ state: "input-streaming" })];
    const view = renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: "Open streaming artifact a2" }),
    );

    expect(screen.getByText(/Artifact panel streaming/)).toBeInTheDocument();
    expect(screen.getByText("Live streaming # Half")).toBeInTheDocument();

    harness.turn.messages = [
      artifactCall({
        state: "output-available",
        output: { id: "artifact-1", title: "Release notes", version: 1 },
      }),
    ];
    view.rerender(agentSessionView());

    expect(
      screen.getByText("Artifact panel artifact-1 v1"),
    ).toBeInTheDocument();
    expect(screen.getByText("Live streaming # Half")).toBeInTheDocument();
  });

  it("opens a failed call with its content marked as failed, not stored", () => {
    harness.turn.messages = [
      artifactCall({ state: "output-error", errorText: "Too big" }),
    ];
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: "Open streaming artifact a2" }),
    );

    expect(screen.getByText("Live failed # Half")).toBeInTheDocument();
    expect(
      screen.queryByText(/Artifact panel artifact-1/),
    ).not.toBeInTheDocument();
  });

  it("opens a rejected call with its content marked as failed, not stored", () => {
    harness.turn.messages = [
      artifactCall({
        state: "approval-responded",
        approval: { id: "approval-1", approved: false },
      }),
    ];
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: "Open streaming artifact a2" }),
    );

    expect(screen.getByText("Live failed # Half")).toBeInTheDocument();
    expect(
      screen.queryByText(/Artifact panel artifact-1/),
    ).not.toBeInTheDocument();
  });
});

const searchProvider = {
  id: "ps",
  name: "Searchable",
  searchSource: "tavily",
  modelIds: [{ id: "ms", passthroughFileTypes: [] }],
};
const plainProvider = {
  id: "pp",
  name: "Plain",
  searchSource: "none",
  modelIds: [{ id: "mp", passthroughFileTypes: [] }],
};
function agentOn(id: string, providerId: string, modelId: string) {
  return {
    id,
    name: id,
    scope: "workspace",
    providerId,
    modelId,
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
  };
}

const searchAgents = [
  agentOn("as", "ps", "ms"),
  agentOn("as2", "ps", "ms"),
  agentOn("ap", "pp", "mp"),
];

function renderWithAgent(agentId: string) {
  harness.data.set("/providers", {
    results: [searchProvider, plainProvider],
  });
  harness.data.set("/agents", { results: searchAgents });
  return render(
    <AgentSessionView
      orgId="org1"
      workspaceId="ws1"
      agentSessionId={AGENT_SESSION_ID}
      initialAgentId={agentId}
    />,
  );
}

describe("a Transcript summary", () => {
  const turns = (): PlatypusUIMessage[] => [
    { id: "u1", role: "user", parts: [{ type: "text", text: "u1" }] },
    { id: "a1", role: "assistant", parts: [{ type: "text", text: "a1" }] },
    { id: "u2", role: "user", parts: [{ type: "text", text: "u2" }] },
    { id: "a2", role: "assistant", parts: [{ type: "text", text: "a2" }] },
    { id: "u3", role: "user", parts: [{ type: "text", text: "u3" }] },
    { id: "a3", role: "assistant", parts: [{ type: "text", text: "a3" }] },
  ];

  const summaryRow = (over: Record<string, unknown> = {}) => ({
    id: "sum-1",
    agentSessionId: AGENT_SESSION_ID,
    anchorId: "a1",
    coveredIds: ["u1", "a1"],
    text: "The condensed earlier conversation.",
    stats: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...over,
  });

  const renderWith = (summaries: unknown[], messages = turns()) => {
    harness.data.set("/agents", {
      results: [agentOn("a1", "p1", "m1")],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      tree: messages.map((message, i) => ({
        id: message.id,
        parentId: messages[i - 1]?.id ?? null,
      })),
      summaries,
    });
    harness.turn.messages = messages;
    return renderAgentSession();
  };

  it("renders the divider at the anchor and expands to the summary text", async () => {
    renderWith([summaryRow()]);

    const divider = await screen.findByRole("button", {
      name: /Older messages were summarised/,
    });
    expect(divider).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByText("The condensed earlier conversation."),
    ).not.toBeInTheDocument();

    fireEvent.click(divider);

    expect(divider).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText("The condensed earlier conversation."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit u1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit a1" })).toBeInTheDocument();
  });

  it("does not render the divider for a summary a Delete made unusable", async () => {
    renderWith([summaryRow({ coveredIds: ["gone", "a1"] })]);

    await screen.findByRole("button", { name: "Edit u1" });
    expect(
      screen.queryByRole("button", { name: /Older messages were summarised/ }),
    ).not.toBeInTheDocument();
  });

  it("shows the meter as — once a summary the last reading predates is in place", async () => {
    const messages = turns();
    messages[5] = {
      ...messages[5],
      metadata: { contextOccupancy: { inputTokens: 900, outputTokens: 50 } },
    };
    renderWith([summaryRow()], messages);

    expect(await screen.findByText("—")).toBeInTheDocument();
  });

  it("shows the status the turn streamed while it waited for a summary", async () => {
    harness.turn.status = "streaming";
    renderWith(
      [],
      [
        ...turns(),
        {
          id: "a4",
          role: "assistant",
          parts: [
            {
              type: "data-transcript-summary-status",
              data: { text: "Summarising earlier messages..." },
            },
          ],
        },
      ],
    );

    expect(
      await screen.findByText("Summarising earlier messages..."),
    ).toBeInTheDocument();
  });

  it("shows the meter once the last reading was taken through the summary", async () => {
    const messages = turns();
    messages[5] = {
      ...messages[5],
      metadata: {
        contextOccupancy: { inputTokens: 200, outputTokens: 50 },
        summaryId: "sum-1",
      },
    };
    renderWith([summaryRow()], messages);

    await screen.findByRole("button", { name: "Edit u1" });
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });
});

describe("a Session recap", () => {
  const recap = {
    text: "First line\nSecond line with **Markdown** and [a link](https://example.com)",
    updatedAt: "2026-03-01T12:00:00.000Z",
  };
  const turns = (): PlatypusUIMessage[] => [
    { id: "u1", role: "user", parts: [{ type: "text", text: "u1" }] },
    { id: "a1", role: "assistant", parts: [{ type: "text", text: "a1" }] },
  ];

  const renderWith = (
    value: unknown,
    overrides: Record<string, unknown> = {},
  ) => {
    const messages = turns();
    harness.data.set("/agents", {
      results: [agentOn("a1", "p1", "m1")],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      tree: messages.map((message, i) => ({
        id: message.id,
        parentId: messages[i - 1]?.id ?? null,
      })),
      recap: value,
      lastActiveAt: "2026-03-01T11:00:00.000Z",
      ...overrides,
    });
    harness.turn.messages = messages;
    return renderAgentSession();
  };

  it("shows the recap below the last message, collapsed by default", async () => {
    renderWith(recap);

    const region = await screen.findByRole("region", {
      name: "Session recap",
    });
    const toggle = within(region).getByRole("button", {
      name: /Session recap/,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const body = within(region).getByText(/^First line/);
    expect(body).toHaveTextContent(
      "First line Second line with **Markdown** and [a link](https://example.com)",
    );
    expect(body).toHaveClass("whitespace-pre-wrap");
    expect(within(region).getByText(/Written/)).toHaveTextContent(
      formatDate(recap.updatedAt),
    );
    const lastMessage = await screen.findByText("a1");
    expect(
      region.compareDocumentPosition(lastMessage) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();

    expect(within(region).queryByRole("link")).not.toBeInTheDocument();
    expect(within(region).queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows nothing when the Session has no recap", async () => {
    renderWith(null);

    await screen.findByRole("button", { name: "Edit u1" });
    expect(
      screen.queryByRole("region", { name: "Session recap" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Session recap/)).not.toBeInTheDocument();
  });

  it("hides a recap older than the last turn", async () => {
    renderWith(recap, { lastActiveAt: "2026-03-01T13:00:00.000Z" });

    await screen.findByRole("button", { name: "Edit u1" });
    expect(
      screen.queryByRole("region", { name: "Session recap" }),
    ).not.toBeInTheDocument();
  });

  it("hides the recap from the moment a message is sent, until the Session is read again", async () => {
    const view = renderWith(recap);
    await screen.findByRole("region", { name: "Session recap" });

    const sent: PlatypusUIMessage[] = [
      ...turns(),
      { id: "u2", role: "user", parts: [{ type: "text", text: "u2" }] },
    ];
    for (const status of ["submitted", "ready"]) {
      harness.turn.messages = sent;
      harness.turn.status = status;
      view.rerender(agentSessionView());
      expect(
        screen.queryByRole("region", { name: "Session recap" }),
      ).not.toBeInTheDocument();
    }
  });

  it("shows the next Session's recap collapsed after opening the previous one", async () => {
    const secondSessionId = "agent-session-2";
    const view = renderWith(recap);

    const firstToggle = within(
      await screen.findByRole("region", { name: "Session recap" }),
    ).getByRole("button", { name: /Session recap/ });
    fireEvent.click(firstToggle);
    expect(firstToggle).toHaveAttribute("aria-expanded", "true");

    const secondMessages = turns();
    harness.data.set(`/sessions/${secondSessionId}`, {
      status: "succeeded",
      messages: secondMessages,
      tree: secondMessages.map((message, i) => ({
        id: message.id,
        parentId: secondMessages[i - 1]?.id ?? null,
      })),
      recap: { ...recap, text: "The second Session's recap." },
      lastActiveAt: "2026-03-01T11:00:00.000Z",
    });
    harness.turn.messages = secondMessages;
    view.rerender(agentSessionView(secondSessionId));

    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Session recap" }),
      ).toHaveTextContent("The second Session's recap."),
    );
    expect(
      screen.getByRole("button", { name: /Session recap/ }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("The second Session's recap.")).not.toBeVisible();
  });

  it.each([
    ["a Trigger run", { readOnlyReason: "trigger_run" }],
    [
      "an A2A Session",
      { readOnlyReason: "a2a_client", a2aClientName: "Outside client" },
    ],
    ["an archived Agent", { readOnlyReason: "agent_archived" }],
    ["a detached Agent", { readOnlyReason: "agent_detached" }],
  ])("shows the recap on %s", async (_label, overrides) => {
    renderWith(recap, overrides);

    expect(
      await screen.findByRole("region", { name: "Session recap" }),
    ).toHaveTextContent("First line");
  });

  it("still sends a turn without the recap in its message", async () => {
    renderWith(recap);
    await screen.findByRole("region", { name: "Session recap" });

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() => expect(harness.sendMessage).toHaveBeenCalled());
    expect(harness.sendMessage).toHaveBeenCalledWith(
      { text: "Hello", files: [] },
      turnOptions(expect.objectContaining({ agentId: "a1" })),
    );
    expect(
      JSON.stringify(harness.sendMessage.mock.calls[0]?.[0]),
    ).not.toContain("First line");
  });
});

describe("composer tool row", () => {
  it("offers no Session settings dialog and no message box in a Session with no Agent", () => {
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", { results: [] });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: undefined,
    });
    render(agentSessionView());

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText(/no Agent/)).toBeInTheDocument();
  });
});

describe("the Context window hint", () => {
  const actAs = (actor: string, mcpSelfManagement = false) =>
    Object.assign(harness.auth, {
      actor,
      workspaceDelegation: { mcpSelfManagement },
    });
  const hintLink = () =>
    screen.queryByRole("link", { name: /Provider settings/ });

  it("sends an Org Admin to Organization settings for a Provider", () => {
    actAs("org-admin");
    renderWithAgent("as");

    expect(screen.getByText(/No Context window set/)).toBeInTheDocument();
    expect(hintLink()).toHaveAttribute("href", "/org1/settings/providers");
  });

  it("names who can act when the Workspace Owner cannot edit the Provider", () => {
    actAs("workspace-owner");
    renderWithAgent("as");

    expect(screen.getByText(/No Context window set/)).toBeInTheDocument();
    expect(screen.getByText(/Ask an organization admin/)).toBeInTheDocument();
    expect(hintLink()).not.toBeInTheDocument();
  });

  it("offers a Workspace Owner with MCP self-management no Provider link", () => {
    actAs("workspace-owner", true);
    renderWithAgent("as");

    expect(hintLink()).not.toBeInTheDocument();
  });

  it("is not shown when the model declares a Context window", () => {
    harness.data.set("/agents", { results: [] });
    renderAgentSession();

    expect(screen.queryByText(/No Context window set/)).not.toBeInTheDocument();
  });
});

describe("an A2A Session", () => {
  const renderA2a = ({
    clientName,
    ownsWorkspace = true,
    running = false,
    messages: renderedMessages = [],
  }: {
    clientName?: string;
    ownsWorkspace?: boolean;
    running?: boolean;
    messages?: PlatypusUIMessage[];
  } = {}) => {
    Object.assign(harness.auth, {
      ownsWorkspace,
      actor: ownsWorkspace ? "workspace-owner" : "org-admin",
    });
    harness.turn.messages = renderedMessages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: running ? "running" : "succeeded",
      messages: renderedMessages,
      readOnlyReason: "a2a_client",
      ...(clientName ? { a2aClientName: clientName } : {}),
    });
    return renderAgentSession();
  };

  const ownerName = "Telegram via Hermes";
  const withNameNotice =
    "This session belongs to Telegram via Hermes, an A2A client. Only it can add messages.";
  const withoutNameNotice =
    "This session belongs to an A2A client. Only it can add messages.";

  it("says which A2A client started it", () => {
    renderA2a({ clientName: ownerName });

    expect(
      screen.getByText("Over A2A from Telegram via Hermes"),
    ).toBeInTheDocument();
  });

  it.each([
    ["an Owner", ownerName, withNameNotice],
    ["an Owner", undefined, withoutNameNotice],
  ])(
    "shows the read-only view with Stop for %s, client %s, running",
    (_, clientName, notice) => {
      renderA2a({ ownsWorkspace: true, clientName, running: true });

      expect(screen.getByText(notice)).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    },
  );

  it.each([
    ["an Owner", true, ownerName, withNameNotice, false],
    ["an Owner", true, undefined, withoutNameNotice, false],
    ["an Org Admin", false, ownerName, withNameNotice, true],
    ["an Org Admin", false, ownerName, withNameNotice, false],
    ["an Org Admin", false, undefined, withoutNameNotice, true],
    ["an Org Admin", false, undefined, withoutNameNotice, false],
  ])(
    "shows the read-only view without Stop for %s, client %s, running %s",
    (_, ownsWorkspace, clientName, notice, running) => {
      renderA2a({ ownsWorkspace, clientName, running });

      expect(screen.getByText(notice)).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Stop" }),
      ).not.toBeInTheDocument();
    },
  );

  it("stops the run from the Stop button once and disables while stopping", async () => {
    const { fetchMock, resolve } = stubPendingSave();
    renderA2a({ running: true });

    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);
    fireEvent.click(stop);

    expect(stop).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
    ).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/agent-session-1/cancel",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(harness.stop).not.toHaveBeenCalled();
    resolve();
    await waitFor(() => expect(harness.agentSessionMutate).toHaveBeenCalled());
    expect(stop).toBeDisabled();
  });

  it("stops the run on Escape without stopping a local stream", async () => {
    const { fetchMock, resolve } = stubPendingSave();
    renderA2a({ running: true });

    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
    ).toHaveLength(1);
    expect(harness.stop).not.toHaveBeenCalled();
    resolve();
    await waitFor(() => expect(harness.agentSessionMutate).toHaveBeenCalled());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
    ).toHaveLength(1);
  });

  it("offers Copy but not Edit, Delete, Regenerate, Alternatives or approvals", () => {
    const messages = ["u1", "a1", "u2b", "a2b"].map((id) => message(id, id));
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      ...alternativesRow(messages, AGENT_SESSION_ID),
      readOnlyReason: "a2a_client",
      a2aClientName: ownerName,
    });
    renderAgentSession();

    expect(screen.getByRole("button", { name: "Copy u1" })).toBeInTheDocument();
    for (const messageId of ["u1", "a1", "u2b", "a2b"]) {
      for (const action of ["Edit", "Delete", "Regenerate"]) {
        expect(
          screen.queryByRole("button", { name: `${action} ${messageId}` }),
        ).not.toBeInTheDocument();
      }
    }
    expect(
      screen.queryByRole("button", { name: /Previous message/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Next message/ }),
    ).not.toBeInTheDocument();
    expect(lastAgentSessionMessageProps!.canSendMessages).toBe(false);
    expect(lastAgentSessionMessageProps!.onApprovalResponse).toBeUndefined();
  });
});

describe("Upload to Sandbox", () => {
  const renderOn = ({
    toolSetIds = ["sandbox"],
    upload = true,
    agentId = "as",
  }: { toolSetIds?: string[]; upload?: boolean; agentId?: string } = {}) => {
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", {
      results: [{ ...agentOn("as", "ps", "ms"), toolSetIds }],
    });
    harness.data.set("/sandbox", {
      transfer: { upload, download: true },
    });
    return render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId={agentId}
      />,
    );
  };

  it("is offered for an Agent with the sandbox Tool set on a Sandbox that accepts uploads", () => {
    renderOn();
    expect(screen.getByText("Upload to Sandbox")).toBeInTheDocument();
  });

  it.each([
    ["an Agent without the sandbox Tool set", { toolSetIds: [] }],
    ["a backend that cannot upload", { upload: false }],
  ])("is hidden for %s", (_, shape) => {
    renderOn(shape);
    expect(screen.queryByText("Upload to Sandbox")).not.toBeInTheDocument();
  });

  it("is hidden when the Workspace has no Sandbox", () => {
    harness.data.set("/sandbox", null);
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", {
      results: [{ ...agentOn("as", "ps", "ms"), toolSetIds: ["sandbox"] }],
    });
    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );
    expect(screen.queryByText("Upload to Sandbox")).not.toBeInTheDocument();
  });

  it("shows Send busy while uploads run and refuses a second Send", async () => {
    const { fetchMock, resolve } = stubPendingSave();
    harness.sandboxFiles = [new File(["a,b"], "a.csv")];
    renderOn();
    const submit = screen.getByTestId("submit");

    fireEvent.click(submit);
    await waitFor(() =>
      expect(submit).toHaveAttribute("data-status", "submitted"),
    );
    expect(screen.getByRole("textbox")).toHaveAttribute(
      "data-status",
      "submitted",
    );

    fireEvent.click(submit);
    await waitFor(() => expect(harness.toastInfo).toHaveBeenCalled());
    expect(harness.stop).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolve();
    await waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(1));
    expect(submit).toHaveAttribute("data-status", "ready");
  });

  it("refuses a message with no Sandbox files while an upload is still running", async () => {
    const { fetchMock, resolve } = stubPendingSave();
    harness.sandboxFiles = [new File(["a,b"], "a.csv")];
    renderOn();
    const submit = screen.getByTestId("submit");

    fireEvent.click(submit);
    await waitFor(() =>
      expect(submit).toHaveAttribute("data-status", "submitted"),
    );

    harness.sandboxFiles = [];
    fireEvent.click(submit);
    await waitFor(() => expect(harness.toastInfo).toHaveBeenCalled());
    expect(harness.sendMessage).not.toHaveBeenCalled();

    resolve();
    await waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape alone while uploads run", async () => {
    const { fetchMock } = stubPendingSave();
    harness.sandboxFiles = [new File(["a,b"], "a.csv")];
    renderOn();
    const submit = screen.getByTestId("submit");
    fireEvent.click(submit);
    await waitFor(() =>
      expect(submit).toHaveAttribute("data-status", "submitted"),
    );

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
    ).toHaveLength(0);
    expect(harness.stop).not.toHaveBeenCalled();
  });

  it("returns Send to idle when an upload fails", async () => {
    stubRejectedSave("Sandbox unreachable", 500);
    harness.sandboxFiles = [new File(["a,b"], "a.csv")];
    renderOn();
    const submit = screen.getByTestId("submit");

    fireEvent.click(submit);
    await waitFor(() => expect(harness.toastError).toHaveBeenCalled());
    expect(submit).toHaveAttribute("data-status", "ready");
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });
});

function renderThrough(...statuses: ChatStatus[]) {
  const view = renderAgentSession();
  for (const status of statuses) {
    harness.turn.status = status;
    if (status === "error") harness.turn.error = new Error("Failed to fetch");
    view.rerender(agentSessionView());
  }
  return view;
}

const DROPPED: ChatStatus[] = ["submitted", "streaming", "error"];

const REFUSED: ChatStatus[] = ["submitted", "error"];

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  harness.swrCalls = [];
  harness.data = new Map<string, unknown>([
    ["/providers", { results: [provider] }],
  ]);
  harness.responses = new Map();
  harness.turn = { status: "ready", error: undefined, messages: [] };
  harness.auth = {
    user: { id: "u1" },
    ownsWorkspace: true,
    isAuthLoading: false,
  };
  localStorage.clear();
  harness.setMessages.mockReset();
  harness.sendMessage.mockReset();
  harness.regenerate.mockReset();
  harness.addToolApprovalResponse.mockReset();
  harness.stop.mockReset();
  harness.toastError.mockReset();
  harness.toastSuccess.mockReset();
  harness.toastInfo.mockReset();
  harness.sandboxFiles = [];
  harness.sandboxUploads = [];
  harness.files = [];
  harness.textareaDisabled = false;
  harness.attachmentCount = 0;
  harness.queueCurrent = null;
  harness.steerCurrent = null;
  harness.incomingRestore = null;
  harness.incomingRestoreCurrent = null;
  harness.currentText = "";
  harness.agentSessionMutate.mockReset();
  harness.agentSessionMutate.mockResolvedValue(undefined);
  harness.inboxMutate.mockReset();
  harness.inboxMutate.mockResolvedValue(undefined);
  harness.delegatedSessionsMutate.mockReset();
  harness.delegatedSessionsMutate.mockResolvedValue(undefined);
  harness.agentsMutate.mockReset();
  harness.agentsMutate.mockResolvedValue(undefined);
  harness.cacheMutate.mockReset();
  harness.cacheMutate.mockResolvedValue(undefined);
  agentSessionMessageRendered.mockClear();
  lastAgentSessionMessageProps = null;
});

describe("Session detail read", () => {
  it("leaves the other reads on the shared fetcher", () => {
    renderAgentSession();

    const others = harness.swrCalls.filter(
      (c) =>
        c.key !== AGENT_SESSION_KEY &&
        !String(c.key).endsWith("/sandbox") &&
        !String(c.key).endsWith("/inbox"),
    );
    expect(others.length).toBeGreaterThan(0);
    for (const call of others) {
      expect(call.fetcher).not.toBe(optionalFetcher);
    }
  });

  it("reads the inbox with the fetcher that treats a missing Session as absence", () => {
    renderAgentSession();

    const inboxCall = harness.swrCalls.find((c) =>
      String(c.key).endsWith(`/sessions/${AGENT_SESSION_ID}/inbox`),
    );
    expect(inboxCall?.fetcher).toBe(optionalFetcher);
  });
});

describe("streaming renders", () => {
  it("batches streamed chunks into at most one update per 50ms", () => {
    renderAgentSession();

    expect(harness.agentSessionOptions!.experimental_throttle).toBe(50);
  });

  it("keeps the same transport across re-renders", () => {
    const view = renderAgentSession();
    const first = harness.agentSessionOptions!.transport;

    view.rerender(agentSessionView());

    expect(harness.agentSessionOptions!.transport).toBe(first);
  });

  it("shapes each turn's body with the server-owned Transcript request", () => {
    renderAgentSession();

    expect(harness.agentSessionOptions!.transport).toBeInstanceOf(
      DefaultChatTransport,
    );
    expect(harness.agentSessionOptions!.transport).toHaveProperty(
      "prepareSendMessagesRequest",
      prepareTurnRequest,
    );
  });
});

describe("routing a turn error", () => {
  const RECOVERING = /Connection interrupted/;

  it("shows an inline line and no modal when the run is still going", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.getByText(RECOVERING)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says nothing once the run has finished behind the drop", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.queryByText(RECOVERING)).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the modal for a run that reached a terminal failed status", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "failed",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(RECOVERING)).not.toBeInTheDocument();
  });

  it("opens the modal for a request that never established", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
    });
    renderThrough(...REFUSED);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(RECOVERING)).not.toBeInTheDocument();
  });

  it("says nothing at all while a turn is healthy", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    renderAgentSession();

    expect(screen.queryByText(RECOVERING)).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reopens for a second, different failure after being dismissed", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "failed",
      messages: [],
    });
    const view = renderThrough(...DROPPED);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    harness.turn.error = new Error("a second failure");
    view.rerender(agentSessionView());

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("a refused message", () => {
  it("returns to the box, before what was typed since", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    const sent = {
      id: "u1",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "Refused" }, reportPdf],
    };
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "a1",
    });
    harness.setMessages.mockImplementation(
      (update: unknown) =>
        typeof update === "function" &&
        (update as (held: unknown[]) => unknown)([sent]),
    );
    renderThrough(...REFUSED);
    const textarea = screen.getByRole("textbox", { hidden: true });
    fireEvent.change(textarea, { target: { value: "Draft" } });

    await waitFor(() => expect(textarea).toHaveValue("Refused\n\nDraft"));
    expect(harness.incomingRestore).toMatchObject({ files: [reportPdf] });
    expect(harness.setMessages).toHaveBeenLastCalledWith([]);
    vi.unstubAllGlobals();
  });
});

describe("turn establishment", () => {
  it("judges a second turn on its own stream, not an earlier turn's", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
    });
    renderThrough("submitted", "streaming", "ready", "submitted", "error");

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("the composer search toggle", () => {
  it("is gone: Web search is an Agent setting", () => {
    renderWithAgent("as");

    expect(
      screen.queryByRole("button", { name: "Search" }),
    ).not.toBeInTheDocument();
  });
});

describe("holding the composer", () => {
  it("keeps it usable after a stream drops mid-run", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.getByPlaceholderText("Run in progress...")).toBeEnabled();
    expect(screen.getByTestId("submit")).toHaveAttribute(
      "data-status",
      "streaming",
    );
  });

  it("keeps it usable for a tab that arrived mid-run", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    renderAgentSession();

    expect(screen.getByPlaceholderText("Run in progress...")).toBeEnabled();
  });

  it("keeps the reply in flight for a tab that arrived mid-run", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    harness.turn.messages = [message("u1", "hi"), message("a2", "partial")];
    renderAgentSession();

    expect(lastAgentSessionMessageProps!.status).toBe("streaming");
  });

  it("releases it once the run is over, with no failure on the button", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.getByPlaceholderText(/^Message/)).toBeEnabled();
    expect(screen.getByTestId("submit")).toHaveAttribute(
      "data-status",
      "ready",
    );
  });

  it("keeps the error reading for a turn that actually failed", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "failed",
      messages: [],
    });
    renderThrough(...DROPPED);

    expect(screen.getByTestId("submit")).toHaveAttribute(
      "data-status",
      "error",
    );
  });
});

describe("editing a message", () => {
  const withAttachment = (): PlatypusUIMessage => ({
    id: "u1",
    role: "user",
    parts: [reportPdf, { type: "text", text: "What does this say?" }],
  });

  const openEditOn = (id: string) => {
    if (!harness.data.has(`/sessions/${AGENT_SESSION_ID}`)) {
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
        status: "succeeded",
        messages: [],
        agentId: "a1",
      });
    }
    renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: `Edit ${id}` }));
  };

  it("opens the edit surface on the message's text and attachments", () => {
    harness.turn.messages = [withAttachment()];

    openEditOn("u1");

    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-text",
      "What does this say?",
    );
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
  });

  it("resubmits the edit with its attachments and the current request body", () => {
    harness.turn.messages = [withAttachment()];

    openEditOn("u1");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.sendMessage).toHaveBeenCalledWith(
      { text: "What does this say? (edited)", files: [reportPdf] },
      turnOptions(expect.objectContaining({ agentId: "a1" })),
    );
  });

  it("truncates the transcript at the edited message", () => {
    harness.turn.messages = [
      withAttachment(),
      message("a1", "It says X."),
      message("u2", "And this?"),
    ];

    openEditOn("u2");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const update = harness.setMessages.mock.calls.at(-1)?.[0] as (
      held: PlatypusUIMessage[],
    ) => PlatypusUIMessage[];
    expect(update(harness.turn.messages)).toEqual(
      harness.turn.messages.slice(0, 2),
    );
  });

  it("sends the edit under the edited message's own parent", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      tree: [
        { id: "u1", parentId: null },
        { id: "u2", parentId: "a1" },
      ],
    });
    harness.turn.messages = [withAttachment(), message("u2", "And this?")];

    openEditOn("u2");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.sendMessage).toHaveBeenCalledWith(
      expect.anything(),
      turnOptions(expect.objectContaining({ parentId: "a1" })),
    );
  });

  it("closes the surface once the edit is sent", () => {
    harness.turn.messages = [withAttachment()];

    openEditOn("u1");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByTestId("editor")).not.toBeInTheDocument();
  });

  it("edits one message at a time", () => {
    harness.turn.messages = [withAttachment(), message("u2", "And this?")];

    openEditOn("u1");

    expect(screen.getAllByTestId("editor")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Edit u2" })).toBeInTheDocument();
  });
});

describe("starting a turn", () => {
  const directRow = (maxSteps: number) => ({
    id: AGENT_SESSION_ID,
    status: "succeeded",
    agentId: "a1",
    maxSteps,
    messages: [],
  });

  it("regenerates with the Agent turn's body and refreshes the row", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Regenerate a1" }));

    expect(harness.regenerate).toHaveBeenCalledWith({
      ...turnOptions(expect.objectContaining({ agentId: "a1" })),
      messageId: "a1",
    });
    expect(harness.agentSessionMutate).toHaveBeenCalledTimes(1);
  });

  it.each(["ready", "error"] as const)(
    "re-reads the row when this tab's turn ends at %s",
    (end) => {
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
      harness.turn.status = "streaming";
      const view = renderAgentSession();
      expect(harness.agentSessionMutate).not.toHaveBeenCalled();

      harness.turn.status = end;
      view.rerender(agentSessionView());

      expect(harness.agentSessionMutate).toHaveBeenCalledTimes(1);
      expect(harness.agentSessionMutate).toHaveBeenCalledWith();
    },
  );

  it("answers an approval with the turn's body, sending once all are answered", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Approve a1" }));

    expect(harness.addToolApprovalResponse).toHaveBeenCalledWith({
      id: "ap1",
      approved: true,
      options: turnOptions(expect.objectContaining({ agentId: "a1" })),
    });
    expect(harness.agentSessionOptions!.sendAutomaticallyWhen).toBe(
      lastAssistantMessageIsCompleteWithApprovalResponses,
    );
  });

  it("offers an answer only on the Active leaf, and only while idle", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    const view = renderAgentSession();
    expect(
      screen.queryByRole("button", { name: "Approve u1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Approve a1" }),
    ).toBeInTheDocument();

    harness.turn.status = "streaming";
    view.rerender(agentSessionView());

    expect(
      screen.queryByRole("button", { name: "Approve a1" }),
    ).not.toBeInTheDocument();
  });

  it("does not re-read the row on a render with no turn ending", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    const view = renderAgentSession();

    view.rerender(agentSessionView());

    expect(harness.agentSessionMutate).not.toHaveBeenCalled();
  });

  it("offers no Regenerate once the reply's message has left the Session", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      ...directRow(10),
      tree: [
        { id: "u1", parentId: null },
        { id: "a1", parentId: "u1" },
        { id: "a2", parentId: "u2" },
      ],
    });
    harness.turn.messages = [
      message("u1", "q"),
      message("a1", "a"),
      message("a2", "an answer to a deleted question"),
    ];
    renderAgentSession();

    expect(
      screen.queryByRole("button", { name: "Regenerate a2" }),
    ).not.toBeInTheDocument();
  });

  it("offers Regenerate on every reply, not only the last", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    harness.turn.messages = [
      message("u1", "q"),
      message("a1", "a"),
      message("u2", "q2"),
      message("a2", "a2"),
    ];
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Regenerate a1" }));

    expect(
      screen.getByRole("button", { name: "Regenerate a2" }),
    ).toBeInTheDocument();
    expect(harness.regenerate).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: "a1" }),
    );
  });

  it("offers Regenerate on a reply the tree does not list yet", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      ...directRow(10),
      tree: [{ id: "u1", parentId: null }],
    });
    harness.turn.messages = [
      message("u1", "q"),
      message("a1", "just streamed"),
    ];
    renderAgentSession();

    expect(
      screen.getByRole("button", { name: "Regenerate a1" }),
    ).toBeInTheDocument();
  });

  it("refreshes the row after a composer send", async () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, directRow(10));
    renderAgentSession();

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() => expect(harness.sendMessage).toHaveBeenCalled());
    expect(harness.sendMessage).toHaveBeenCalledWith(
      { text: "Hello", files: [] },
      turnOptions(expect.objectContaining({ agentId: "a1" })),
    );
    expect(harness.agentSessionMutate).toHaveBeenCalledTimes(1);
  });
});

describe("switching between Alternatives", () => {
  const edited = ["u1", "a1", "u2b", "a2b"].map((id) => message(id, id));

  const showing = (held: PlatypusUIMessage[]) => {
    harness.data.set(
      `/sessions/${AGENT_SESSION_ID}`,
      alternativesRow(held, AGENT_SESSION_ID),
    );
    harness.turn.messages = held;
    harness.setMessages.mockImplementation((update) => {
      harness.turn.messages =
        typeof update === "function" ? update(harness.turn.messages) : update;
    });
    return renderAgentSession();
  };

  it("hands each message its position among its Alternatives", () => {
    showing(edited);

    expect(screen.getByText("u2b 2/3")).toBeInTheDocument();
    expect(screen.queryByText(/^a2b /)).not.toBeInTheDocument();
  });
});

describe("transcript stability", () => {
  it("keeps the stale tool-call set and the callbacks stable across renders", () => {
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    const view = renderAgentSession();
    const first = lastAgentSessionMessageProps!;

    view.rerender(agentSessionView());

    expect(lastAgentSessionMessageProps!.onMessageDelete).toBe(
      first.onMessageDelete,
    );
    expect(lastAgentSessionMessageProps!.onRegenerate).toBe(first.onRegenerate);
    expect(lastAgentSessionMessageProps!.onSwitchAlternative).toBe(
      first.onSwitchAlternative,
    );
    expect(lastAgentSessionMessageProps!.staleToolCallIds).toBe(
      first.staleToolCallIds,
    );
  });

  it("does not re-render the transcript while the composer is typed into", () => {
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    renderAgentSession();
    const before = agentSessionMessageRendered.mock.calls.length;

    fireEvent.change(screen.getByPlaceholderText(/^Message/), {
      target: { value: "hello" },
    });

    expect(agentSessionMessageRendered.mock.calls.length).toBe(before);
  });

  it("re-renders only the copied message and not the rest of the transcript", async () => {
    harness.turn.messages = [
      message("u1", "q"),
      message("a1", "a"),
      message("a2", "b"),
    ];
    renderAgentSession();
    agentSessionMessageRendered.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Copy a1" }));

    await waitFor(() => {
      expect(rendersOf("a1")).toBe(1);
    });

    expect(rendersOf("u1")).toBe(0);
    expect(rendersOf("a2")).toBe(0);
  });

  it("keeps the cleared tool-call set stable while a reply streams", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      id: AGENT_SESSION_ID,
      status: "running",
      providerId: "p1",
      modelId: "m1",
      messages: [],
    });
    const toolResults = Array.from({ length: 10 }, (_, index) => index).map(
      (index) =>
        ({
          id: `a-t${index}`,
          role: "assistant",
          parts: [
            {
              type: "tool-read_url",
              toolCallId: `t${index}`,
              state: "output-available",
              input: {},
              output: "x".repeat(5_000),
            },
          ],
          metadata: {
            readOnlyToolNames: ["read_url"],
            contextOccupancy: { inputTokens: 950, outputTokens: 0 },
          },
        }) as unknown as PlatypusUIMessage,
    );
    harness.turn.messages = [...toolResults, message("a-last", "an answer")];
    const view = renderAgentSession();
    const first = lastAgentSessionMessageProps!.staleToolCallIds;
    expect(first?.size).toBe(4);

    harness.turn.messages = [
      ...toolResults,
      message("a-last", "an answer, still streaming"),
    ];
    view.rerender(agentSessionView());

    expect(lastAgentSessionMessageProps!.staleToolCallIds).toBe(first);
  });
});

describe("the Agent behind the info dialog", () => {
  const openInfoDialog = () =>
    fireEvent.click(screen.getByRole("button", { name: "Agent info" }));
  const closeInfoDialog = () =>
    fireEvent.click(screen.getByRole("button", { name: "Close info" }));

  it("does not re-read the Agents while the dialog is closed", () => {
    renderWithAgent("as");

    expect(harness.agentsMutate).not.toHaveBeenCalled();
  });

  it("re-reads the Agents when the dialog opens", () => {
    renderWithAgent("as");

    openInfoDialog();

    expect(harness.agentsMutate).toHaveBeenCalledTimes(1);
  });

  it("re-reads once, however many times it re-renders while open", () => {
    const view = renderWithAgent("as");
    openInfoDialog();

    view.rerender(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );
    view.rerender(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );

    expect(harness.agentsMutate).toHaveBeenCalledTimes(1);
  });

  it("re-reads again the next time the dialog is opened", () => {
    renderWithAgent("as");
    openInfoDialog();

    closeInfoDialog();
    openInfoDialog();

    expect(harness.agentsMutate).toHaveBeenCalledTimes(2);
  });

  it("swallows a failed re-read", async () => {
    harness.agentsMutate.mockRejectedValue(new Error("offline"));
    renderWithAgent("as");

    expect(() => openInfoDialog()).not.toThrow();
    await Promise.resolve();
  });
});

describe("restoring the selection on a new Session", () => {
  it("paints the Agent in ?agentId= while a cached absent row reads as loading", () => {
    harness.data.set("/agents", {
      results: [agentOn("a1", "p1", "m1")],
    });
    harness.responses.set(AGENT_SESSION_KEY, {
      data: null,
      isLoading: true,
      mutate: harness.agentSessionMutate,
    });

    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="a1"
      />,
    );

    expect(screen.getByPlaceholderText("Message a1...")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Agent info" }),
    ).toBeInTheDocument();
  });
});

describe("loading", () => {
  const PROVIDERS_KEY =
    "http://test/organizations/org1/workspaces/ws1/providers";
  const AGENTS_KEY = "http://test/organizations/org1/workspaces/ws1/agents";
  const loadingSkeleton = () =>
    screen.queryByRole("status", { name: "Loading session" });
  const composer = () => screen.queryByPlaceholderText(/^Message/);
  const rowInFlight = () =>
    harness.responses.set(AGENT_SESSION_KEY, {
      data: undefined,
      isLoading: true,
      mutate: harness.agentSessionMutate,
    });
  const providersInFlight = () =>
    harness.responses.set(PROVIDERS_KEY, {
      data: undefined,
      isLoading: true,
      mutate: vi.fn(),
    });

  it("shows a centred composer skeleton for a new Session while providers load", () => {
    providersInFlight();
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="a1"
      />,
    );

    expect(loadingSkeleton()).toHaveClass("justify-center");
    expect(composer()).not.toBeInTheDocument();
  });

  it("keeps the skeleton's centred column while an Artifact is open", () => {
    rowInFlight();
    window.history.replaceState(null, "", "?artifact=artifact-1%3A1");

    renderAgentSession();

    expect(loadingSkeleton()).toBeInTheDocument();
    const columns = screen.getAllByTestId("agent-session-column");
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(column).toHaveClass("xl:w-4/5");
    }
  });

  it("shows the failure, not an endless skeleton, when providers fail to load", () => {
    harness.responses.set(PROVIDERS_KEY, {
      data: undefined,
      error: new Error("500"),
      isLoading: false,
      mutate: vi.fn(),
    });

    renderAgentSession();

    expect(loadingSkeleton()).not.toBeInTheDocument();
    expect(screen.getByText(/Failed to load providers/)).toBeInTheDocument();
  });

  it("shows the agents read failure instead of a picker that never resolves", () => {
    harness.responses.set(AGENTS_KEY, {
      data: undefined,
      error: new Error("500"),
      isLoading: false,
      mutate: harness.agentsMutate,
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "a1",
    });

    renderAgentSession();

    expect(screen.getByText(/Failed to load agents/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: /^Files in this session/,
      }),
    ).toBeInTheDocument();
  });

  it("keeps the header actions when providers fail to load", () => {
    harness.responses.set(PROVIDERS_KEY, {
      data: undefined,
      error: new Error("500"),
      isLoading: false,
      mutate: vi.fn(),
    });

    renderAgentSession();

    const topBar = within(screen.getByTestId("agent-session-top-bar"));
    expect(
      topBar.getByRole("button", { name: /^Files in this session/ }),
    ).toBeInTheDocument();
    expect(topBar.getByRole("button", { name: "New session" })).toBeDisabled();
  });

  it("shows the transcript skeleton for an existing Session while providers load", () => {
    providersInFlight();
    rowInFlight();

    renderAgentSession();

    expect(loadingSkeleton()).not.toHaveClass("justify-center");
  });

  it("holds the skeleton, not a centred composer, while the row is in flight", () => {
    rowInFlight();

    renderAgentSession();

    expect(loadingSkeleton()).not.toHaveClass("justify-center");
    expect(composer()).not.toBeInTheDocument();
  });

  it("holds it until the fetched messages reach the screen", () => {
    const messages = [message("u1", "q"), message("a1", "answer")];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
    });

    const view = renderAgentSession();
    expect(loadingSkeleton()).toBeInTheDocument();
    expect(composer()).not.toBeInTheDocument();

    harness.turn.messages = messages;
    view.rerender(agentSessionView());

    expect(loadingSkeleton()).not.toBeInTheDocument();
    expect(composer()).toBeInTheDocument();
  });

  it("does not come back when every message is deleted", () => {
    const messages = [message("u1", "q")];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
    });
    harness.turn.messages = messages;
    const view = renderAgentSession();

    harness.turn.messages = [];
    view.rerender(agentSessionView());

    expect(loadingSkeleton()).not.toBeInTheDocument();
    expect(composer()).toBeInTheDocument();
  });

  it("renders an emptied Session's composer, not an endless skeleton", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
    });

    renderAgentSession();

    expect(loadingSkeleton()).not.toBeInTheDocument();
    expect(composer()).toBeInTheDocument();
  });

  describe("while ownership is unknown", () => {
    const messages = [message("u1", "q"), message("a1", "answer")];
    beforeEach(() => {
      harness.auth = {
        user: { id: "u1" },
        ownsWorkspace: false,
        isAuthLoading: true,
      };
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
        status: "succeeded",
        messages,
      });
    });

    it("holds the skeleton, drawing the composer rather than the read-only notice", () => {
      renderAgentSession();

      expect(
        within(
          screen.getByRole("status", { name: "Loading session" }),
        ).getByTestId("composer-skeleton"),
      ).toBeInTheDocument();
      expect(composer()).not.toBeInTheDocument();
      expect(screen.queryByText(/Read-only mode/)).not.toBeInTheDocument();
    });

    it("keeps the docked skeleton over messages that have already landed", () => {
      harness.turn.messages = messages;

      renderAgentSession();

      expect(loadingSkeleton()).not.toHaveClass("justify-center");
    });
  });

  it("renders a new Session's composer straight away", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    renderWithAgent("as");

    expect(loadingSkeleton()).not.toBeInTheDocument();
    expect(composer()).toBeInTheDocument();
  });

  it("shows the not-found page for a Session id with no Session and no Agent", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    renderAgentSession();

    expect(screen.getByText("Session not found")).toBeInTheDocument();
    expect(composer()).not.toBeInTheDocument();
  });
});

describe("Escape", () => {
  const pressEscape = (target: Element = document.body, init = {}) =>
    fireEvent.keyDown(target, { key: "Escape", ...init });

  const cancelPosts = (fetchMock: ReturnType<typeof stubAcceptedSave>) =>
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel"));

  it("stops a turn streaming in this tab", () => {
    const fetchMock = stubAcceptedSave();
    renderThrough("submitted", "streaming");

    pressEscape();

    expect(cancelPosts(fetchMock)).toHaveLength(1);
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("stops a run held elsewhere, as the stop button does", () => {
    const fetchMock = stubAcceptedSave();
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
    });
    renderAgentSession();
    expect(screen.getByPlaceholderText("Run in progress...")).toBeEnabled();

    pressEscape();

    expect(cancelPosts(fetchMock)).toHaveLength(1);
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("does nothing with no turn in flight", () => {
    const fetchMock = stubAcceptedSave();
    renderAgentSession();

    pressEscape();

    expect(cancelPosts(fetchMock)).toHaveLength(0);
    expect(harness.stop).not.toHaveBeenCalled();
  });

  it("yields to a handler that already claimed the press", () => {
    const fetchMock = stubAcceptedSave();
    renderThrough("submitted", "streaming");
    const claim = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener("keydown", claim, { capture: true });

    pressEscape();
    document.removeEventListener("keydown", claim, { capture: true });

    expect(cancelPosts(fetchMock)).toHaveLength(0);
    expect(harness.stop).not.toHaveBeenCalled();
  });

  it.each(["dialog", "alertdialog", "menu", "listbox"])(
    "yields to an open %s, which Escape closes",
    (role) => {
      const fetchMock = stubAcceptedSave();
      renderThrough("submitted", "streaming");
      const surface = document.createElement("div");
      surface.setAttribute("role", role);
      const inner = document.createElement("input");
      surface.append(inner);
      document.body.append(surface);

      pressEscape(inner);
      surface.remove();

      expect(cancelPosts(fetchMock)).toHaveLength(0);
      expect(harness.stop).not.toHaveBeenCalled();
    },
  );

  it("yields to an open message editor", () => {
    const fetchMock = stubAcceptedSave();
    harness.turn.messages = [message("u1", "q")];
    renderThrough("submitted", "streaming");
    fireEvent.click(screen.getByRole("button", { name: "Edit u1" }));

    pressEscape();

    expect(cancelPosts(fetchMock)).toHaveLength(0);
    expect(harness.stop).not.toHaveBeenCalled();
  });

  it("ignores a press made while composing IME input", () => {
    const fetchMock = stubAcceptedSave();
    renderThrough("submitted", "streaming");

    pressEscape(document.body, { isComposing: true });

    expect(cancelPosts(fetchMock)).toHaveLength(0);
  });

  it("sends one cancel while the key is held down", () => {
    const fetchMock = stubAcceptedSave();
    renderThrough("submitted", "streaming");

    pressEscape();
    pressEscape(document.body, { repeat: true });
    pressEscape(document.body, { repeat: true });

    expect(cancelPosts(fetchMock)).toHaveLength(1);
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("stops a turn while a tooltip is open", () => {
    const fetchMock = stubAcceptedSave();
    renderThrough("submitted", "streaming");
    fireEvent.click(
      screen.getByRole("button", { name: /^Files in this session/ }),
    );
    const close = screen.getByRole("button", { name: "Close files panel" });
    act(() => close.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Close files panel");

    pressEscape();

    expect(cancelPosts(fetchMock)).toHaveLength(1);
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("is named on the stop button only while a turn is in flight", () => {
    const view = renderAgentSession();
    expect(screen.getByTestId("submit")).not.toHaveAccessibleName("Stop (Esc)");

    harness.turn.status = "streaming";
    view.rerender(agentSessionView());

    expect(screen.getByTestId("submit")).toHaveAccessibleName("Stop (Esc)");
  });

  it("announces a stopped reply as stopped when it ends", () => {
    stubAcceptedSave();
    const view = renderThrough("submitted", "streaming");

    pressEscape();
    harness.turn.status = "ready";
    view.rerender(agentSessionView());

    expect(screen.getByText("Reply stopped.")).toBeInTheDocument();
    expect(screen.queryByText("Reply complete.")).not.toBeInTheDocument();
  });

  it("does not announce completion when a turn pauses for tool approval", () => {
    stubAcceptedSave();
    harness.turn.messages = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "danger",
            toolCallId: "c1",
            state: "approval-requested",
            input: {},
            approval: { id: "ap1" },
          },
        ],
      } as unknown as PlatypusUIMessage,
    ];
    renderThrough("submitted", "streaming", "ready");

    expect(screen.queryByText("Reply complete.")).not.toBeInTheDocument();
  });

  it("announces a reply cancelled from another tab as stopped", () => {
    stubAcceptedSave();
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "cancelled",
      messages: [],
    });
    const view = renderThrough("submitted", "streaming");
    harness.turn.status = "ready";
    view.rerender(agentSessionView());

    expect(screen.getByText("Reply stopped.")).toBeInTheDocument();
    expect(screen.queryByText("Reply complete.")).not.toBeInTheDocument();
  });
});

describe("Session files panel", () => {
  beforeEach(() => {
    stubWideViewport(true, true);
    layOutRow(1440);
  });

  function setAgentSessionArtifacts(value: unknown) {
    harness.data.set(
      "artifacts?sourceAgentSessionId=agent-session-1&limit=1",
      value,
    );
    harness.data.set(
      "artifacts?sourceAgentSessionId=agent-session-1&limit=100&offset=0",
      value,
    );
  }

  function agentSessionAt(workspaceId: string, agentSessionId: string) {
    return (
      <HeaderActionsProvider>
        <header data-testid="agent-session-top-bar">
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId={workspaceId}
          agentSessionId={agentSessionId}
        />
      </HeaderActionsProvider>
    );
  }

  function renderAgentSessionAt(workspaceId: string, agentSessionId: string) {
    return render(agentSessionAt(workspaceId, agentSessionId));
  }

  function userFileMessage(): PlatypusUIMessage {
    return {
      id: "u1",
      role: "user",
      parts: [
        {
          type: "file",
          filename: "spec.pdf",
          url: "https://files/spec.pdf",
          mediaType: "application/pdf",
        },
      ],
    } as unknown as PlatypusUIMessage;
  }

  function offeredMessage(): PlatypusUIMessage {
    return {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-fsDownload",
          toolCallId: "call-1",
          state: "output-available",
          input: { path: "/tmp/report.md" },
          output: { path: "/tmp/report.md", size: 200 },
        },
      ],
    } as unknown as PlatypusUIMessage;
  }

  it("counts the Artifacts totalCount plus the uploads and offered files", () => {
    harness.turn.messages = [userFileMessage(), offeredMessage()];
    setAgentSessionArtifacts({
      results: [],
      totalCount: 7,
    });
    renderAgentSession();

    const control = screen.getByRole("button", {
      name: /Files in this session, \d+ items/,
    });
    expect(control).toHaveTextContent("9");
    expect(control).toHaveAccessibleName("Files in this session, 9 items");
    act(() => control.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      /^Files in this session$/,
    );
  });

  it("holds the last count while the same Session reloads its files", () => {
    setAgentSessionArtifacts({ results: [], totalCount: 7 });
    const first = renderAgentSessionAt("ws1", AGENT_SESSION_ID);
    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session, 7 items",
      }),
    ).toBeInTheDocument();
    first.unmount();

    harness.data.set(
      "artifacts?sourceAgentSessionId=agent-session-1&limit=1",
      undefined,
    );
    renderAgentSessionAt("ws1", AGENT_SESSION_ID);

    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session, 7 items",
      }),
    ).toBeInTheDocument();
  });

  it("does not carry a Session's count into another Session while its count loads", () => {
    setAgentSessionArtifacts({ results: [], totalCount: 7 });
    const first = renderAgentSessionAt("ws1", AGENT_SESSION_ID);
    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session, 7 items",
      }),
    ).toBeInTheDocument();
    first.unmount();

    renderAgentSessionAt("ws1", "agent-session-2");

    const topBar = within(screen.getByTestId("agent-session-top-bar"));
    expect(
      topBar.getByRole("button", { name: "Files in this session" }),
    ).not.toHaveTextContent("7");
    expect(
      topBar.queryByRole("button", {
        name: "Files in this session, 0 items",
      }),
    ).not.toBeInTheDocument();
  });

  it("shows no count before the Session's files have loaded", () => {
    renderAgentSessionAt("ws1", "uncached-session");

    const topBar = within(screen.getByTestId("agent-session-top-bar"));
    expect(
      topBar.getByRole("button", { name: "Files in this session" }),
    ).not.toHaveTextContent("0");
    expect(
      topBar.queryByRole("button", {
        name: "Files in this session, 0 items",
      }),
    ).not.toBeInTheDocument();
  });

  it("does not carry another Workspace's count while its count loads", () => {
    setAgentSessionArtifacts({ results: [], totalCount: 7 });
    const view = renderAgentSessionAt("ws1", AGENT_SESSION_ID);
    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session, 7 items",
      }),
    ).toBeInTheDocument();

    view.rerender(agentSessionAt("ws2", "agent-session-2"));

    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session",
      }),
    ).toBeInTheDocument();
  });

  it.each([
    ["an empty Session", [] as PlatypusUIMessage[]],
    ["a Session with messages", [message("u1", "Hello")]],
  ])("puts the files button in the top bar for %s", (_, messages) => {
    harness.turn.messages = messages;
    setAgentSessionArtifacts({ results: [], totalCount: 0 });
    renderAgentSession();

    expect(
      within(screen.getByTestId("agent-session-top-bar")).getByRole("button", {
        name: "Files in this session, 0 items",
      }),
    ).toBeInTheDocument();
    for (const column of screen.getAllByTestId("agent-session-column")) {
      expect(
        within(column).queryByRole("button", {
          name: /Files in this session/,
        }),
      ).not.toBeInTheDocument();
    }
  });

  it("opens the panel for a Workspace member who is not the Owner", () => {
    harness.auth.ownsWorkspace = false;
    setAgentSessionArtifacts({
      results: [],
      totalCount: 0,
    });
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Files in this session" }),
    ).toBeInTheDocument();
  });

  it("opens the panel from the control and shows the empty state", () => {
    setAgentSessionArtifacts({
      results: [],
      totalCount: 0,
    });
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Files in this session" }),
    ).toBeInTheDocument();
    expect(screen.getByText("No files yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("fills the Session column while the files list is open, as it does for an Artifact", () => {
    harness.turn.messages = [message("u1", "Hello")];
    setAgentSessionArtifacts({ results: [], totalCount: 0 });
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    );

    const columns = screen.getAllByTestId("agent-session-column");
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(column).not.toHaveClass("max-w-4xl");
    }
  });

  it("opens an Artifact from the files list, and closing it closes the whole panel", () => {
    setAgentSessionArtifacts({
      results: [
        {
          id: "a1",
          workspaceId: "ws1",
          title: "Release notes",
          type: "markdown",
          latestVersion: 3,
          language: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      totalCount: 1,
    });
    harness.data.set("artifacts/a1", {
      artifact: { id: "a1", title: "Release notes", type: "markdown" },
      version: { version: 3, content: "# Notes" },
      scriptOrigins: [],
      storageBaseUrl: null,
    });
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(screen.getByText("Artifact panel a1 v3")).toBeInTheDocument();
    expect(window.location.search).toBe("?files=1&artifact=a1%3A3");
    expect(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    ).toHaveAttribute("aria-pressed", "false");

    expect(
      screen.queryByRole("button", { name: "Back to files" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Close artifact panel" }),
    );

    expect(window.location.search).toBe("");
    expect(
      screen.queryByRole("list", { name: "Made in this session" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the files panel open after a refresh, and closing it clears the parameter", () => {
    setAgentSessionArtifacts({
      results: [
        {
          id: "a1",
          workspaceId: "ws1",
          title: "Release notes",
          type: "markdown",
          latestVersion: 3,
          language: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      totalCount: 1,
    });
    window.history.replaceState(null, "", "?files=1");

    const first = renderAgentSession();
    expect(
      screen.getByRole("list", { name: "Made in this session" }),
    ).toBeInTheDocument();

    first.unmount();
    renderAgentSession();
    expect(
      screen.getByRole("list", { name: "Made in this session" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Files in this session, \d+ items/ }),
    );

    expect(window.location.search).toBe("");
  });

  it("returns to the files list from an open Artifact viewer, then closes the panel", async () => {
    setAgentSessionArtifacts({
      results: [
        {
          id: "a1",
          workspaceId: "ws1",
          title: "Release notes",
          type: "markdown",
          latestVersion: 3,
          language: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      totalCount: 1,
    });
    harness.data.set("artifacts/a1", {
      artifact: { id: "a1", title: "Release notes", type: "markdown" },
      version: { version: 3, content: "# Notes" },
      scriptOrigins: [],
      storageBaseUrl: null,
    });
    renderAgentSession();
    const paperclip = () =>
      screen.getByRole("button", { name: /Files in this session, \d+ items/ });

    fireEvent.click(paperclip());
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.getByText("Artifact panel a1 v3")).toBeInTheDocument();

    fireEvent.click(paperclip());

    expect(screen.queryByText("Artifact panel a1 v3")).not.toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: "Made in this session" }),
    ).toBeInTheDocument();

    fireEvent.click(paperclip());
    await waitFor(() =>
      expect(screen.queryByRole("complementary")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("list", { name: "Made in this session" }),
    ).not.toBeInTheDocument();
  });
});

describe("a detached Agent's Session", () => {
  const otherAgent = {
    id: "other",
    name: "Other",
    providerId: "p1",
    modelId: "m1",
    toolSetIds: [],
    skillIds: [],
  };
  const openAgentSession = (
    agents: unknown[],
    session: Record<string, unknown> = {},
  ) => {
    harness.data.set("/agents", { results: agents });
    harness.data.set("/agents?archived=true", {
      results: [{ id: "detached", name: "Shared One", reason: "detached" }],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "detached",
      readOnlyReason: "agent_detached",
      ...session,
    });
    return renderAgentSession();
  };

  it.each([
    ["another Agent is attached", [otherAgent]],
    ["it was the only Agent", []],
  ])("is read-only with no message box when %s", async (_, agents) => {
    openAgentSession(agents);

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("Detached")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This agent is no longer attached to this workspace. An organization admin must attach it again to continue this session.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  it("is read-only for Edit, Delete, Regenerate and Tool approvals", () => {
    const messages = [
      message("u1", "q"),
      message("a1", "a"),
      { ...message("u2", "q"), metadata: undefined },
    ];
    harness.turn.messages = messages;
    openAgentSession([otherAgent], { messages });

    expect(
      screen.queryByRole("button", { name: "Edit u1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete u1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Regenerate a1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve a1" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy u1" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("sends as before while the Session's Agent is available", async () => {
    openAgentSession([{ ...otherAgent, id: "detached" }], {
      readOnlyReason: undefined,
    });

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith(
        expect.anything(),
        turnOptions(expect.objectContaining({ agentId: "detached" })),
      ),
    );
  });

  it("chooses no Agent when none was opened, even with a remembered one in the browser", async () => {
    harness.data.set("/agents", { results: [otherAgent] });
    localStorage.setItem(
      "platypus:workspace:ws1:lastSelection",
      JSON.stringify({ value: { type: "agent", id: "detached" } }),
    );
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Keep me" } });

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "Please select an Agent to start the session",
      ),
    );
    expect(harness.toastError).toHaveBeenCalledTimes(1);
    expect(harness.sendMessage).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("Keep me");
  });
});

describe("an archived Agent's Session", () => {
  const renderArchived = (ownsWorkspace: boolean) => {
    Object.assign(harness.auth, {
      ownsWorkspace,
      actor: ownsWorkspace ? "workspace-owner" : "org-admin",
    });
    harness.data.set("/agents", { results: [] });
    harness.data.set("/agents?archived=true", {
      results: [{ id: "a1", name: "Retired", reason: "archived" }],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      agentId: "a1",
      readOnlyReason: "agent_archived",
    });
    return renderAgentSession();
  };

  it("shows the archived name and badge, the restore hint, and no New session for the Owner", () => {
    renderArchived(true);

    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This agent is archived. Restore it to continue this session.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New session" }),
    ).not.toBeInTheDocument();
  });

  it("shows a Trigger run's notice and keeps the Archived badge", () => {
    Object.assign(harness.auth, {
      ownsWorkspace: true,
      actor: "workspace-owner",
    });
    harness.data.set("/agents", { results: [] });
    harness.data.set("/agents?archived=true", {
      results: [{ id: "a1", name: "Retired", reason: "archived" }],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      agentId: "a1",
      readOnlyReason: "trigger_run",
    });
    renderAgentSession();

    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This session belongs to a Trigger run, so it can't be changed here.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/This agent is archived/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New session" }),
    ).not.toBeInTheDocument();
  });

  it("shows an Org Admin who cannot restore only the first sentence", () => {
    renderArchived(false);

    expect(screen.getByText("This agent is archived.")).toBeInTheDocument();
    expect(
      screen.queryByText(/Restore it to continue this session/),
    ).not.toBeInTheDocument();
  });
});

describe("a Trigger run's Session", () => {
  const TRIGGER_RUN_KEY = `http://test/organizations/org1/workspaces/ws1/trigger-runs/${AGENT_SESSION_ID}`;

  function runDetail(
    over: Partial<TriggerRunDetail> = {},
    events: RunEvent[] = [],
  ) {
    return {
      run: triggerRunDetail({
        id: AGENT_SESSION_ID,
        eventType: "card.created",
        ...over,
      }),
      events,
    };
  }

  function runEvent(over: Partial<RunEvent> & { id: string }): RunEvent {
    const startedAt = 1_767_258_000_000;
    return {
      runId: AGENT_SESSION_ID,
      parentEventId: null,
      seq: 0,
      type: "tool-call",
      toolName: "search",
      startedAt,
      durationMs: 250,
      status: "completed",
      error: null,
      modelSwitch: null,
      childrenTruncated: false,
      ...over,
    };
  }

  function triggerSession(
    messages: PlatypusUIMessage[],
    over: Record<string, unknown> = {},
  ) {
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
      readOnlyReason: "trigger_run",
      ...over,
    });
  }

  it("tells each message the Session's Agent, which a run's saved reply does not name", () => {
    triggerSession([message("u1", "q"), message("m1", "a")]);

    renderAgentSession();

    expect(lastAgentSessionMessageProps?.sessionAgentId).toBe("a1");
  });

  it("is read-only", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
      readOnlyReason: "trigger_run",
    });

    renderAgentSession();

    expect(
      screen.getByText(
        "This session belongs to a Trigger run, so it can't be changed here.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit u1" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy u1" })).toBeInTheDocument();
  });

  it("shows no Timeline button while a Session loads", () => {
    harness.responses.set(AGENT_SESSION_KEY, {
      data: undefined,
      isLoading: true,
      mutate: vi.fn(),
    });

    renderAgentSession();

    expect(
      screen.queryByRole("button", { name: "Timeline" }),
    ).not.toBeInTheDocument();
  });

  it("shows the run strip above the conversation and keeps the Session read-only", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    triggerSession(messages);
    harness.data.set(`/trigger-runs/${AGENT_SESSION_ID}`, runDetail());

    renderAgentSession();

    const strip = screen.getByRole("region", { name: "Trigger run" });
    expect(
      within(strip).getByRole("link", { name: "Nightly digest" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/triggers/trigger-1");
    expect(within(strip).getByText("Success")).toBeInTheDocument();
    expect(within(strip).getByText("Event: card.created")).toBeInTheDocument();
    expect(within(strip).getByText("Duration: 1m 30s")).toBeInTheDocument();
    expect(within(strip).getByText("2 steps")).toBeInTheDocument();
    expect(
      strip.compareDocumentPosition(
        screen.getByRole("button", { name: "Copy u1" }),
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "This session belongs to a Trigger run, so it can't be changed here.",
      ),
    ).toBeInTheDocument();
  });

  it("shows a successful run's unloaded Tool set warning without opening anything", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    triggerSession(messages);
    harness.data.set(
      `/trigger-runs/${AGENT_SESSION_ID}`,
      runDetail({
        status: "success",
        unloadedToolSets: [
          { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
        ],
      }),
    );

    renderAgentSession();

    const strip = screen.getByRole("region", { name: "Trigger run" });
    expect(within(strip).getByText("Success")).toBeInTheDocument();
    expect(
      within(strip).getByText("'Jira' loaded no tools: unreachable"),
    ).toBeInTheDocument();
  });

  it.each([
    ["their own", {}],
    [
      "a delegated",
      {
        readOnlyReason: "delegated_task",
        delegatedBy: {
          agentSessionId: "parent-1",
          agentId: "parent-agent",
          agentName: "Parent Agent",
          triggerRunId: null,
        },
      },
    ],
    ["an A2A", { readOnlyReason: "a2a_client", a2aClientName: "Client" }],
  ])("shows no strip and requests no run for %s Session", (_label, over) => {
    const messages = [message("u1", "q"), message("a1", "a")];
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
      ...over,
    });

    renderAgentSession();

    expect(
      screen.queryByRole("region", { name: "Trigger run" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Timeline" }),
    ).not.toBeInTheDocument();
    expect(
      harness.swrCalls.some((call) => call.key.includes("/trigger-runs/")),
    ).toBe(false);
  });

  it("ignores a timeline URL param on another Session", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
    });
    window.history.replaceState(null, "", "?timeline=1");

    renderAgentSession();

    expect(
      screen.queryByRole("button", { name: "Timeline" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Run timeline" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the conversation readable and retries when the run details fail", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    triggerSession(messages);
    const mutate = vi.fn();
    harness.responses.set(TRIGGER_RUN_KEY, {
      data: undefined,
      error: Object.assign(new Error("boom"), { status: 500 }),
      isLoading: false,
      mutate,
    });

    renderAgentSession();

    const strip = screen.getByRole("region", { name: "Trigger run" });
    expect(
      within(strip).getByText(/Failed to load run details/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy u1" })).toBeInTheDocument();
    fireEvent.click(within(strip).getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalledOnce();
  });

  const renderRun = (running: boolean, ownsWorkspace = true) => {
    Object.assign(harness.auth, {
      ownsWorkspace,
      actor: ownsWorkspace ? "workspace-owner" : "org-admin",
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: running ? "running" : "succeeded",
      messages: [],
      agentId: "a1",
      readOnlyReason: "trigger_run",
    });
    return renderAgentSession();
  };

  it.each(["button", "Escape"])(
    "stops a live run once from its %s",
    async (from) => {
      const { fetchMock, resolve } = stubPendingSave();
      renderRun(true);

      const stop = screen.getByRole("button", { name: "Stop" });
      const press = () =>
        from === "button"
          ? fireEvent.click(stop)
          : fireEvent.keyDown(document.body, { key: "Escape" });
      press();
      press();

      expect(stop).toBeDisabled();
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
      ).toHaveLength(1);
      expect(harness.stop).not.toHaveBeenCalled();
      resolve();
      await waitFor(() =>
        expect(harness.agentSessionMutate).toHaveBeenCalled(),
      );
    },
  );

  it.each([
    ["a finished run", false, true],
    ["an Org Admin", true, false],
  ])("offers no Stop for %s", (_label, running, ownsWorkspace) => {
    renderRun(running, ownsWorkspace);

    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("updates a live run's strip and conversation to the final status without a reload", () => {
    const messages = [message("u1", "q"), message("a1", "a")];
    const sessionResponse = {
      data: {
        status: "running",
        messages,
        agentId: "a1",
        readOnlyReason: "trigger_run",
      },
      isLoading: false,
      mutate: harness.agentSessionMutate,
    };
    const runMutate = vi.fn();
    const runResponse = {
      data: runDetail({ status: "running", completedAt: null, stats: null }),
      isLoading: false,
      mutate: runMutate,
    };
    harness.turn.messages = messages;
    harness.responses.set(AGENT_SESSION_KEY, sessionResponse);
    harness.responses.set(TRIGGER_RUN_KEY, runResponse);

    const view = renderAgentSession();
    const strip = () => screen.getByRole("region", { name: "Trigger run" });
    expect(within(strip()).getByText("Running")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy a1" })).toBeInTheDocument();

    const finalMessages = [...messages, message("a2", "final answer")];
    harness.turn.messages = finalMessages;
    sessionResponse.data = {
      status: "succeeded",
      messages: finalMessages,
      agentId: "a1",
      readOnlyReason: "trigger_run",
    };
    runResponse.data = runDetail({ status: "success" });
    view.rerender(agentSessionView());

    expect(within(strip()).getByText("Success")).toBeInTheDocument();
    expect(within(strip()).queryByText("Running")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy a2" })).toBeInTheDocument();
    expect(runMutate).toHaveBeenCalled();
  });

  describe("Timeline", () => {
    beforeEach(() => {
      stubWideViewport(true, true);
      layOutRow(1440);
    });

    it("opens and closes the run's timeline beside the conversation, keeping its state in the URL", async () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      triggerSession(messages);
      harness.data.set(
        `/trigger-runs/${AGENT_SESSION_ID}`,
        runDetail({}, [runEvent({ id: "a", toolName: "search" })]),
      );

      renderAgentSession();
      const button = screen.getByRole("button", { name: "Timeline" });
      expect(button).toHaveAttribute("aria-pressed", "false");

      fireEvent.click(button);

      expect(window.location.search).toBe("?timeline=1");
      expect(button).toHaveAttribute("aria-pressed", "true");
      const panel = screen.getByRole("region", { name: "Run timeline" });
      expect(panel).toBeInTheDocument();
      expect(within(panel).getByText("search")).toBeInTheDocument();
      expect(screen.getByRole("complementary")).toContainElement(panel);
      expect(
        screen.getByRole("button", { name: "Copy u1" }),
      ).toBeInTheDocument();

      fireEvent.click(button);

      expect(window.location.search).toBe("");
      expect(button).toHaveAttribute("aria-pressed", "false");
      await waitFor(() =>
        expect(
          screen.queryByRole("region", { name: "Run timeline" }),
        ).not.toBeInTheDocument(),
      );
    });

    it("reopens the timeline after a refresh and closes it from its own Close button", async () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      triggerSession(messages);
      harness.data.set(
        `/trigger-runs/${AGENT_SESSION_ID}`,
        runDetail({}, [runEvent({ id: "a", toolName: "search" })]),
      );
      window.history.replaceState(null, "", "?timeline=1");

      const first = renderAgentSession();
      expect(
        screen.getByRole("region", { name: "Run timeline" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Timeline" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      first.unmount();

      renderAgentSession();
      expect(
        screen.getByRole("region", { name: "Run timeline" }),
      ).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: "Close timeline panel" }),
      );
      expect(window.location.search).toBe("");
      await waitFor(() =>
        expect(
          screen.queryByRole("region", { name: "Run timeline" }),
        ).not.toBeInTheDocument(),
      );
    });

    it("replaces an open Files panel, and Files replaces the timeline", () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      triggerSession(messages);
      harness.data.set(
        `/trigger-runs/${AGENT_SESSION_ID}`,
        runDetail({}, [runEvent({ id: "a", toolName: "search" })]),
      );
      harness.data.set(
        "artifacts?sourceAgentSessionId=agent-session-1&limit=1",
        {
          results: [],
          totalCount: 0,
        },
      );
      harness.data.set(
        "artifacts?sourceAgentSessionId=agent-session-1&limit=100&offset=0",
        { results: [], totalCount: 0 },
      );

      renderAgentSession();
      fireEvent.click(
        screen.getByRole("button", { name: /Files in this session/ }),
      );
      expect(
        screen.getByRole("heading", { name: "Files in this session" }),
      ).toBeInTheDocument();
      expect(window.location.search).toBe("?files=1");

      fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
      expect(window.location.search).toBe("?timeline=1");
      expect(
        screen.getByRole("region", { name: "Run timeline" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Files in this session" }),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: /Files in this session/ }),
      );
      expect(window.location.search).toBe("?files=1");
      expect(
        screen.getByRole("heading", { name: "Files in this session" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Run timeline" }),
      ).not.toBeInTheDocument();
    });

    it("replaces an open Artifact panel", () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      triggerSession(messages);
      harness.data.set(
        `/trigger-runs/${AGENT_SESSION_ID}`,
        runDetail({}, [runEvent({ id: "a", toolName: "search" })]),
      );
      window.history.replaceState(null, "", "?artifact=artifact-1%3A1");

      renderAgentSession();
      expect(
        screen.getByText("Artifact panel artifact-1 v1"),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Timeline" }));

      expect(window.location.search).toBe("?timeline=1");
      expect(
        screen.getByRole("region", { name: "Run timeline" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Artifact panel artifact-1 v1"),
      ).not.toBeInTheDocument();
    });

    it("updates a live run's timeline from the strip's single run request", () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      const sessionResponse = {
        data: {
          status: "running",
          messages,
          agentId: "a1",
          readOnlyReason: "trigger_run",
        },
        isLoading: false,
        mutate: harness.agentSessionMutate,
      };
      const runResponse = {
        data: runDetail({ status: "running", completedAt: null, stats: null }, [
          runEvent({
            id: "a",
            toolName: "search",
            durationMs: null,
            status: "running",
          }),
        ]),
        isLoading: false,
        mutate: vi.fn(),
      };
      harness.turn.messages = messages;
      harness.responses.set(AGENT_SESSION_KEY, sessionResponse);
      harness.responses.set(TRIGGER_RUN_KEY, runResponse);

      const view = renderAgentSession();
      fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
      expect(screen.getByText("search")).toBeInTheDocument();

      const finalEvents = [
        runEvent({ id: "a", toolName: "search", durationMs: 400 }),
        runEvent({
          id: "b",
          seq: 1,
          type: "text",
          toolName: null,
          startedAt: 1_767_258_000_400,
          durationMs: 50,
        }),
      ];
      runResponse.data = runDetail({ status: "success" }, finalEvents);
      view.rerender(agentSessionView());

      expect(screen.getByText("Generating response...")).toBeInTheDocument();
      expect(screen.getByText("400ms")).toBeInTheDocument();
      const fetchers = new Set(
        harness.swrCalls
          .filter((call) => call.key === TRIGGER_RUN_KEY)
          .map((call) => call.fetcher),
      );
      expect(fetchers.size).toBe(1);
    });

    it("shows the timeline read failure with a retry while the conversation stays readable", () => {
      const messages = [message("u1", "q"), message("a1", "a")];
      triggerSession(messages);
      const mutate = vi.fn();
      harness.responses.set(TRIGGER_RUN_KEY, {
        data: undefined,
        error: Object.assign(new Error("boom"), { status: 500 }),
        isLoading: false,
        mutate,
      });
      window.history.replaceState(null, "", "?timeline=1");

      renderAgentSession();

      const panel = screen.getByRole("region", { name: "Run timeline" });
      expect(
        within(panel).getByText(/Failed to load run details/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Copy u1" }),
      ).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole("button", { name: "Retry" }));
      expect(mutate).toHaveBeenCalledOnce();
    });

    it.each(["?timeline=0", "?timeline=yes"])(
      "ignores %s as a timeline-open value",
      (search) => {
        const messages = [message("u1", "q"), message("a1", "a")];
        triggerSession(messages);
        harness.data.set(`/trigger-runs/${AGENT_SESSION_ID}`, runDetail());
        window.history.replaceState(null, "", search);

        renderAgentSession();

        expect(
          screen.queryByRole("region", { name: "Run timeline" }),
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: "Timeline" }),
        ).toHaveAttribute("aria-pressed", "false");
      },
    );
  });

  it("lets an Org Admin who does not own the Workspace see the strip and change nothing", () => {
    Object.assign(harness.auth, {
      ownsWorkspace: false,
      actor: "org-admin",
    });
    const messages = [message("u1", "q"), message("a1", "a")];
    triggerSession(messages);
    harness.data.set(`/trigger-runs/${AGENT_SESSION_ID}`, runDetail());

    renderAgentSession();

    const strip = screen.getByRole("region", { name: "Trigger run" });
    expect(within(strip).getByText("Nightly digest")).toBeInTheDocument();
    expect(within(strip).getByText("Success")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "This session belongs to a Trigger run, so it can't be changed here.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit u1" }),
    ).not.toBeInTheDocument();
  });
});

describe("a Session with no Agent", () => {
  it("is read-only and says why", () => {
    const messages = [message("u1", "hi")];
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: undefined,
    });

    renderAgentSession();

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.getByText(/This session has no Agent, so it can't be continued/),
    ).toBeInTheDocument();
  });
});

describe("a new Session with no Agents", () => {
  const AGENTS_KEY = "http://test/organizations/org1/workspaces/ws1/agents";

  function renderNewAgentSession() {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);
    harness.data.set("/agents", { results: [] });
    return render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        isNewSessionRoute
      />,
    );
  }

  it("links to the Agent form in place of the composer", () => {
    renderNewAgentSession();

    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create agent" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/create",
    );
    expect(
      screen.queryByRole("textbox", { name: "Message" }),
    ).not.toBeInTheDocument();
  });

  it("stays away when an Agent is available", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);
    harness.data.set("/agents", { results: searchAgents });

    renderWithAgent("as");

    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/^Message/)).toBeInTheDocument();
  });

  it("stays away while the Agents read is loading", () => {
    harness.responses.set(AGENTS_KEY, {
      data: undefined,
      isLoading: true,
      mutate: harness.agentsMutate,
    });
    renderNewAgentSession();

    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
  });

  it("stays away for a User who cannot create Agents", () => {
    harness.auth = {
      ...harness.auth,
      ownsWorkspace: false,
    };
    renderNewAgentSession();

    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
    expect(screen.getByText(/Read-only mode/)).toBeInTheDocument();
  });

  it("asks for a Provider first when there is none", () => {
    harness.data.set("/providers", { results: [] });
    renderNewAgentSession();

    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
  });
});

describe("Session addresses", () => {
  // why: the header names the Agent only when the sidebar doesn't
  beforeEach(() => {
    sidebar.open = false;
  });
  afterEach(() => {
    sidebar.open = true;
  });

  it("shows an existing Session and ignores an agentId parameter", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    window.history.replaceState(null, "", "?agentId=ap");

    render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId="ap"
        />
      </HeaderActionsProvider>,
    );

    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
    expect(screen.getByText("as")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("shows an existing Session even when agentId names no Agent", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });

    render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId="gone"
        />
      </HeaderActionsProvider>,
    );

    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
    expect(screen.getByText("as")).toBeInTheDocument();
  });

  it("shows an empty screen for a valid agentId when no Session exists", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as2"
      />,
    );

    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it.each([
    ["no Providers", { results: [] }, { results: searchAgents }],
    ["no Agents", { results: [searchProvider] }, { results: [] }],
  ])(
    "shows not-found for a missing Session with no agentId even with %s",
    (_, providers, agents) => {
      harness.data.set("/providers", providers);
      harness.data.set("/agents", agents);
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

      renderAgentSession();

      expect(screen.getByText("Session not found")).toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { name: "Message" }),
      ).not.toBeInTheDocument();
    },
  );

  it("shows not-found when no Session exists and agentId names no Agent", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="gone"
      />,
    );

    expect(screen.getByText("Session not found")).toBeInTheDocument();
    expect(
      screen.getByText("This session doesn't exist. It may have been deleted."),
    ).toBeInTheDocument();
  });

  it("offers no Agent picker in the composer", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Select Agent" }),
    ).not.toBeInTheDocument();
  });

  it("removes agentId from the address once the Session is stored", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);
    window.history.replaceState(null, "", "?agentId=as");
    const view = render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );
    expect(window.location.search).toBe("?agentId=as");

    harness.responses.set(AGENT_SESSION_KEY, {
      data: {
        id: AGENT_SESSION_ID,
        status: "succeeded",
        messages: [],
        agentId: "as",
      },
      isLoading: false,
      mutate: harness.agentSessionMutate,
    });
    view.rerender(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="as"
      />,
    );

    expect(window.location.search).toBe("");
  });

  it("shows not-found when a Session that was stored is later deleted", async () => {
    harness.data.set("/agents", { results: searchAgents });
    const response = (data: unknown) => ({
      data,
      isLoading: false,
      mutate: harness.agentSessionMutate,
    });
    harness.responses.set(AGENT_SESSION_KEY, response(null));
    const withHeader = () => (
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId="as"
        />
      </HeaderActionsProvider>
    );
    const view = render(withHeader());
    expect(screen.getByRole("textbox")).toBeInTheDocument();

    harness.responses.set(
      AGENT_SESSION_KEY,
      response({ status: "succeeded", messages: [], agentId: "as" }),
    );
    view.rerender(withHeader());
    expect(screen.getByText("as")).toBeInTheDocument();

    harness.responses.set(AGENT_SESSION_KEY, response(null));
    view.rerender(withHeader());

    expect(await screen.findByText("Session not found")).toBeInTheDocument();
  });

  it("shows the Agent's avatar and name in the header with the sidebar collapsed", () => {
    harness.data.set("/agents", { results: searchAgents });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });

    render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId="as"
        />
      </HeaderActionsProvider>,
    );

    expect(screen.getByText("as")).toBeInTheDocument();
  });
});

describe("the New session header action", () => {
  function renderWithHeader(initialAgentId?: string) {
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", { results: searchAgents });
    return render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId={initialAgentId}
        />
        <CommandMenu orgId="org1" workspaceId="ws1" />
      </HeaderActionsProvider>,
    );
  }

  const newSession = () =>
    screen.queryByRole("link", { name: "New session" }) ??
    screen.queryByRole("button", { name: "New session" });

  it("starts a recap of the Session being left without waiting", () => {
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      ownerId: "u1",
      memoryExtractionProviderId: "p-extract",
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];
    const fetchMock = stubAcceptedSave({ message: "Recap started" }, 202);
    renderWithHeader();

    fireEvent.click(newSession()!);

    expect(fetchMock).toHaveBeenCalledWith(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/recap`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        keepalive: true,
      }),
    );
  });

  it.each(["trigger_run", "delegated_task", "a2a_client"])(
    "links to an empty screen from a %s Session, without a recap of it",
    (readOnlyReason) => {
      harness.data.set("/workspaces/ws1", {
        id: "ws1",
        ownerId: "u1",
        memoryExtractionProviderId: "p-extract",
      });
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
        status: "succeeded",
        messages: [],
        agentId: "as",
        readOnlyReason,
      });
      harness.turn.messages = [message("u1", "Hello")];
      const fetchMock = stubAcceptedSave({ message: "Recap started" }, 202);
      renderWithHeader();

      const link = screen.getByRole("link", { name: "New session" });
      expect(link).toHaveAttribute(
        "href",
        "/org1/workspace/ws1/sessions?agentId=as",
      );
      fireEvent.click(link);

      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("is the command menu's default, so Enter leaves the Session as the button does", () => {
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      ownerId: "u1",
      memoryExtractionProviderId: "p-extract",
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];
    const fetchMock = stubAcceptedSave({ message: "Recap started" }, 202);
    renderWithHeader();
    const pressed = vi.fn((event: Event) => event.preventDefault());
    newSession()!.addEventListener("click", pressed);

    fireEvent.keyDown(document, { key: "k", metaKey: true });
    expect(screen.getByRole("option", { name: "New session" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });

    expect(pressed).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`/sessions/${AGENT_SESSION_ID}/recap`),
      expect.anything(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays the command menu's default on an empty Session, where Enter only closes the menu", async () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);
    renderWithHeader("as");
    const pressed = vi.fn();
    newSession()!.addEventListener("click", pressed);

    const composer = screen.getByRole("textbox");
    composer.focus();
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    expect(screen.getByRole("option", { name: "New session" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(pressed).not.toHaveBeenCalled();
    await waitFor(() => expect(composer).toHaveFocus());
  });

  it("does not start a recap when Memory is off", () => {
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      ownerId: "u1",
      memoryExtractionProviderId: null,
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];
    const fetchMock = stubAcceptedSave({ message: "Recap started" }, 202);
    renderWithHeader();

    fireEvent.click(newSession()!);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows nothing when starting the recap fails", async () => {
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      ownerId: "u1",
      memoryExtractionProviderId: "p-extract",
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    renderWithHeader();

    fireEvent.click(newSession()!);

    expect(harness.toastError).not.toHaveBeenCalled();
    expect(harness.toastInfo).not.toHaveBeenCalled();
  });

  it("links to an empty screen for the Session's Agent when it has messages", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];

    renderWithHeader();

    expect(screen.getByRole("link", { name: "New session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions?agentId=as",
    );
  });

  it("is disabled while the screen has no messages", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, null);

    renderWithHeader("as");

    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  it("stays enabled while a reply is running", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello"), message("a1", "Working")];
    harness.turn.status = "streaming";

    renderWithHeader();

    expect(screen.getByRole("link", { name: "New session" })).toBeEnabled();
  });

  it("is hidden from anyone but the Workspace Owner", () => {
    harness.auth = { ...harness.auth, ownsWorkspace: false };
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];

    renderWithHeader();

    expect(newSession()).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    expect(screen.getByRole("option", { name: "Home" })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "New session" }),
    ).not.toBeInTheDocument();
  });

  it("is hidden when the Session's Agent is detached", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "detached",
      readOnlyReason: "agent_detached",
    });
    harness.turn.messages = [message("u1", "Hello")];

    renderWithHeader();

    expect(newSession()).not.toBeInTheDocument();
  });

  it("opens an empty screen for the same Agent without storing anything", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    harness.turn.messages = [message("u1", "Hello")];
    const first = renderWithHeader();
    const href = screen
      .getByRole("link", { name: "New session" })
      .getAttribute("href")!;
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/org1/workspace/ws1/sessions");
    const nextAgentId = url.searchParams.get("agentId");
    expect(nextAgentId).toBe("as");
    first.unmount();

    harness.turn.messages = [];
    harness.sendMessage.mockClear();
    harness.agentSessionMutate.mockClear();
    harness.cacheMutate.mockClear();
    const nextId = "new-session-2";
    harness.data.set(`/sessions/${nextId}`, null);
    render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={nextId}
          initialAgentId={nextAgentId ?? undefined}
        />
      </HeaderActionsProvider>,
    );

    expect(
      screen.getByRole("heading", { name: "New session" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(harness.sendMessage).not.toHaveBeenCalled();
    expect(harness.agentSessionMutate).not.toHaveBeenCalled();
    expect(harness.cacheMutate).not.toHaveBeenCalled();
  });
});

describe("the Session header", () => {
  function renderHeaderWith(agent: Record<string, unknown>) {
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", { results: [agent] });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    return render(
      <HeaderActionsProvider>
        <header>
          <HeaderActionsSlot side="start" />
          <HeaderActionsSlot />
        </header>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
        />
      </HeaderActionsProvider>,
    );
  }

  function renderAgentNamed() {
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", {
      results: [{ ...agentOn("as", "ps", "ms"), name: "Scout" }],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    return renderAgentSession();
  }

  function agentNameWith(
    sidebarState: Partial<typeof sidebar>,
    over: Record<string, unknown> = {},
  ) {
    Object.assign(sidebar, sidebarState);
    renderHeaderWith({ ...agentOn("as", "ps", "ms"), name: "Scout", ...over });
    Object.assign(sidebar, { open: true, isMobile: false });
    return screen.getByTestId("header-agent");
  }

  it("leaves out the Agent's name while the open sidebar shows it", () => {
    expect(agentNameWith({})).toHaveClass("hidden");
  });

  it.each([
    ["with the sidebar collapsed", { open: false }, {}],
    ["on a phone", { isMobile: true }, {}],
    ["when it is hidden", {}, { isHidden: true }],
  ])("names the Agent %s", (_, sidebarState, over) => {
    const name = agentNameWith(sidebarState, over);
    expect(name).toHaveTextContent("Scout");
    expect(name).not.toHaveClass("hidden");
  });

  it("names the Agent being opened, not the one being left", () => {
    sidebar.isMobile = true;
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", {
      results: [
        { ...agentOn("as", "ps", "ms"), name: "Scout" },
        { ...agentOn("a2", "ps", "ms"), name: "Writer" },
      ],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "as",
    });
    render(
      <OpenAgentContext value={{ openAgent: vi.fn(), openingAgentId: "a2" }}>
        <HeaderActionsProvider>
          <HeaderActionsSlot side="start" />
          <AgentSessionView
            orgId="org1"
            workspaceId="ws1"
            agentSessionId={AGENT_SESSION_ID}
          />
        </HeaderActionsProvider>
      </OpenAgentContext>,
    );
    sidebar.isMobile = false;

    expect(screen.getByTestId("header-agent")).toHaveTextContent("Writer");
  });

  it("fades the Agent's name in as the sidebar collapses, not when it was already collapsed", () => {
    sidebar.open = false;
    const { unmount } = renderAgentNamed();
    expect(screen.getByTestId("header-agent")).not.toHaveClass(
      "starting:opacity-0",
    );
    unmount();

    sidebar.open = true;
    const { rerender } = renderAgentNamed();
    expect(screen.getByTestId("header-agent")).toHaveClass("hidden");
    sidebar.open = false;
    rerender(agentSessionView());
    sidebar.open = true;

    expect(screen.getByTestId("header-agent")).toHaveClass(
      "starting:opacity-0",
    );
  });

  it("shows one tray at a time, and closes Sessions from its own button", () => {
    stubWideViewport(true, true);
    layOutRow(1440);
    renderHeaderWith(agentOn("as", "ps", "ms"));
    const sessions = () =>
      screen.getByRole("button", { name: /^Sessions with this agent/ });
    const files = () =>
      screen.getByRole("button", { name: /^Files in this session/ });

    fireEvent.click(files());
    fireEvent.click(sessions());
    expect(window.location.search).toBe("?sessions=as");
    expect(sessions()).toHaveAttribute("aria-pressed", "true");
    expect(files()).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("region", { name: "Agent sessions" }),
    ).toBeInTheDocument();

    fireEvent.click(files());
    expect(window.location.search).toBe("?files=1");

    fireEvent.click(sessions());
    fireEvent.click(sessions());
    expect(window.location.search).toBe("");
  });

  it("keeps the Sessions tray on screen while the Session loads", () => {
    window.history.replaceState(null, "", "?sessions=as");
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", { results: [] });
    harness.responses.set(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}`,
      { data: undefined, isLoading: true, mutate: vi.fn() },
    );
    renderAgentSession();

    expect(screen.getByLabelText("Loading session")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Agent sessions" }),
    ).toBeInTheDocument();
  });

  it("keeps the Files panel on screen while the Session loads", () => {
    window.history.replaceState(null, "", "?files=1");
    harness.data.set("/providers", { results: [searchProvider] });
    harness.data.set("/agents", { results: [] });
    harness.responses.set(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}`,
      { data: undefined, isLoading: true, mutate: vi.fn() },
    );
    renderAgentSession();

    expect(screen.getByLabelText("Loading session")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Files in this session" }),
    ).toBeInTheDocument();
  });
});

describe("Memory off note in a new Session", () => {
  const noticeText =
    "Memory is off in this workspace, so agents don't remember past sessions.";

  function renderWithWorkspace({
    workspace = {},
    messages = [],
    auth = {},
  }: {
    workspace?: Record<string, unknown>;
    messages?: PlatypusUIMessage[];
    auth?: Record<string, unknown>;
  } = {}) {
    harness.auth = { ...harness.auth, ...auth };
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      organizationId: "org1",
      ownerId: "u1",
      name: "Research",
      memoryExtractionProviderId: null,
      memoryNoteDismissed: false,
      ...workspace,
    });
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
    });
    return renderAgentSession();
  }

  it("shows above the composer in a Session with no messages", () => {
    renderWithWorkspace();

    expect(screen.getByText(noticeText)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Turn on" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/settings",
    );
  });

  it("hides once the Session has a message", () => {
    renderWithWorkspace({ messages: [message("u1", "Hello")] });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("hides while the Workspace is still loading", () => {
    harness.turn.messages = [];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [],
      agentId: "a1",
    });
    renderAgentSession();

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("shows to an Org Admin", () => {
    renderWithWorkspace({
      auth: { ownsWorkspace: false, actor: "org-admin" },
    });

    expect(screen.getByText(noticeText)).toBeInTheDocument();
  });

  it("hides from a plain Org member", () => {
    renderWithWorkspace({
      auth: { ownsWorkspace: false, actor: "org-member" },
    });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });
});

describe("suggesting a new Session on return to a long one", () => {
  const HOUR_MS = 60 * 60 * 1000;
  const noticeText = /This is a long session, and continuing resends all of it/;

  const longMessages = (inputTokens = 500): PlatypusUIMessage[] => [
    message("u1", "Hello"),
    {
      ...message("a1", "Reply"),
      metadata: { contextOccupancy: { inputTokens, outputTokens: 0 } },
    },
  ];

  function renderLongSession({
    ageMs = HOUR_MS,
    messages = longMessages(),
    session = {},
    ownsWorkspace = true,
  }: {
    ageMs?: number;
    messages?: PlatypusUIMessage[];
    session?: Record<string, unknown>;
    ownsWorkspace?: boolean;
  } = {}) {
    harness.auth = { ...harness.auth, ownsWorkspace };
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
      lastActiveAt: new Date(Date.now() - ageMs).toISOString(),
      ...session,
    });
    return renderAgentSession();
  }

  const noticeLink = () => {
    const notice = screen
      .getAllByRole("status")
      .find((status) => within(status).queryByText(noticeText));
    expect(notice).toBeDefined();
    return within(notice!).getByRole("link", { name: "New session" });
  };

  it("shows at 60 minutes and links to a new Session for the same Agent", () => {
    renderLongSession();

    expect(screen.getByText(noticeText)).toBeInTheDocument();
    expect(noticeLink()).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions?agentId=a1",
    );
  });

  it("keeps an open Sessions tray when its New session link is followed", () => {
    stubWideViewport(true, true);
    layOutRow(1440);
    try {
      window.history.replaceState(null, "", "?sessions=a1");
      renderLongSession();

      expect(noticeLink()).toHaveAttribute(
        "href",
        "/org1/workspace/ws1/sessions?agentId=a1&sessions=a1",
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("starts a recap of the long Session when its New session link is clicked", () => {
    harness.data.set("/workspaces/ws1", {
      id: "ws1",
      ownerId: "u1",
      memoryExtractionProviderId: "p-extract",
    });
    renderLongSession();
    const fetchMock = stubAcceptedSave({ message: "Recap started" }, 202);

    fireEvent.click(noticeLink());

    expect(fetchMock).toHaveBeenCalledWith(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/recap`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        keepalive: true,
      }),
    );
  });

  it("does not show at 59 minutes", () => {
    renderLongSession({ ageMs: HOUR_MS - 60_000 });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("does not show in a short Session", () => {
    renderLongSession({ messages: longMessages(499) });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("does not show while the Session is running", () => {
    renderLongSession({ session: { status: "running" } });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("does not show in a read-only Session", () => {
    renderLongSession({
      session: { readOnlyReason: "a2a_client", a2aClientName: "Hermes" },
    });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("does not show in an empty Session", () => {
    renderLongSession({ messages: [] });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("does not show for an Org Admin", () => {
    renderLongSession({ ownsWorkspace: false });

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("goes as soon as a message is sent, with no extra step", async () => {
    renderLongSession();
    expect(screen.getByText(noticeText)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() => expect(harness.sendMessage).toHaveBeenCalled());
    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("stays hidden after a regenerated reply ends before lastActiveAt refreshes", () => {
    const view = renderLongSession();
    expect(screen.getByText(noticeText)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Regenerate a1" }));
    expect(harness.regenerate).toHaveBeenCalled();

    harness.turn.status = "streaming";
    view.rerender(agentSessionView());
    harness.turn.status = "ready";
    view.rerender(agentSessionView());

    expect(screen.queryByText(noticeText)).not.toBeInTheDocument();
  });

  it("checks again when the tab becomes visible, without a timer", () => {
    vi.useFakeTimers({ now: new Date("2026-03-10T12:00:00Z") });
    try {
      const messages = longMessages();
      harness.turn.messages = messages;
      harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
        status: "succeeded",
        messages,
        agentId: "a1",
        lastActiveAt: new Date("2026-03-10T11:01:00Z").toISOString(),
      });
      renderAgentSession();
      expect(screen.queryByText(noticeText)).not.toBeInTheDocument();

      vi.setSystemTime(new Date("2026-03-10T12:01:00Z"));
      expect(screen.queryByText(noticeText)).not.toBeInTheDocument();

      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(screen.getByText(noticeText)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens an empty screen for the same Agent and leaves the old Session unchanged", () => {
    const first = renderLongSession();
    const href = noticeLink().getAttribute("href")!;
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/org1/workspace/ws1/sessions");
    const nextAgentId = url.searchParams.get("agentId");
    expect(nextAgentId).toBe("a1");
    first.unmount();

    harness.turn.messages = [];
    harness.sendMessage.mockClear();
    harness.agentSessionMutate.mockClear();
    harness.cacheMutate.mockClear();
    const nextId = "new-session-2";
    harness.data.set(`/sessions/${nextId}`, null);
    render(
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={nextId}
        initialAgentId={nextAgentId ?? undefined}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "New session" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(harness.sendMessage).not.toHaveBeenCalled();
    expect(harness.agentSessionMutate).not.toHaveBeenCalled();
    expect(harness.cacheMutate).not.toHaveBeenCalled();
  });
});

describe("the delegated Session list", () => {
  const LIST_SUFFIX = "sessions?parentAgentSessionId=agent-session-1&limit=100";
  const LIST_KEY = `http://test/organizations/org1/workspaces/ws1/${LIST_SUFFIX}`;

  const delegatedMessage = (
    id: string,
    toolCallId: string,
    sessionId: string,
  ) =>
    ({
      id,
      role: "assistant",
      metadata: { delegatedSessions: { [toolCallId]: sessionId } },
      parts: [
        {
          type: "tool-delegate",
          toolCallId,
          state: "output-available",
          input: { subAgent: "Research Bot", task: "Find it" },
          output: { entries: [], text: "Found it." },
        },
      ],
    }) as unknown as PlatypusUIMessage;

  const listCalls = () =>
    harness.swrCalls.filter((call) =>
      String(call.key).includes("parentAgentSessionId"),
    );

  it("keeps the running tasks line when the delegating reply leaves the Active path", () => {
    harness.turn.messages = [
      message("u1", "edited away"),
      message("a1", "a reply with no delegations on this path"),
    ];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: harness.turn.messages,
      agentId: "a1",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [
        {
          id: "orphan-task",
          status: "running",
          agentId: "a1",
          labelText: "Still working after the edit",
        },
      ],
      totalCount: 1,
    });

    renderAgentSession();

    expect(screen.getByText("1 task running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1 task running/ }));
    expect(
      screen.getByText("Still working after the edit"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop Agent" }),
    ).toBeInTheDocument();
  });

  it("makes one request for a parent Session with several delegated rows", () => {
    harness.turn.messages = [
      delegatedMessage("a1", "call-1", "s1"),
      delegatedMessage("a2", "call-1", "s2"),
    ];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: harness.turn.messages,
      agentId: "a1",
    });

    renderAgentSession();

    expect(new Set(listCalls().map((call) => call.key))).toEqual(
      new Set([LIST_KEY]),
    );
  });

  it("passes the complete list's ids to the rows", () => {
    harness.turn.messages = [delegatedMessage("a1", "call-1", "s1")];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: harness.turn.messages,
      agentId: "a1",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "s1" }, { id: "s2" }],
      totalCount: 2,
    });

    renderAgentSession();

    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toEqual(
      new Set(["s1", "s2"]),
    );
  });

  it("passes no deleted-Session check until the list holds every result", () => {
    harness.turn.messages = [delegatedMessage("a1", "call-1", "s1")];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: harness.turn.messages,
      agentId: "a1",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "s1" }],
      totalCount: 2,
    });

    renderAgentSession();

    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toBeUndefined();
  });

  it("passes the same Set to rows when a poll returns the same ids with different statuses", () => {
    const delegated = delegatedMessage("a1", "call-1", "s1");
    harness.turn.messages = [delegated];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [delegated],
      agentId: "a1",
    });
    harness.responses.set(LIST_KEY, {
      data: {
        results: [
          { id: "s1", status: "running" },
          { id: "s2", status: "running" },
        ],
        totalCount: 2,
      },
      isLoading: false,
      mutate: harness.delegatedSessionsMutate,
    });

    const view = renderAgentSession();
    const first = lastAgentSessionMessageProps?.delegatedSessionIds;
    expect(first).toEqual(new Set(["s1", "s2"]));

    harness.responses.set(LIST_KEY, {
      data: {
        results: [
          { id: "s1", status: "succeeded" },
          { id: "s2", status: "running" },
        ],
        totalCount: 2,
      },
      isLoading: false,
      mutate: harness.delegatedSessionsMutate,
    });
    view.rerender(agentSessionView());

    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toBe(first);
  });

  it("keeps the last message's link while a Turn runs even when the complete list lacks its new id", () => {
    const delegated = delegatedMessage("a1", "call-1", "new-session");
    harness.turn.messages = [message("u1", "q"), delegated];
    harness.turn.status = "streaming";
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: harness.turn.messages,
      agentId: "a1",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "older-session" }],
      totalCount: 1,
    });

    renderAgentSession();

    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toBeUndefined();
  });

  it("keeps the last message's link after the Turn ends until the refresh finishes", async () => {
    const delegated = delegatedMessage("a1", "call-1", "new-session");
    harness.turn.messages = [delegated];
    harness.turn.status = "streaming";
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "running",
      messages: [delegated],
      agentId: "a1",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "older-session" }],
      totalCount: 1,
    });
    const refresh = Promise.withResolvers<void>();
    harness.delegatedSessionsMutate.mockReturnValue(refresh.promise);

    const view = renderAgentSession();
    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toBeUndefined();

    harness.turn.status = "ready";
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages: [delegated],
      agentId: "a1",
    });
    harness.responses.delete(AGENT_SESSION_KEY);
    view.rerender(agentSessionView());

    await waitFor(() =>
      expect(harness.delegatedSessionsMutate).toHaveBeenCalledTimes(1),
    );
    expect(lastAgentSessionMessageProps?.delegatedSessionIds).toBeUndefined();

    refresh.resolve();
    await waitFor(() => {
      const ids = lastAgentSessionMessageProps?.delegatedSessionIds;
      expect(ids).toBeDefined();
      expect(ids?.has("new-session")).toBe(false);
    });
  });
});

it("shows the limit line above the message box while automatic replies are paused", () => {
  harness.turn.messages = [message("u1", "Earlier")];
  harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
    status: "succeeded",
    messages: [message("u1", "Earlier"), message("a1", "Reply")],
    agentId: "a1",
    automaticRepliesPaused: "limit",
  });

  renderAgentSession();

  expect(
    screen.getByText(
      "Task results are waiting. This Agent has reached its limit for automatic replies and will read them with your next message.",
    ),
  ).toBeInTheDocument();
});

it("shows the stopped line above the message box after Stop", () => {
  harness.turn.messages = [message("u1", "Earlier")];
  harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
    status: "cancelled",
    messages: [message("u1", "Earlier"), message("a1", "Reply")],
    agentId: "a1",
    automaticRepliesPaused: "stopped",
  });

  renderAgentSession();

  expect(
    screen.getByText(
      "Task results are waiting. The Agent will read them with your next message.",
    ),
  ).toBeInTheDocument();
});

it.each([
  { status: "failed", shown: true },
  { status: "succeeded", shown: false },
  { status: "running", shown: false },
])(
  "says the last reply failed only once it has: $status",
  ({ status, shown }) => {
    harness.turn.messages = [message("u1", "Earlier")];
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status,
      messages: [message("u1", "Earlier")],
      agentId: "a1",
    });

    renderAgentSession();

    expect(screen.queryAllByText(/The last reply failed/)).toHaveLength(
      shown ? 1 : 0,
    );
  },
);

describe("background tasks in the Session", () => {
  const LIST_SUFFIX = "sessions?parentAgentSessionId=agent-session-1&limit=100";
  const RUNNING_SUFFIX =
    "sessions?parentAgentSessionId=agent-session-1&status=running&limit=100";

  const delegatedMessage = (
    id: string,
    toolCallId: string,
    sessionId: string,
    task = "Find the release date",
  ) =>
    ({
      id,
      role: "assistant",
      metadata: { delegatedSessions: { [toolCallId]: sessionId } },
      parts: [
        {
          type: "tool-delegate",
          toolCallId,
          state: "output-available",
          input: { subAgent: "Research Bot", task },
          output: { entries: [], started: true },
        },
      ],
    }) as unknown as PlatypusUIMessage;

  const sessionWith = (messages: PlatypusUIMessage[]) =>
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
    });

  it("offers one retry when waiting messages and running tasks both fail to load", () => {
    const failed = (mutate: () => void) => ({
      data: undefined,
      error: new Error("503"),
      isLoading: false,
      mutate,
    });
    harness.responses.set(
      `${AGENT_SESSION_KEY}/inbox`,
      failed(harness.inboxMutate),
    );
    harness.responses.set(
      `http://test/organizations/org1/workspaces/ws1/${LIST_SUFFIX}`,
      failed(harness.delegatedSessionsMutate),
    );
    const messages = [message("a1", "Hello")];
    harness.turn.messages = messages;
    sessionWith(messages);
    renderAgentSession();

    expect(
      screen.getByText(/Failed to load waiting messages and running tasks/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(harness.inboxMutate).toHaveBeenCalled();
    expect(harness.delegatedSessionsMutate).toHaveBeenCalled();
  });

  it("shows the running tasks line above the waiting list and message box", () => {
    const messages = [
      delegatedMessage("a1", "call-1", "s1", "Find the release date"),
      delegatedMessage("a2", "call-2", "s2", "Draft the release note"),
    ];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [
        { id: "s1", status: "running", agentId: "a1" },
        { id: "s2", status: "running", agentId: "a1" },
      ],
      totalCount: 2,
    });

    renderAgentSession();

    expect(screen.getByText("2 tasks running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));
    expect(screen.getByText("Find the release date")).toBeInTheDocument();
    expect(screen.getByText("Draft the release note")).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("link", { name: "Open session" })
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/org1/workspace/ws1/sessions/s1",
      "/org1/workspace/ws1/sessions/s2",
    ]);
  });

  it("shows the running tasks line to an Org Admin without Stop", () => {
    harness.auth.ownsWorkspace = false;
    const messages = [
      delegatedMessage("a1", "call-1", "s1"),
      delegatedMessage("a2", "call-2", "s2"),
    ];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [
        { id: "s1", status: "running", agentId: "a1" },
        { id: "s2", status: "running", agentId: "a1" },
      ],
      totalCount: 2,
    });

    renderAgentSession();

    expect(
      screen.queryByRole("button", { name: "Stop all tasks" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));

    expect(screen.getAllByRole("link", { name: "Open session" })).toHaveLength(
      2,
    );
    expect(
      screen.queryByRole("button", { name: "Stop Agent" }),
    ).not.toBeInTheDocument();
  });

  it("hides Stop all tasks in a Trigger run", () => {
    const messages = [
      delegatedMessage("a1", "call-1", "s1"),
      delegatedMessage("a2", "call-2", "s2"),
    ];
    harness.turn.messages = messages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status: "succeeded",
      messages,
      agentId: "a1",
      readOnlyReason: "trigger_run",
    });
    harness.data.set(LIST_SUFFIX, {
      results: [
        { id: "s1", status: "running", agentId: "a1" },
        { id: "s2", status: "running", agentId: "a1" },
      ],
      totalCount: 2,
    });

    renderAgentSession();

    expect(screen.getByText("2 tasks running")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop all tasks" }),
    ).not.toBeInTheDocument();
  });

  it("stops one task from the list and leaves the other running", async () => {
    const { fetchMock } = stubPendingSave({
      message: "Cancellation requested",
    });
    const messages = [
      delegatedMessage("a1", "call-1", "s1"),
      delegatedMessage("a2", "call-2", "s2"),
    ];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [
        { id: "s1", status: "running", agentId: "a1" },
        { id: "s2", status: "running", agentId: "a1" },
      ],
      totalCount: 2,
    });

    renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));
    const stops = screen.getAllByRole("button", { name: "Stop Agent" });
    fireEvent.click(stops[0]);

    expect(stops[0]).toBeDisabled();
    expect(stops[1]).toBeEnabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/s1/cancel",
    );
  });

  it("lists the request being worked on when one Session has had several", async () => {
    const { fetchMock } = stubPendingSave({
      message: "Cancellation requested",
    });
    const delegation = (id: string, toolCallId: string, task: string) => {
      const row = delegatedMessage(id, toolCallId, "s1");
      return {
        ...row,
        parts: [
          {
            type: "tool-delegate",
            toolCallId,
            state: "output-available",
            input: { subAgent: "Research Bot", task },
            output: {
              entries: [],
              started: true,
              turnId: `turn-${toolCallId}`,
            },
          },
        ],
      } as unknown as PlatypusUIMessage;
    };
    const messages = [
      delegation("a1", "call-1", "Find hotels"),
      delegation("a2", "call-2", "Check the parking"),
    ];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [
        {
          id: "s1",
          status: "running",
          labelText: "Find hotels",
          requests: [
            {
              turnId: "turn-call-1",
              toolCallId: "call-1",
              status: "succeeded",
            },
            { turnId: "turn-call-2", toolCallId: "call-2", status: "running" },
          ],
        },
      ],
      totalCount: 1,
    });

    renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: /1 task running/ }));
    const line = within(screen.getByTestId("running-tasks"));
    expect(line.getByText("Check the parking")).toBeInTheDocument();
    expect(line.queryByText("Find hotels")).not.toBeInTheDocument();
    expect(line.getByRole("link", { name: "Open session" })).toHaveAttribute(
      "href",
      expect.stringContaining("/s1"),
    );
    fireEvent.click(line.getByRole("button", { name: "Stop Research Bot" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/sessions/s1/cancel");
  });

  it("names the request being worked on even when the reply that sent it is out of sight", () => {
    const messages = [delegatedMessage("a1", "call-1", "s1")];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [
        {
          id: "s1",
          status: "running",
          labelText: "Find hotels",
          requests: [
            { turnId: "t1", toolCallId: "call-1", status: "succeeded" },
            {
              turnId: "t2",
              toolCallId: "call-2",
              status: "running",
              task: "Check the parking",
            },
          ],
        },
      ],
      totalCount: 1,
    });

    renderAgentSession();
    fireEvent.click(screen.getByRole("button", { name: /1 task running/ }));
    const line = within(screen.getByTestId("running-tasks"));
    expect(line.getByText("Check the parking")).toBeInTheDocument();
    expect(line.queryByText("Find hotels")).not.toBeInTheDocument();
  });

  it("reads the tasks again when a later request goes to a Session it already knows", () => {
    const first = delegatedMessage("a1", "call-1", "s1");
    harness.turn.messages = [first];
    sessionWith([first]);
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "s1", status: "succeeded" }],
      totalCount: 1,
    });
    const view = renderAgentSession();
    harness.delegatedSessionsMutate.mockClear();

    harness.turn.messages = [first, delegatedMessage("a2", "call-2", "s1")];
    view.rerender(agentSessionView());

    expect(harness.delegatedSessionsMutate).toHaveBeenCalled();
  });

  it("asks for running tasks with the status filter when there are more than 100", () => {
    const messages = [delegatedMessage("a1", "call-1", "s1")];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: Array.from({ length: 100 }, (_, index) => ({
        id: `old-${index}`,
        status: "succeeded",
        agentId: "a1",
      })),
      totalCount: 101,
    });
    harness.data.set(RUNNING_SUFFIX, {
      results: [
        {
          id: "far-running",
          status: "running",
          agentId: "a1",
          labelText: "A long running task",
        },
      ],
      totalCount: 1,
    });

    renderAgentSession();

    expect(
      harness.swrCalls.some((call) =>
        String(call.key).includes("status=running"),
      ),
    ).toBe(true);
    expect(screen.getByText("1 task running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1 task running/ }));
    expect(screen.getByText("A long running task")).toBeInTheDocument();
  });

  it("keeps waitingResultIds and delegatedSessions stable while a reply streams", () => {
    const first = delegatedMessage("a1", "call-1", "s1");
    const streaming = message("a2", "an answer");
    harness.turn.messages = [first, streaming];
    sessionWith([first, streaming]);
    const listKey = `http://test/organizations/org1/workspaces/ws1/${LIST_SUFFIX}`;
    const listResponse = () => ({
      data: {
        results: [{ id: "s1", status: "running", agentId: "a1" }],
        totalCount: 1,
      },
      isLoading: false,
      mutate: harness.delegatedSessionsMutate,
    });
    harness.responses.set(listKey, listResponse());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [
        {
          id: "task_result_s1",
          agentSessionId: AGENT_SESSION_ID,
          position: 1,
          kind: "task_result",
          delivery: null,
          parts: [{ type: "text", text: "Task result body" }],
          state: "waiting",
          taskAgentSessionId: "s1",
          taskOutcome: "succeeded",
          taskTurnId: null,
          taskRequests: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    const view = renderAgentSession();
    const firstWaiting = lastAgentSessionMessageProps?.waitingResultIds;
    const firstStatuses = lastAgentSessionMessageProps?.delegatedSessions;
    expect(firstWaiting?.has("s1")).toBe(true);
    expect(firstStatuses?.get("s1")?.status).toBe("running");

    harness.turn.messages = [first, message("a2", "an answer, streaming")];
    harness.responses.set(listKey, listResponse());
    view.rerender(agentSessionView());

    expect(lastAgentSessionMessageProps?.waitingResultIds).toBe(firstWaiting);
    expect(lastAgentSessionMessageProps?.delegatedSessions).toBe(firstStatuses);
  });

  it("keeps waiting task results out of the waiting list and passes them to rows", () => {
    const messages = [delegatedMessage("a1", "call-1", "s1")];
    harness.turn.messages = messages;
    sessionWith(messages);
    harness.data.set(LIST_SUFFIX, {
      results: [{ id: "s1", status: "succeeded", agentId: "a1" }],
      totalCount: 1,
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [
        {
          id: "user-1",
          agentSessionId: AGENT_SESSION_ID,
          position: 1,
          kind: "user",
          delivery: "queue",
          parts: [{ type: "text", text: "Owner queued message" }],
          state: "waiting",
          taskAgentSessionId: null,
          taskOutcome: null,
          taskTurnId: null,
          taskRequests: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "task_result_s1",
          agentSessionId: AGENT_SESSION_ID,
          position: 2,
          kind: "task_result",
          delivery: null,
          parts: [{ type: "text", text: "Task result body" }],
          state: "waiting",
          taskAgentSessionId: "s1",
          taskOutcome: "succeeded",
          taskTurnId: null,
          taskRequests: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    renderAgentSession();

    expect(screen.getByText("Owner queued message")).toBeInTheDocument();
    expect(screen.queryByText("Task result body")).not.toBeInTheDocument();
    expect(lastAgentSessionMessageProps?.waitingResultIds).toEqual(
      new Set(["s1"]),
    );
    expect(
      lastAgentSessionMessageProps?.delegatedSessions?.get("s1")?.status,
    ).toBe("succeeded");
  });
});

describe("a delegated task's Session", () => {
  const messages = () => [
    message("u1", "Find the release date"),
    message("a1", "It shipped in March."),
  ];

  const renderDelegated = ({
    status = "succeeded",
    delegatedBy = {
      agentSessionId: "parent-1",
      agentId: "parent-agent",
      agentName: "Parent Agent",
      triggerRunId: null,
    },
    ownsWorkspace = true,
    renderedMessages = messages(),
  }: {
    status?: string;
    delegatedBy?: {
      agentSessionId: string;
      agentId: string;
      agentName: string;
      triggerRunId: string | null;
    };
    ownsWorkspace?: boolean;
    renderedMessages?: PlatypusUIMessage[];
  } = {}) => {
    Object.assign(harness.auth, {
      ownsWorkspace,
      actor: ownsWorkspace ? "workspace-owner" : "org-admin",
    });
    harness.turn.messages = renderedMessages;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, {
      status,
      messages: renderedMessages,
      agentId: "a1",
      readOnlyReason: "delegated_task",
      delegatedBy,
    });
    return renderAgentSession();
  };

  it.each([
    [
      "the User's own Session",
      {
        agentSessionId: "parent-1",
        agentId: "parent-agent",
        agentName: "Parent Agent",
        triggerRunId: null,
      },
      "/org1/workspace/ws1/sessions/parent-1",
    ],
    [
      "a Trigger run",
      {
        agentSessionId: "run-1",
        agentId: "parent-agent",
        agentName: "Trigger Parent",
        triggerRunId: "run-1",
      },
      "/org1/workspace/ws1/trigger-runs/run-1",
    ],
    [
      "an A2A Session",
      {
        agentSessionId: "a2a-1",
        agentId: "parent-agent",
        agentName: "A2A Parent",
        triggerRunId: null,
      },
      "/org1/workspace/ws1/sessions/a2a-1",
    ],
  ])("names and links back to %s", (_label, delegatedBy, href) => {
    renderDelegated({ delegatedBy });

    expect(
      screen.getByRole("link", {
        name: `Delegated by ${delegatedBy.agentName}`,
      }),
    ).toHaveAttribute("href", href);
    expect(
      screen.getByText(
        `This task was delegated by ${delegatedBy.agentName}, so you can't reply to it.`,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("adds that it failed", () => {
    renderDelegated({ status: "failed" });

    expect(
      screen.getByText(
        "This task was delegated by Parent Agent, so you can't reply to it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("It did not finish.")).toBeInTheDocument();
    expect(screen.queryByText("It was stopped.")).not.toBeInTheDocument();
  });

  it("adds that it was stopped", () => {
    renderDelegated({ status: "cancelled" });

    expect(screen.getByText("It was stopped.")).toBeInTheDocument();
    expect(screen.queryByText("It did not finish.")).not.toBeInTheDocument();
  });

  it("adds neither when it finished", () => {
    renderDelegated({ status: "succeeded" });

    expect(screen.queryByText("It did not finish.")).not.toBeInTheDocument();
    expect(screen.queryByText("It was stopped.")).not.toBeInTheDocument();
  });

  it("offers none of the Session-changing actions", () => {
    harness.data.set("/agents", { results: [] });
    renderDelegated({});

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New session" }),
    ).not.toBeInTheDocument();
    for (const action of ["Edit", "Delete", "Regenerate", "Approve"]) {
      expect(
        screen.queryByRole("button", { name: new RegExp(action) }),
      ).not.toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Copy a1" })).toBeInTheDocument();
  });

  it("opens for an Org Admin who does not own the Workspace", () => {
    renderDelegated({ ownsWorkspace: false });

    expect(
      screen.getByRole("link", { name: "Delegated by Parent Agent" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This task was delegated by Parent Agent, so you can't reply to it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("stops a running delegated task from its Session page", async () => {
    const fetchMock = stubAcceptedSave({ message: "Cancellation requested" });
    renderDelegated({ status: "running" });

    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);

    expect(stop).toBeDisabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/agent-session-1/cancel",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    await waitFor(() => expect(harness.agentSessionMutate).toHaveBeenCalled());
    expect(stop).toBeDisabled();
  });

  it("shows a failed stop and enables the button again", async () => {
    stubRejectedSave("Stop refused", 403);
    renderDelegated({ status: "running" });

    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith("Stop refused"),
    );
    expect(stop).toBeEnabled();
  });

  it("hides Stop from someone who does not own the Workspace", () => {
    renderDelegated({ status: "running", ownsWorkspace: false });

    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("keeps Files and Artifacts reachable", () => {
    renderDelegated({
      renderedMessages: [
        {
          ...message("a1", "Made a file."),
          parts: [
            { type: "text", text: "Made a file." },
            {
              type: "tool-createArtifact",
              toolCallId: "call-1",
              state: "output-available",
              input: {
                title: "Release notes",
                type: "markdown",
                content: "# Notes",
              },
              output: { id: "artifact-1", title: "Release notes", version: 1 },
            },
          ],
        } as unknown as PlatypusUIMessage,
      ],
    });

    expect(
      screen.getByRole("button", { name: /Files in this session/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open artifact a1" }),
    ).toBeInTheDocument();
  });
});

describe("queueing a message while a reply runs", () => {
  const waitingEntry = (id: string, text: string) => ({
    id,
    agentSessionId: AGENT_SESSION_ID,
    position: 1,
    kind: "user",
    delivery: "queue",
    parts: [{ type: "text", text }],
    state: "waiting",
    taskAgentSessionId: null,
    taskOutcome: null,
    taskTurnId: null,
    taskRequests: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const sessionRow = (status = "succeeded") => ({
    id: AGENT_SESSION_ID,
    status,
    messages: [],
    agentId: "a1",
  });

  it("shows Stop alone when the box is empty and Send and Queue once it has text", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();

    const stop = screen.getByTestId("submit");
    expect(stop).toHaveAccessibleName("Stop (Esc)");
    expect(stop).toHaveAttribute("type", "button");
    expect(
      screen.queryByRole("button", { name: "Queue" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "follow up" },
    });

    expect(screen.getByRole("button", { name: "Queue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByTestId("submit")).toBe(stop);
  });

  it("sends the text to POST /inbox with delivery steer and clears the box once saved", async () => {
    const fetchMock = stubAcceptedSave({ id: "steered" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "change direction" } });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/inbox`,
    );
    expect(init).toMatchObject({ method: "POST" });
    const body = sentBody(init);
    expect(body).toMatchObject({
      delivery: "steer",
      parts: [{ type: "text", text: "change direction" }],
    });
    expect(typeof body.id).toBe("string");
    await waitFor(() => expect(textarea).toHaveValue(""));
  });

  it("does not steer a built-in command during a reply and keeps it in the box", async () => {
    const fetchMock = stubAcceptedSave({ id: "steered" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    harness.sandboxUploads = [{ path: "data.csv", size: 12 }];
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "/compact" } });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "Built-in commands like /compact can't be used during a reply.",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("/compact");
  });

  it("uploads nothing to the Sandbox when it refuses to steer a command", async () => {
    const fetchMock = stubAcceptedSave({}, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    harness.sandboxFiles = [new File(["a,b"], "a.csv")];
    renderAgentSession();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "/compact" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(harness.toastError).toHaveBeenCalled());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not steer a Skill command during a reply and tells you to use Queue", async () => {
    const fetchMock = stubAcceptedSave({ id: "steered" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set("/agents", {
      results: [
        {
          id: "a1",
          name: "Agent",
          providerId: "p1",
          modelId: "m1",
          toolSetIds: [],
          skillIds: ["s1"],
          subAgentIds: [],
        },
      ],
    });
    harness.data.set("/skills", {
      results: [{ id: "s1", name: "write-release-note" }],
    });
    harness.turn.status = "streaming";
    harness.sandboxUploads = [{ path: "data.csv", size: 12 }];
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, {
      target: { value: "/write-release-note for 3.6" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "Skill commands like /write-release-note can't be sent during a reply. Use Queue instead.",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("/write-release-note for 3.6");
  });

  it("queues the text to POST /inbox with delivery queue and clears the box once saved", async () => {
    const fetchMock = stubAcceptedSave({ id: "queued" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "follow up" } });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/inbox`,
    );
    expect(init).toMatchObject({ method: "POST" });
    const body = sentBody(init);
    expect(body).toMatchObject({
      delivery: "queue",
      parts: [{ type: "text", text: "follow up" }],
    });
    expect(typeof body.id).toBe("string");
    await waitFor(() => expect(textarea).toHaveValue(""));
    await waitFor(() => expect(harness.inboxMutate).toHaveBeenCalled());
  });

  it("sends restored Sandbox uploads with the queued message", async () => {
    const fetchMock = stubAcceptedSave({ id: "queued" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    harness.sandboxUploads = [{ path: "data.csv", size: 12 }];
    renderAgentSession();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "with file" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = sentBody(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1],
    );
    expect(body.parts).toEqual([
      { type: "data-sandbox-upload", data: { path: "data.csv", size: 12 } },
      { type: "text", text: "with file" },
    ]);
  });

  it("keeps the text and reports the error when saving fails", async () => {
    stubRejectedSave("Inbox unavailable", 403);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "keep me" } });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith("Inbox unavailable"),
    );
    expect(textarea).toHaveValue("keep me");
  });

  it("does not queue a built-in command and keeps it in the box", async () => {
    const fetchMock = stubAcceptedSave({ id: "queued" }, 201);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    harness.turn.messages = [message("u1", "q"), message("a1", "a")];
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "/compact" } });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        expect.stringContaining("/compact"),
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("/compact");
  });

  it("hides Queue until the Session exists on the server", () => {
    harness.turn.status = "streaming";
    renderAgentSession();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "first message" },
    });

    expect(
      screen.queryByRole("button", { name: "Queue" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the box usable for a reply this tab did not start", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow("running"));
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [waitingEntry("one", "later")],
    });
    renderAgentSession();

    const textarea = screen.getByPlaceholderText("Run in progress...");
    expect(textarea).toBeEnabled();
    expect(screen.getByText("later")).toBeInTheDocument();
    expect(screen.getByTestId("submit")).toHaveAccessibleName("Stop (Esc)");
  });

  it("shows the waiting list without a row menu or Queue to an Org Admin who is not the Owner", () => {
    harness.auth.ownsWorkspace = false;
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [waitingEntry("one", "Owner's message")],
    });
    renderAgentSession();

    expect(screen.getByText("Owner's message")).toBeInTheDocument();
    for (const name of ["Edit", "Remove"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole("button", { name: /Actions for/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Queue" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows both kinds in the waiting list and drops a steering entry once its part is in the conversation", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [
        {
          ...waitingEntry("steer-one", "Steer me"),
          delivery: "steer",
        },
        waitingEntry("queue-one", "Queue me"),
      ],
    });
    const view = renderAgentSession();

    expect(screen.getByText("Waiting for the next step")).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();

    harness.turn.messages = [
      message("u1", "q"),
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "text", text: "Before" },
          {
            type: "steering-message",
            id: "steer-one",
            parts: [{ type: "text", text: "Steer me" }],
          },
          { type: "text", text: "After" },
        ],
      },
    ];
    view.rerender(agentSessionView());

    expect(screen.queryByText("Steer me")).not.toBeInTheDocument();
    expect(screen.getByText("Queue me")).toBeInTheDocument();
  });

  it("changes a waiting entry between steering and queueing with PATCH", async () => {
    const fetchMock = stubAcceptedSave({
      ...waitingEntry("one", "Old"),
      delivery: "steer",
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [waitingEntry("one", "Old")],
    });
    renderAgentSession();

    const trigger = screen.getByRole("button", { name: "Actions for Old" });
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Send with next step" }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/inbox/one`,
    );
    expect(init).toMatchObject({ method: "PATCH" });
    expect(sentBody(init)).toEqual({ delivery: "steer" });
    await waitFor(() => expect(harness.inboxMutate).toHaveBeenCalled());
  });

  it("edits a waiting entry with PATCH", async () => {
    const fetchMock = stubAcceptedSave(waitingEntry("one", "New"));
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [waitingEntry("one", "Old")],
    });
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit message"), {
      target: { value: "New" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/inbox/one`,
    );
    expect(init).toMatchObject({ method: "PATCH" });
    expect(sentBody(init)).toEqual({
      parts: [{ type: "text", text: "New" }],
    });
    await waitFor(() =>
      expect(screen.queryByLabelText("Edit message")).not.toBeInTheDocument(),
    );
  });

  it("refuses to switch a queued Skill command to steering and keeps the row queued", async () => {
    const fetchMock = stubAcceptedSave(waitingEntry("one", "New"));
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set("/agents", {
      results: [
        {
          id: "a1",
          name: "Agent",
          providerId: "p1",
          modelId: "m1",
          toolSetIds: [],
          skillIds: ["s1"],
          subAgentIds: [],
        },
      ],
    });
    harness.data.set("/skills", {
      results: [{ id: "s1", name: "write-release-note" }],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [waitingEntry("one", "/write-release-note for 3.6")],
    });
    renderAgentSession();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for /write-release-note for 3.6",
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Send with next step" }),
    );

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "Skill commands like /write-release-note can't be sent during a reply. Use Queue instead.",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(
      screen.queryByText("Waiting for the next step"),
    ).not.toBeInTheDocument();
  });

  it("refuses to save a steering row edited into a command and keeps the editor open", async () => {
    const fetchMock = stubAcceptedSave(waitingEntry("one", "New"));
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.data.set(`/sessions/${AGENT_SESSION_ID}/inbox`, {
      results: [{ ...waitingEntry("one", "Old"), delivery: "steer" as const }],
    });
    renderAgentSession();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByLabelText("Edit message");
    fireEvent.change(input, { target: { value: "/compact" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "Built-in commands like /compact can't be used during a reply.",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Edit message")).toHaveValue("/compact");
  });

  it("returns what Stop removes to the box, before the draft", async () => {
    const fetchMock = stubAcceptedSave({
      message: "Cancellation requested",
      returned: [
        {
          ...waitingEntry("one", "first"),
          parts: [{ type: "text", text: "first" }, reportPdf],
        },
        {
          ...waitingEntry("two", "second"),
          parts: [
            { type: "text", text: "second" },
            {
              type: "data-sandbox-upload",
              data: { path: "data.csv", size: 12 },
            },
          ],
        },
      ],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Draft" } });

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/cancel$/),
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() =>
      expect(textarea).toHaveValue("first\n\nsecond\n\nDraft"),
    );
    expect(harness.incomingRestore).toMatchObject({
      text: "first\n\nsecond",
      files: [reportPdf],
      sandboxUploads: [{ path: "data.csv", size: 12 }],
    });
    expect(harness.inboxMutate).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(harness.incomingRestoreCurrent).toBeNull());
  });

  it("returns every message Stop took back, even one the reply had just shown", async () => {
    const fetchMock = stubAcceptedSave({
      message: "Cancellation requested",
      returned: [
        {
          ...waitingEntry("steer-unread", "unread steering"),
          delivery: "steer",
        },
        {
          ...waitingEntry("steer-shown", "just shown"),
          delivery: "steer",
        },
      ],
    });
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    harness.turn.messages = [
      message("u1", "q"),
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "steering-message",
            id: "steer-shown",
            parts: [{ type: "text", text: "just shown" }],
          },
        ],
      },
    ];
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Draft" } });

    fireEvent.click(screen.getByTestId("submit"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(textarea).toHaveValue("unread steering\n\njust shown\n\nDraft"),
    );
    expect(harness.incomingRestore).toMatchObject({
      text: "unread steering\n\njust shown",
      files: [],
      sandboxUploads: [],
    });
  });

  it("keeps the message in the box if a submit arrives during a reply", () => {
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    harness.turn.status = "streaming";
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Keep me" } });

    fireEvent.submit(screen.getByTestId("prompt-form"));

    expect(textarea).toHaveValue("Keep me");
  });
});

describe("compacting the conversation", () => {
  const sessionRow = () => ({
    id: AGENT_SESSION_ID,
    status: "succeeded",
    messages: [],
    agentId: "a1",
  });

  it("blocks Submit while compacting and clears the command only after it succeeds", async () => {
    const { fetchMock, resolve } = stubPendingSave();
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "/compact" } });
    fireEvent.submit(screen.getByTestId("prompt-form"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(
      `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}/compact`,
    );
    const submit = screen.getByTestId("submit");
    await waitFor(() => expect(submit).toBeDisabled());
    expect(textarea).toBeDisabled();

    harness.files = [reportPdf];
    fireEvent.submit(screen.getByTestId("prompt-form"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.sendMessage).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("/compact");

    resolve();
    await waitFor(() => expect(submit).toBeEnabled());
    await waitFor(() => expect(textarea).toHaveValue(""));
  });

  it("reports a failed compact once and keeps the draft", async () => {
    const fetchMock = stubRejectedSave("No summary was returned", 400);
    harness.data.set(`/sessions/${AGENT_SESSION_ID}`, sessionRow());
    renderAgentSession();
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, {
      target: { value: "/compact keep the decisions" },
    });
    fireEvent.submit(screen.getByTestId("prompt-form"));

    await waitFor(() =>
      expect(harness.toastError).toHaveBeenCalledWith(
        "No summary was returned",
      ),
    );
    expect(harness.toastError).toHaveBeenCalledTimes(1);
    expect(textarea).toHaveValue("/compact keep the decisions");
    expect(screen.getByTestId("submit")).toBeEnabled();
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls).toHaveLength(1);
    expect(sentBody(calls[0][1])).toEqual({
      instruction: "keep the decisions",
    });
  });
});
