import { afterEach, describe, it, expect, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ToolUIPart } from "ai";

import {
  authState,
  authMock,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastMock,
} from "@/test/test-utils";
import {
  SubAgentTool,
  SUB_AGENT_CUT_SHORT_NOTICE,
  SUB_AGENT_JOINED_NOTICE,
  SUB_AGENT_NOT_DONE_NOTICE,
  SUB_AGENT_STEP_LIMIT_NOTICE,
  SUB_AGENT_STOPPED_NOTICE,
  SUB_AGENT_UNFINISHED_NOTICE,
  SUB_AGENT_WAITING_REQUEST_NOTICE,
  SUB_AGENT_WAITING_RESULT_NOTICE,
} from "./sub-agent-tool";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("sonner", () => toastMock);

afterEach(() => {
  authState.ownsWorkspace = undefined;
  toastError.mockReset();
  vi.unstubAllGlobals();
});

function delegateCall(toolMetadata?: Record<string, unknown>): ToolUIPart {
  return {
    type: "tool-delegateToResearchBot",
    toolCallId: "call-1",
    state: "output-available",
    input: { task: "Find the release date" },
    output: { entries: [], text: "It shipped in March." },
    toolMetadata,
  } as unknown as ToolUIPart;
}

function truncatedDelegateCall(
  entries: Array<Record<string, unknown>> = [],
): ToolUIPart {
  return {
    type: "tool-delegateToResearchBot",
    toolCallId: "call-1",
    state: "output-available",
    input: { task: "Find the release date" },
    output: {
      entries,
      text: "It shipped in Mar",
      truncatedByTokenLimit: true,
    },
  } as unknown as ToolUIPart;
}

describe("SubAgentTool name resolution", () => {
  it("names the sub-agent from the tool input on a new delegation", () => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: { entries: [], text: "It shipped in March." },
          } as unknown as ToolUIPart
        }
      />,
    );

    expect(screen.getByText("Research Bot")).toBeInTheDocument();
  });

  it("un-mangles the tool name on a delegation stored before the single tool", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);

    expect(screen.getByText("Research Bot")).toBeInTheDocument();
  });

  it("falls back to a generic label before the target has streamed in", () => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "input-streaming",
            input: {},
          } as unknown as ToolUIPart
        }
      />,
    );

    expect(screen.getByText("Sub-Agent")).toBeInTheDocument();
  });
});

describe("SubAgentTool duration", () => {
  it("renders the recorded duration in the header", () => {
    render(<SubAgentTool toolPart={delegateCall({ durationMs: 42_000 })} />);

    expect(screen.getByText(/42\.0s/)).toBeInTheDocument();
  });

  it("renders no duration for a delegation recorded before timing existed", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);

    expect(screen.getByText("Research Bot")).toBeInTheDocument();
    expect(screen.queryByText(/\d+(\.\d+)?(ms|s)/)).not.toBeInTheDocument();
  });
});

describe("SubAgentTool cut-short marker", () => {
  const renderExpanded = (toolPart: ToolUIPart) => {
    render(<SubAgentTool toolPart={toolPart} />);
    fireEvent.click(screen.getByRole("button"));
  };

  it("marks a response that stopped at the output limit", () => {
    renderExpanded(truncatedDelegateCall());

    expect(screen.getByText(SUB_AGENT_CUT_SHORT_NOTICE)).toBeInTheDocument();
  });

  it("marks it alongside an activity log too", () => {
    renderExpanded(
      truncatedDelegateCall([
        { type: "tool-call", toolName: "webFetch", status: "completed" },
      ]),
    );

    expect(screen.getByText(SUB_AGENT_CUT_SHORT_NOTICE)).toBeInTheDocument();
  });

  it("says nothing about a delegation that finished on its own", () => {
    renderExpanded(delegateCall());

    expect(screen.getByText("It shipped in March.")).toBeInTheDocument();
    expect(
      screen.queryByText(SUB_AGENT_CUT_SHORT_NOTICE),
    ).not.toBeInTheDocument();
  });
});

describe("SubAgentTool step-limit marker", () => {
  const stepLimitedDelegateCall = (
    entries: Array<Record<string, unknown>> = [],
  ): ToolUIPart =>
    ({
      type: "tool-delegateToResearchBot",
      toolCallId: "call-1",
      state: "output-available",
      input: { task: "Find the release date" },
      output: {
        entries,
        text: "webFetch result: 404",
        stoppedAtStepLimit: true,
      },
    }) as unknown as ToolUIPart;

  const renderExpanded = (toolPart: ToolUIPart) => {
    render(<SubAgentTool toolPart={toolPart} />);
    fireEvent.click(screen.getByRole("button"));
  };

  it("marks a response whose loop was stopped short", () => {
    renderExpanded(stepLimitedDelegateCall());

    expect(screen.getByText(SUB_AGENT_STEP_LIMIT_NOTICE)).toBeInTheDocument();
  });

  it("marks it alongside an activity log too", () => {
    renderExpanded(
      stepLimitedDelegateCall([
        { type: "tool-call", toolName: "webFetch", status: "completed" },
      ]),
    );

    expect(screen.getByText(SUB_AGENT_STEP_LIMIT_NOTICE)).toBeInTheDocument();
  });

  it("names the step limit, not the output limit", () => {
    renderExpanded(stepLimitedDelegateCall());

    expect(
      screen.queryByText(SUB_AGENT_CUT_SHORT_NOTICE),
    ).not.toBeInTheDocument();
  });

  it("says nothing about a delegation that finished on its own", () => {
    renderExpanded(delegateCall());

    expect(
      screen.queryByText(SUB_AGENT_STEP_LIMIT_NOTICE),
    ).not.toBeInTheDocument();
  });
});

describe("SubAgentTool notes", () => {
  const renderExpanded = (entries: Array<Record<string, unknown>>) => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: { entries, text: "It shipped in March." },
          } as unknown as ToolUIPart
        }
      />,
    );
    fireEvent.click(screen.getByRole("button"));
  };

  it("shows each note under its row and keeps those rows apart", () => {
    renderExpanded([
      { type: "generating", status: "completed", text: "Looking it up." },
      {
        type: "generating",
        status: "completed",
        text: "Checking a second source.",
      },
      { type: "tool-call", toolName: "webFetch", status: "completed" },
      { type: "generating", status: "completed" },
    ]);

    expect(screen.getByText("Looking it up.")).toBeInTheDocument();
    expect(screen.getByText("Checking a second source.")).toBeInTheDocument();
    expect(screen.getAllByText("Generating response...")).toHaveLength(3);
    expect(screen.queryByText(/×/)).not.toBeInTheDocument();
  });

  it("renders a stored activity without notes as before", () => {
    renderExpanded([
      { type: "generating", status: "completed" },
      { type: "generating", status: "completed" },
    ]);

    expect(screen.getAllByText("Generating response...")).toHaveLength(1);
    expect(screen.getByText("×2")).toBeInTheDocument();
    expect(screen.getByText("It shipped in March.")).toBeInTheDocument();
  });
});

describe("SubAgentTool disclosure", () => {
  it("is collapsed until clicked and reports its status in the header", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);

    const trigger = screen.getByRole("button", { name: /Research Bot/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByText("Task")).not.toBeInTheDocument();
    expect(screen.getByTestId("tool")).not.toHaveClass("border");

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Task")).toBeInTheDocument();
    expect(screen.getByText("Find the release date")).toBeInTheDocument();
  });

  it("renders its response full width rather than in a message bubble cap", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);
    fireEvent.click(screen.getByRole("button", { name: /Research Bot/ }));

    expect(screen.getByTestId("sub-agent-response")).toHaveClass("text-sm");
    expect(screen.getByTestId("sub-agent-response")).not.toHaveClass(
      "sm:max-w-[80%]",
    );
  });

  it("reports a delegation still streaming its activity as Running", () => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: {
              entries: [
                { type: "tool-call", toolName: "webFetch", status: "running" },
              ],
            },
          } as unknown as ToolUIPart
        }
        isAwaitedReply
      />,
    );

    expect(screen.getByText("Running")).toBeInTheDocument();
  });

  it("keeps the delegation's own chevron independent of its nested transcript", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);
    const trigger = screen.getByRole("button", { name: /Research Bot/ });

    expect(within(trigger).getByTestId("tool-chevron")).not.toHaveClass(
      "rotate-180",
    );
    fireEvent.click(trigger);
    expect(within(trigger).getByTestId("tool-chevron")).toHaveClass(
      "rotate-180",
    );
  });
});

describe("SubAgentTool delegated Session link", () => {
  const scope = { orgId: "org1", workspaceId: "ws1" };
  const metadata = { delegatedSessions: { "call-1": "delegated-1" } };
  const href = "/org1/workspace/ws1/sessions/delegated-1";

  const renderExpanded = (
    toolPart: ToolUIPart,
    extra: Partial<React.ComponentProps<typeof SubAgentTool>> = {},
  ) => {
    render(
      <SubAgentTool
        toolPart={toolPart}
        messageMetadata={metadata}
        scope={scope}
        {...extra}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
  };

  const delegatedPart = (
    overrides: Partial<ToolUIPart> = {},
    output: Record<string, unknown> = { entries: [], text: "It shipped." },
  ): ToolUIPart =>
    ({
      type: "tool-delegate",
      toolCallId: "call-1",
      state: "output-available",
      input: { subAgent: "Research Bot", task: "Find the release date" },
      output,
      ...overrides,
    }) as unknown as ToolUIPart;

  it.each([
    [
      "running",
      delegatedPart(
        { state: "input-available", output: undefined },
        undefined as unknown as Record<string, unknown>,
      ),
    ],
    ["finished", delegatedPart()],
    [
      "cut short",
      delegatedPart(
        {},
        {
          entries: [],
          text: "It shipped in Mar",
          truncatedByTokenLimit: true,
        },
      ),
    ],
    [
      "cut short at the step limit",
      delegatedPart(
        {},
        { entries: [], text: "Partial", stoppedAtStepLimit: true },
      ),
    ],
    [
      "failed",
      delegatedPart({
        state: "output-error",
        errorText: "Sub-agent did not complete: boom",
        output: undefined,
      }),
    ],
    [
      "stopped",
      delegatedPart({
        state: "output-error",
        errorText: "Sub-agent did not complete: Stopped before finishing.",
        output: undefined,
      }),
    ],
  ])("offers Open session for a %s delegation", (_label, toolPart) => {
    renderExpanded(toolPart);

    const link = screen.getByRole("link", { name: "Open session" });
    expect(link).toHaveAttribute("href", href);
  });

  it("shows no Activity block when entries are empty", () => {
    renderExpanded(delegatedPart());

    expect(screen.queryByText("Activity")).not.toBeInTheDocument();
    expect(screen.getByText("It shipped.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open session" }),
    ).toBeInTheDocument();
  });

  it("shows the one current activity entry while running", () => {
    renderExpanded(
      delegatedPart(
        { state: "input-available" },
        {
          entries: [
            { type: "tool-call", toolName: "webFetch", status: "running" },
          ],
        },
      ),
    );

    expect(screen.getByText("Activity")).toBeInTheDocument();
    expect(screen.getByText("webFetch")).toBeInTheDocument();
  });

  it("shows an old message's full Activity list and no link", () => {
    render(
      <SubAgentTool
        toolPart={delegatedPart(
          {},
          {
            entries: [
              {
                type: "generating",
                status: "completed",
                text: "Looking it up.",
              },
              {
                type: "tool-call",
                toolName: "webFetch",
                status: "completed",
              },
              { type: "generating", status: "completed", text: "Found it." },
            ],
            text: "It shipped in March.",
          },
        )}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(screen.getByText("Activity")).toBeInTheDocument();
    expect(screen.getByText("Looking it up.")).toBeInTheDocument();
    expect(screen.getByText("Found it.")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open session" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the link when the list has not loaded or still holds the delegated Session", () => {
    const { unmount } = render(
      <SubAgentTool
        toolPart={delegatedPart()}
        messageMetadata={metadata}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(
      screen.getByRole("link", { name: "Open session" }),
    ).toBeInTheDocument();
    unmount();

    render(
      <SubAgentTool
        toolPart={delegatedPart()}
        messageMetadata={metadata}
        scope={scope}
        delegatedSessionIds={new Set(["delegated-1", "another"])}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(
      screen.getByRole("link", { name: "Open session" }),
    ).toBeInTheDocument();
  });

  it("shows no link once a complete list no longer holds the delegated Session", () => {
    renderExpanded(delegatedPart(), {
      delegatedSessionIds: new Set(["another-session"]),
    });

    expect(screen.queryByText("Activity")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open session" }),
    ).not.toBeInTheDocument();
  });

  it("reads the id for its own tool call only", () => {
    render(
      <SubAgentTool
        toolPart={delegatedPart({
          toolCallId: "call-2",
        })}
        messageMetadata={metadata}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(
      screen.queryByRole("link", { name: "Open session" }),
    ).not.toBeInTheDocument();
  });
});

describe("SubAgentTool stopped task", () => {
  const stoppedPart = (
    output: Record<string, unknown>,
    overrides: Partial<ToolUIPart> = {},
  ): ToolUIPart =>
    ({
      type: "tool-delegate",
      toolCallId: "call-1",
      state: "output-available",
      input: { subAgent: "Research Bot", task: "Find the release date" },
      output,
      ...overrides,
    }) as unknown as ToolUIPart;

  const renderExpanded = (toolPart: ToolUIPart) => {
    render(<SubAgentTool toolPart={toolPart} />);
    fireEvent.click(screen.getByRole("button"));
  };

  it("shows every button's Stopped state and the partial response", () => {
    renderExpanded(
      stoppedPart({
        entries: [],
        text: "It shipped in March.",
        stoppedByUser: true,
      }),
    );

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
    expect(screen.queryByText("Error")).not.toBeInTheDocument();
    expect(screen.getByText("Response")).toBeInTheDocument();
    expect(screen.getByText("It shipped in March.")).toBeInTheDocument();
    expect(screen.getByText(SUB_AGENT_STOPPED_NOTICE)).toBeInTheDocument();
  });

  it("shows a failed task's reason as its error, without the Session id", () => {
    renderExpanded(
      stoppedPart({
        entries: [],
        agentSessionId: "session-of-task",
        text: "It broke",
        failed: true,
      }),
    );

    expect(screen.getAllByText("Error")).not.toHaveLength(0);
    expect(screen.getByText(/It broke/)).toBeInTheDocument();
    expect(screen.queryByText("Response")).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("session-of-task");
  });

  it("shows only the stopped line when nothing was written", () => {
    renderExpanded(stoppedPart({ entries: [], stoppedByUser: true }));

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.getByText(SUB_AGENT_STOPPED_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText("Task completed.")).not.toBeInTheDocument();
    expect(screen.queryByText("Working...")).not.toBeInTheDocument();
  });
});

describe("SubAgentTool in a reply that has ended", () => {
  const part = (overrides: Record<string, unknown>): ToolUIPart =>
    ({
      type: "tool-delegate",
      toolCallId: "call-1",
      input: { subAgent: "Research Bot", task: "Find the release date" },
      ...overrides,
    }) as unknown as ToolUIPart;

  it.each([
    [
      "preliminary activity",
      part({
        state: "output-available",
        preliminary: true,
        output: { entries: [{ type: "thinking", status: "running" }] },
      }),
    ],
    [
      "stored activity",
      part({
        state: "output-available",
        output: { entries: [{ type: "thinking", status: "running" }] },
      }),
    ],
    ["no activity yet", part({ state: "input-available" })],
  ])("reads Stopped with %s", (_label, toolPart) => {
    const { rerender } = render(
      <SubAgentTool toolPart={toolPart} isAwaitedReply />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(
      screen.getByRole("button", { name: /Research Bot/ }),
    ).toHaveTextContent("Running");

    rerender(<SubAgentTool toolPart={toolPart} />);

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.getByText(SUB_AGENT_UNFINISHED_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(/^running$/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Working...")).not.toBeInTheDocument();
  });

  it("leaves a finished task Completed", () => {
    render(<SubAgentTool toolPart={delegateCall()} />);

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByText("Stopped")).not.toBeInTheDocument();
  });
});

describe("SubAgentTool for a parent that waits, sending to a working Sub-Agent", () => {
  const show = (output: object, isAwaitedReply = false) => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Melbourne instead" },
            output: { entries: [], ...output },
          } as unknown as ToolUIPart
        }
        isAwaitedReply={isAwaitedReply}
      />,
    );
    const header = screen.getByRole("button", { name: /Research Bot/ });
    fireEvent.click(header);
    return header;
  };

  it("shows a request nothing has read yet as waiting", () => {
    expect(show({ requestId: "m2" }, true)).toHaveTextContent("Waiting");
    expect(
      screen.getByText(SUB_AGENT_WAITING_REQUEST_NOTICE),
    ).toBeInTheDocument();
    expect(screen.queryByText("Working...")).not.toBeInTheDocument();
  });

  it("shows a covered request as complete, with no missing result", () => {
    expect(show({ covered: true })).toHaveTextContent("Completed");
    expect(screen.getByText(SUB_AGENT_JOINED_NOTICE)).toBeInTheDocument();
    expect(
      screen.queryByText(SUB_AGENT_UNFINISHED_NOTICE),
    ).not.toBeInTheDocument();
  });

  it("shows a request that was never read as not done", () => {
    expect(show({ notDone: true })).toHaveTextContent("Not done");
    expect(screen.getByText(SUB_AGENT_NOT_DONE_NOTICE)).toBeInTheDocument();
  });
});

describe("SubAgentTool background task rows", () => {
  const scope = { orgId: "org1", workspaceId: "ws1" };
  const metadata = { delegatedSessions: { "call-1": "delegated-1" } };
  const backgroundPart = (
    output: Record<string, unknown> = { entries: [], started: true },
  ): ToolUIPart =>
    ({
      type: "tool-delegate",
      toolCallId: "call-1",
      state: "output-available",
      input: { subAgent: "Research Bot", task: "Find the release date" },
      output,
    }) as unknown as ToolUIPart;

  const renderExpanded = (
    props: Partial<React.ComponentProps<typeof SubAgentTool>> = {},
  ) => {
    render(
      <SubAgentTool
        toolPart={backgroundPart()}
        messageMetadata={metadata}
        scope={scope}
        {...props}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
  };

  it.each([
    ["running", "running", "Running"],
    ["succeeded", "succeeded", "Finished"],
  ] as const)(
    "reads a %s delegated Session from its status",
    (_label, status, header) => {
      authState.ownsWorkspace = false;
      renderExpanded({ requestStatus: status });

      expect(screen.getByText(header)).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Open session" }),
      ).toHaveAttribute("href", "/org1/workspace/ws1/sessions/delegated-1");
      expect(
        screen.queryByText(SUB_AGENT_UNFINISHED_NOTICE),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(SUB_AGENT_STOPPED_NOTICE),
      ).not.toBeInTheDocument();
    },
  );

  it("shows a failed task did not finish", () => {
    authState.ownsWorkspace = false;
    renderExpanded({ requestStatus: "failed" });

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText(SUB_AGENT_UNFINISHED_NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/delegated-1",
    );
  });

  it("shows a stopped task was stopped", () => {
    authState.ownsWorkspace = false;
    renderExpanded({ requestStatus: "cancelled" });

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.getByText(SUB_AGENT_STOPPED_NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/delegated-1",
    );
  });

  it("shows Started with Open session and no Stop when the status is unknown", () => {
    authState.ownsWorkspace = true;
    renderExpanded({ requestStatus: undefined });

    expect(screen.getByText("Started")).toBeInTheDocument();
    expect(screen.queryByText("Running")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/delegated-1",
    );
    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });

  it("shows no duration on a background task row", () => {
    render(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: { entries: [], started: true },
            toolMetadata: { durationMs: 6000 },
          } as unknown as ToolUIPart
        }
        messageMetadata={metadata}
        requestStatus="succeeded"
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.queryByText("6.0s")).not.toBeInTheDocument();
  });

  it("shows Stop on a running row for the Workspace Owner only", () => {
    authState.ownsWorkspace = true;
    renderExpanded({ requestStatus: "running" });
    expect(
      screen.getByRole("button", { name: "Stop Research Bot" }),
    ).toBeInTheDocument();
  });

  it("hides Stop from someone who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    renderExpanded({ requestStatus: "running" });
    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });

  it("hides Stop on finished rows", () => {
    authState.ownsWorkspace = true;
    renderExpanded({ requestStatus: "succeeded" });
    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });

  it("shows no link and no Stop once the delegated Session is deleted", () => {
    authState.ownsWorkspace = true;
    renderExpanded({
      requestStatus: "running",
      delegatedSessionIds: new Set(["another-session"]),
    });
    expect(screen.getByText("Deleted")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });

  it("shows no Activity or Response even when older output carries them", () => {
    renderExpanded({
      requestStatus: "succeeded",
      toolPart: backgroundPart({
        entries: [
          { type: "tool-call", toolName: "webFetch", status: "completed" },
        ],
        text: "It shipped in March.",
        started: true,
      }),
    });

    expect(screen.queryByText("Activity")).not.toBeInTheDocument();
    expect(screen.queryByText("Response")).not.toBeInTheDocument();
    expect(screen.queryByText("It shipped in March.")).not.toBeInTheDocument();
  });

  it("stops only the running task whose row Stop was pressed", async () => {
    authState.ownsWorkspace = true;
    const { fetchMock } = stubPendingSave({
      message: "Cancellation requested",
    });
    const row = (toolCallId: string, sessionId: string) => (
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId,
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: { entries: [], started: true },
          } as unknown as ToolUIPart
        }
        messageMetadata={{ delegatedSessions: { [toolCallId]: sessionId } }}
        requestStatus="running"
        scope={scope}
      />
    );
    render(
      <>
        {row("call-1", "delegated-1")}
        {row("call-2", "delegated-2")}
      </>,
    );
    const triggers = screen.getAllByRole("button", { name: /Research Bot/ });
    fireEvent.click(triggers[0]);
    fireEvent.click(triggers[1]);
    const stops = screen.getAllByRole("button", {
      name: "Stop Research Bot",
    });
    fireEvent.click(stops[0]);

    expect(stops[0]).toBeDisabled();
    expect(stops[1]).toBeEnabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/delegated-1/cancel",
    );
  });

  it("says the Agent will get a finished result with the next message while it waits", () => {
    renderExpanded({
      requestStatus: "succeeded",
      waitingResult: true,
    });

    expect(
      screen.getByText(SUB_AGENT_WAITING_RESULT_NOTICE),
    ).toBeInTheDocument();
  });

  it("does not say the result is waiting while the task still runs", () => {
    renderExpanded({
      requestStatus: "running",
      waitingResult: true,
    });

    expect(
      screen.queryByText(SUB_AGENT_WAITING_RESULT_NOTICE),
    ).not.toBeInTheDocument();
  });

  it("leaves a row without the started flag looking as before", () => {
    render(
      <SubAgentTool
        toolPart={delegateCall()}
        requestStatus="failed"
        waitingResult
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("It shipped in March.")).toBeInTheDocument();
    expect(
      screen.queryByText(SUB_AGENT_UNFINISHED_NOTICE),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(SUB_AGENT_WAITING_RESULT_NOTICE),
    ).not.toBeInTheDocument();
  });
});

describe("SubAgentTool Stop button", () => {
  const scope = { orgId: "org1", workspaceId: "ws1" };
  const metadata = { delegatedSessions: { "call-1": "delegated-1" } };
  const runningPart = (preliminary = true): ToolUIPart =>
    ({
      type: "tool-delegate",
      toolCallId: "call-1",
      state: "output-available",
      ...(preliminary ? { preliminary: true } : {}),
      input: { subAgent: "Research Bot", task: "Find the release date" },
      output: { entries: [] },
    }) as unknown as ToolUIPart;

  it("posts a cancel for the delegated Session and disables the button while it runs", async () => {
    authState.ownsWorkspace = true;
    const { fetchMock } = stubPendingSave({
      message: "Cancellation requested",
    });
    render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    const stop = screen.getByRole("button", { name: "Stop Research Bot" });
    fireEvent.click(stop);

    expect(stop).toBeDisabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/delegated-1/cancel",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("shows the failure and re-enables the button", async () => {
    authState.ownsWorkspace = true;
    stubRejectedSave("Stop refused", 403);
    render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    const stop = screen.getByRole("button", { name: "Stop Research Bot" });
    fireEvent.click(stop);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Stop refused"),
    );
    expect(stop).toBeEnabled();
  });

  it("does not report an error when the task ended with the request", async () => {
    authState.ownsWorkspace = true;
    let respond!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            respond = resolve;
          }),
      ),
    );
    const { rerender } = render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: "Stop Research Bot" }));

    rerender(
      <SubAgentTool
        toolPart={
          {
            type: "tool-delegate",
            toolCallId: "call-1",
            state: "output-available",
            input: { subAgent: "Research Bot", task: "Find the release date" },
            output: { entries: [], text: "Done.", stoppedByUser: true },
          } as unknown as ToolUIPart
        }
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    respond({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      json: () => Promise.resolve({ error: "Stop refused" }),
    } as unknown as Response);
    await waitFor(() => expect(toastError).not.toHaveBeenCalled());
    await Promise.resolve();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows Stop on a preliminary row while its reply is in flight", () => {
    authState.ownsWorkspace = true;
    render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(
      screen.getByRole("button", { name: "Stop Research Bot" }),
    ).toBeInTheDocument();
  });

  it("hides Stop on a preliminary row once its reply has ended", () => {
    authState.ownsWorkspace = true;
    render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply={false}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });

  it("is hidden from someone who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    render(
      <SubAgentTool
        toolPart={runningPart()}
        messageMetadata={metadata}
        scope={scope}
        isAwaitedReply
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();
  });
});
