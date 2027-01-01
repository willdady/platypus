import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  authMock,
  swrMock,
  setDataFor,
  setError,
  setLoading,
  resetFormHarness,
  authState,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  stubSaveSequence,
  push,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import {
  triggerCreateSchema,
  triggerUpdateSchema,
  TRIGGER_DESCRIPTION_MAX_LENGTH,
  TRIGGER_NAME_MAX_LENGTH,
} from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  selectOption,
  selectTimezone,
} from "@/test/test-utils";
import { getBrowserTimezone, TIMEZONES } from "@/lib/timezones";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { TriggerForm } from "./trigger-form";

const agents = [{ id: "agent-1", name: "Agent One" }];
const boards = [{ id: "board-1", name: "Board One" }];

function savedCreateBody(fetchMock: ReturnType<typeof vi.fn>) {
  return expectSentBodyToMatchSchema(fetchMock, triggerCreateSchema);
}

function savedUpdateBody(fetchMock: ReturnType<typeof vi.fn>) {
  return expectSentBodyToMatchSchema(fetchMock, triggerUpdateSchema);
}

beforeEach(() => {
  resetFormHarness();
  authState.ownsWorkspace = true;
  setDataFor("/agents", { results: agents });
  setDataFor("/boards", { results: boards });
});

async function renderEventTriggerForm() {
  render(<TriggerForm orgId="org1" workspaceId="ws1" />);
  expect(await screen.findByText("Agent")).toBeInTheDocument();

  await selectOption("Cron", "Event");
}

describe("TriggerForm — form submission", () => {
  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "Nightly" } });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
    await setupUser().type(name, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedCreateBody(fetchMock)).toMatchObject({ name: "Nightly" });
  });

  it("opens Advanced settings without saving the Trigger", async () => {
    const fetchMock = stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "Advanced settings" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Max runs to keep")).toBeInTheDocument();
    expect(screen.getByLabelText(/Include memories/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caps the Name and Description fields at the schema limits", async () => {
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "maxlength",
      String(TRIGGER_NAME_MAX_LENGTH),
    );
    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "maxlength",
      String(TRIGGER_DESCRIPTION_MAX_LENGTH),
    );
  });
});

describe("TriggerForm — Web search removed", () => {
  it("has no Web search switch and sends no search field", async () => {
    const fetchMock = stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    expect(
      screen.queryByRole("switch", { name: /Web search/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nightly" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedCreateBody(fetchMock)).not.toHaveProperty("search");
  });
});

describe("TriggerForm — schedule mode toggles", () => {
  async function renderCronTriggerForm() {
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Trigger type" }),
    ).toHaveTextContent("Cron");
  }

  it("exposes Simple/Advanced selection to assistive technology", async () => {
    await renderCronTriggerForm();

    const simple = screen.getByRole("button", { name: "Simple" });
    const advanced = screen.getByRole("button", { name: "Advanced" });
    expect(simple).toHaveAttribute("aria-pressed", "true");
    expect(advanced).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(advanced);
    expect(simple).toHaveAttribute("aria-pressed", "false");
    expect(advanced).toHaveAttribute("aria-pressed", "true");
  });
});

describe("TriggerForm — Max runs to keep validation", () => {
  const MIN_RUNS_TO_KEEP_MESSAGE = "Number must be greater than or equal to 1";

  function fillNameAndInstruction() {
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nightly" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
  }

  function toggleAdvanced() {
    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
  }

  it.each([
    ["0", MIN_RUNS_TO_KEEP_MESSAGE],
    ["5000", "Number must be less than or equal to 1000"],
  ])(
    "shows the server's rejection of %s inline, and clears it once the field is edited",
    async (rejected, message) => {
      stubRejectedSave([{ path: ["maxRunsToKeep"], message }]);
      render(<TriggerForm orgId="org1" workspaceId="ws1" />);
      expect(await screen.findByText("Agent")).toBeInTheDocument();

      fillNameAndInstruction();
      toggleAdvanced();
      fireEvent.change(screen.getByLabelText("Max runs to keep"), {
        target: { value: rejected },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
      expect(screen.getByLabelText("Max runs to keep")).toHaveAttribute(
        "aria-invalid",
        "true",
      );

      fireEvent.change(screen.getByLabelText("Max runs to keep"), {
        target: { value: "500" },
      });

      await waitFor(() =>
        expect(screen.queryByText(message)).not.toBeInTheDocument(),
      );
      expect(screen.getByLabelText("Max runs to keep")).toHaveAttribute(
        "aria-invalid",
        "false",
      );
    },
  );

  it("opens Advanced settings when a field inside it has an error", async () => {
    const message = MIN_RUNS_TO_KEEP_MESSAGE;
    stubRejectedSave([{ path: ["maxRunsToKeep"], message }]);
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    fillNameAndInstruction();
    toggleAdvanced();
    fireEvent.change(screen.getByLabelText("Max runs to keep"), {
      target: { value: "0" },
    });
    toggleAdvanced();
    expect(screen.queryByLabelText("Max runs to keep")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText("Max runs to keep")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("saves a value inside the range once the field is edited after a rejection", async () => {
    const message = MIN_RUNS_TO_KEEP_MESSAGE;
    const fetchMock = stubSaveSequence(
      { status: 400, body: { error: [{ path: ["maxRunsToKeep"], message }] } },
      { status: 200, body: { id: "t1" } },
    );
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    fillNameAndInstruction();
    toggleAdvanced();
    fireEvent.change(screen.getByLabelText("Max runs to keep"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(message)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Max runs to keep"), {
      target: { value: "500" },
    });
    await waitFor(() =>
      expect(screen.queryByText(message)).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(savedCreateBody(fetchMock)).toMatchObject({ maxRunsToKeep: 500 });
    expect(toastSuccess).toHaveBeenCalledWith("Trigger created");
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });
});

describe("TriggerForm — Enabled", () => {
  it("hides Enabled when creating and saves a new Trigger enabled", async () => {
    const fetchMock = stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    expect(
      screen.queryByRole("switch", { name: /Enabled/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nightly" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock)).toMatchObject({ enabled: true });
  });

  it("shows Enabled when editing a saved Trigger", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Nightly",
      instruction: "Do it",
      type: "cron",
      config: {
        cronExpression: "30 9 * * *",
        timezone: "UTC",
        isOneOff: false,
      },
      enabled: true,
      maxRunsToKeep: 10,
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    expect(
      await screen.findByRole("switch", { name: /Enabled/ }),
    ).toBeInTheDocument();
  });
});

describe("TriggerForm — success feedback", () => {
  it("toasts that the Trigger was created", async () => {
    stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nightly" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Trigger created"),
    );
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("toasts that the Trigger was updated", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Nightly",
      instruction: "Do it",
      type: "cron",
      config: {
        cronExpression: "30 9 * * *",
        timezone: "UTC",
        isOneOff: false,
      },
      enabled: true,
      maxRunsToKeep: 10,
    });
    stubAcceptedSave({ id: "trigger-1" });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Trigger updated"),
    );
  });

  it("toasts that the Trigger was deleted", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Nightly",
      instruction: "Do it",
      type: "cron",
      config: {
        cronExpression: "30 9 * * *",
        timezone: "UTC",
        isOneOff: false,
      },
      enabled: true,
      maxRunsToKeep: 10,
    });
    stubAcceptedSave({});
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Trigger deleted"),
    );
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });
});

describe("TriggerForm — secondary reads", () => {
  it("shows the agents read failure with a retry", async () => {
    setDataFor("/agents", undefined);
    setError(new Error("500"), "/agents");
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Failed to load agents/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the boards read failure in the event filter", async () => {
    setDataFor("/boards", undefined);
    setError(new Error("500"), "/boards");
    await renderEventTriggerForm();
    fireEvent.click(screen.getByLabelText("Card updated"));

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load boards/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the columns read failure after a board is picked", async () => {
    setDataFor("/boards/board-1/state", undefined);
    setError(new Error("500"), "/boards/board-1/state");
    await renderEventTriggerForm();
    fireEvent.click(screen.getByLabelText("Card updated"));
    await selectOption("All boards", "Board One");

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load columns/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("TriggerForm — read-only", () => {
  it("explains the read-only create form to a non-Owner and hides Save", async () => {
    authState.ownsWorkspace = false;
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(await screen.findByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(/Only the Workspace Owner can create or edit Triggers/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByLabelText("Instruction")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("hides the inbound token actions from a non-Owner", async () => {
    authState.ownsWorkspace = false;
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: { inputs: [], tokenExpiryDays: 90 },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "active",
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    expect(await screen.findByDisplayValue("Ready for AI")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Trigger type" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Regenerate" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/ }),
    ).not.toBeInTheDocument();
  });
});

describe("TriggerForm — event picker", () => {
  it("offers no Trigger run events, which only a Webhook can subscribe to", async () => {
    await renderEventTriggerForm();

    expect(screen.getByLabelText("Card updated")).toBeInTheDocument();
    expect(screen.queryByText("Trigger runs")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("trigger_run.failed"),
    ).not.toBeInTheDocument();
  });
});

describe("TriggerForm — switching type", () => {
  it("keeps what was entered under a type when the user switches away and back", async () => {
    await renderEventTriggerForm();
    fireEvent.click(screen.getByLabelText("Card updated"));

    await selectOption("Event", "Cron");
    await selectOption("Cron", "Event");

    expect(screen.getByLabelText("Card updated")).toBeChecked();
  });
});

describe("TriggerForm — board and column filters", () => {
  it("hides the column filter until a board is selected", async () => {
    await renderEventTriggerForm();

    fireEvent.click(screen.getByLabelText("Card updated"));

    expect(
      screen.queryByText("Only cards in this Column"),
    ).not.toBeInTheDocument();

    await selectOption("All boards", "Board One");

    expect(screen.getByText("Only cards in this Column")).toBeInTheDocument();
  });
});

describe("TriggerForm — changed-fields filter", () => {
  it("hides the changed-fields filter until card.updated is selected, and offers no Column in it", async () => {
    await renderEventTriggerForm();

    expect(
      screen.queryByText("Only when these fields change (Card updated)"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Card updated"));

    expect(
      screen.getByText("Only when these fields change (Card updated)"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Assignees")).toBeInTheDocument();
    // why: card.moved is the Column event, so Column is not a changed field
    expect(screen.queryByLabelText("Column")).not.toBeInTheDocument();
  });

  it("clears the changed-fields filter when card.updated is deselected", async () => {
    await renderEventTriggerForm();

    fireEvent.click(screen.getByLabelText("Card updated"));
    fireEvent.click(screen.getByLabelText("Assignees"));
    fireEvent.click(screen.getByLabelText("Card updated"));
    fireEvent.click(screen.getByLabelText("Card updated"));

    expect(screen.getByLabelText("Assignees")).not.toBeChecked();
  });

  it("submits the selected changed fields as the trigger filter", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    await renderEventTriggerForm();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByLabelText("Card updated"));
    fireEvent.click(screen.getByLabelText("Assignees"));

    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).config).toMatchObject({
      events: ["card.updated"],
      filters: { changedFields: ["assignees"] },
    });
  });
});

describe("TriggerForm — Include memories", () => {
  it("keeps the control behind a collapsed Advanced settings panel and saves it off", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    expect(screen.queryByLabelText(/Include memories/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).includeMemories).toBe(false);
  });

  it("saves the opt-in once Advanced settings is expanded and the switch turned on", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Advanced settings"));
    expect(
      screen.getByText(
        "Give runs your User facts and the Agent's recent Session recaps, and let it search and open its past Sessions.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Include memories/));

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).includeMemories).toBe(true);
  });
});

describe("TriggerForm — Extract memories", () => {
  it("saves it off by default, and on once Advanced settings is expanded and the switch turned on", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Extract memories/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Advanced settings"));
    expect(
      screen.getByText(
        "Write a recap of each run for the Agent to find later. Runs never create User facts.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Extract memories/));

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).extractMemories).toBe(true);
    expect(savedCreateBody(fetchMock).includeMemories).toBe(false);
  });
});

describe("TriggerForm — default timezone", () => {
  it("lets a new Trigger pick any zone in the full list, even past the first page", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    const zone = TIMEZONES[TIMEZONES.length - 1];
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    await selectTimezone(getBrowserTimezone(), zone);

    expect(
      screen.getByRole("combobox", { name: "Timezone" }),
    ).toHaveTextContent(zone);
    expect(
      screen.getByRole("combobox", { name: "Timezone" }),
    ).not.toHaveAttribute("aria-describedby");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("moves a new Trigger onto the User timezone when the session lands after mount", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    authState.user = null;
    const { rerender } = render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    authState.user = { id: "u1", timezone: "Pacific/Chatham" };
    rerender(<TriggerForm orgId="org1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).config).toMatchObject({
      timezone: "Pacific/Chatham",
    });
  });

  it("keeps a browser zone the User picked before the session lands", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    authState.user = null;
    const browserZone = getBrowserTimezone();
    const otherZone = browserZone === "UTC" ? "Asia/Tokyo" : "UTC";
    const { rerender } = render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    // why: the picker only reports a change, so pick away and back to re-pick
    await selectTimezone(browserZone, otherZone);
    await selectTimezone(otherZone, browserZone);

    authState.user = { id: "u1", timezone: "Pacific/Chatham" };
    rerender(<TriggerForm orgId="org1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My Trigger" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do something" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).config).toMatchObject({
      timezone: browserZone,
    });
  });
});

describe("TriggerForm — editing a saved trigger", () => {
  const saved = (config: unknown, type = "cron") => ({
    id: "trigger-1",
    workspaceId: "ws1",
    agentId: "agent-1",
    name: "Nightly",
    instruction: "Do it",
    type,
    config,
    enabled: true,
    maxRunsToKeep: 10,
  });

  const update = () =>
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

  it.each([
    "*/15 * * * *",
    "5 * * * *",
    "30 9 * * *",
    "30 9 * * 1",
    "30 9 15 * *",
    "0 9 1-5 * *",
  ])("sends %s back unchanged", async (cronExpression) => {
    setDataFor(
      "/triggers/trigger-1",
      saved({ cronExpression, timezone: "UTC", isOneOff: false }),
    );
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    update();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedUpdateBody(fetchMock).config).toEqual({
      cronExpression,
      timezone: "UTC",
      isOneOff: false,
    });
  });

  it("locks a fired One-off Trigger's schedule and Enabled, and says why", () => {
    setDataFor("/triggers/trigger-1", {
      ...saved({
        cronExpression: "30 9 * * *",
        timezone: "UTC",
        isOneOff: true,
      }),
      enabled: false,
      firedAt: "2026-01-02T09:30:00.000Z",
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    expect(
      screen.getByText(/This One-off Trigger has fired/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Clone it to run it again/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Enabled/ })).toBeDisabled();
    expect(
      screen.getByRole("switch", { name: /One-off Trigger/ }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Advanced" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeEnabled();
  });

  it("seeds an event trigger's events and filters, and sends them back", async () => {
    const config = {
      events: ["card.updated"],
      filters: {
        boardId: "board-1",
        columnId: "col-1",
        changedFields: ["assignees"],
      },
    };
    setDataFor("/triggers/trigger-1", saved(config, "event"));
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    expect(screen.getByLabelText("Card updated")).toBeChecked();
    expect(screen.getByLabelText("Assignees")).toBeChecked();
    update();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedUpdateBody(fetchMock)).toMatchObject({ type: "event", config });
  });
});

describe("TriggerForm — record revalidation", () => {
  it("keeps an unsaved edit when the scheduler bumps nextRunAt", () => {
    const trigger = {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Nightly",
      description: "Old",
      instruction: "Do it",
      type: "cron",
      config: { cronExpression: "0 9 * * *", timezone: "UTC", isOneOff: false },
      enabled: true,
      maxRunsToKeep: 10,
      nextRunAt: "2026-09-23T09:00:00.000Z",
    };
    setDataFor("/triggers/trigger-1", trigger);
    const { rerender } = render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Edited" },
    });
    setDataFor("/triggers/trigger-1", {
      ...trigger,
      lastRunAt: "2026-09-23T09:00:00.000Z",
      nextRunAt: "2026-09-24T09:00:00.000Z",
    });
    rerender(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    expect(screen.getByLabelText("Description")).toHaveValue("Edited");
  });
});

describe("TriggerForm — default agent", () => {
  const twoAgents = [
    { id: "agent-1", name: "Agent One" },
    { id: "agent-2", name: "Agent Two" },
  ];

  it("keeps the picked agent when the agent list revalidates", async () => {
    setDataFor("/agents", { results: twoAgents });
    const { rerender } = render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    await selectOption("Agent One", "Agent Two");
    setDataFor("/agents", { results: twoAgents.map((a) => ({ ...a })) });
    rerender(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(screen.getByRole("combobox", { name: "Agent" })).toHaveTextContent(
      "Agent Two",
    );
    expect(
      screen.getByRole("combobox", { name: "Agent" }),
    ).not.toHaveTextContent("Agent One");
  });

  it("keeps a hidden Agent in the Agent picker", async () => {
    setDataFor("/agents", {
      results: [{ id: "agent-1", name: "Hidden Helper", isHidden: true }],
    });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    await setupUser().click(screen.getByRole("combobox", { name: "Agent" }));
    expect(
      await screen.findByRole("option", { name: /Hidden Helper/ }),
    ).toBeInTheDocument();
  });

  it("saves the first agent when the user picks none", async () => {
    const fetchMock = stubAcceptedSave({ id: "t1" });
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nightly" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Do it" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).agentId).toBe("agent-1");
  });
});

describe("TriggerForm — no Agents", () => {
  beforeEach(() => setDataFor("/agents", { results: [] }));

  it("asks for an Agent instead of showing a create form that can't be saved", async () => {
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create agent" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/create",
    );
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("offers a non-Owner no Create agent link", async () => {
    authState.ownsWorkspace = false;
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(await screen.findByText("Read-only")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Create agent" }),
    ).not.toBeInTheDocument();
  });
});

describe("TriggerForm loading gate", () => {
  it("holds the form back until the boards land, so a saved filter isn't blank", () => {
    setLoading("/boards");

    render(<TriggerForm orgId="org1" workspaceId="ws1" />);

    expect(screen.getByLabelText("Loading trigger")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("draws the One-off switch skeleton always, and Enabled only when editing", () => {
    const switchSkeletons = (region: HTMLElement) => {
      /* eslint-disable testing-library/no-node-access */
      return region.querySelectorAll('[data-slot="skeleton"].rounded-full')
        .length;
      /* eslint-enable testing-library/no-node-access */
    };
    setLoading("/boards");

    const creating = render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(switchSkeletons(screen.getByLabelText("Loading trigger"))).toBe(1);
    creating.unmount();

    setLoading("/boards");
    setLoading("/triggers/trigger-1");
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );
    expect(switchSkeletons(screen.getByLabelText("Loading trigger"))).toBe(2);
  });
});

describe("TriggerForm — Inbound Triggers", () => {
  async function renderInboundTriggerForm() {
    render(<TriggerForm orgId="org1" workspaceId="ws1" />);
    expect(await screen.findByText("Agent")).toBeInTheDocument();
    await selectOption("Cron", "Inbound");
  }

  const fillBasics = () => {
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Ready for AI" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Work the issue" },
    });
  };

  it("saves declared inputs and a record key, then shows the token once before leaving", async () => {
    const fetchMock = stubAcceptedSave({
      id: "trigger-9",
      token: "pit_shown-once",
      tokenExpiresAt: "2026-12-28T12:00:00.000Z",
    });
    await renderInboundTriggerForm();
    fillBasics();

    fireEvent.click(screen.getByRole("button", { name: /add input/i }));
    fireEvent.change(screen.getByLabelText("Input 1 name"), {
      target: { value: "issueKey" },
    });
    fireEvent.change(screen.getByLabelText("Input 1 description"), {
      target: { value: "The tracker's issue key" },
    });
    await selectOption("None", "issueKey");
    await selectOption("90 days", "30 days");

    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock)).toMatchObject({
      type: "inbound",
      config: {
        inputs: [
          {
            name: "issueKey",
            required: true,
            description: "The tracker's issue key",
          },
        ],
        recordKey: "issueKey",
        tokenExpiryDays: 30,
      },
    });
    expect(await screen.findByDisplayValue("pit_shown-once")).toBeVisible();
    expect(
      screen.getByDisplayValue("http://test/hooks/triggers/trigger-9"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Test with curl")).toHaveValue(
      [
        "curl -X POST 'http://test/hooks/triggers/trigger-9' \\",
        "  -H 'Authorization: Bearer pit_shown-once' \\",
        "  -H 'Content-Type: application/json' \\",
        `  -d '{"inputs":{"issueKey":"<issueKey>"}}'`,
      ].join("\n"),
    );
    expect(push).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByDisplayValue("pit_shown-once"), {
      key: "Escape",
    });
    expect(screen.getByDisplayValue("pit_shown-once")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /copied it/i }));
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("does not claim the gate is closed while the Workspace is still loading", async () => {
    setDataFor("/organizations/org1", { inboundTriggerGate: "selected" });
    setLoading("/workspaces/ws1");
    await renderInboundTriggerForm();

    expect(
      screen.queryByText(/doesn.t allow Inbound Triggers/),
    ).not.toBeInTheDocument();
  });

  it("says the gate is closed and hides the fields once the Workspace has loaded without the allow flag", async () => {
    setDataFor("/organizations/org1", { inboundTriggerGate: "selected" });
    setDataFor("/workspaces/ws1", { inboundTriggersAllowed: false });
    await renderInboundTriggerForm();

    expect(
      screen.getByText(/doesn.t allow Inbound Triggers/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("unmarks the record key when its input stops being required", async () => {
    const fetchMock = stubAcceptedSave({ id: "trigger-9" });
    await renderInboundTriggerForm();
    fillBasics();

    fireEvent.click(screen.getByRole("button", { name: /add input/i }));
    fireEvent.change(screen.getByLabelText("Input 1 name"), {
      target: { value: "issueKey" },
    });
    await selectOption("None", "issueKey");
    fireEvent.click(screen.getByLabelText("Required"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedCreateBody(fetchMock).config).not.toHaveProperty("recordKey");
  });

  it("holds the save back while an input name is invalid", async () => {
    await renderInboundTriggerForm();
    fillBasics();

    fireEvent.click(screen.getByRole("button", { name: /add input/i }));
    fireEvent.change(screen.getByLabelText("Input 1 name"), {
      target: { value: "issue-key" },
    });

    expect(screen.getByText(/is not a valid input name/)).toBeInTheDocument();
    const nameInput = screen.getByLabelText("Input 1 name");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveAccessibleDescription(/is not a valid input name/);
    expect(screen.getByLabelText("Input 1 description")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    const remove = screen.getByRole("button", { name: "Remove input 1" });
    act(() => remove.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Remove input$/);
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("sends an edited Inbound Trigger back as inbound, not as an event trigger", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: {
        inputs: [{ name: "issueKey", required: true }],
        recordKey: "issueKey",
        tokenExpiryDays: 90,
      },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "active",
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    const fetchMock = stubAcceptedSave({ id: "trigger-1" });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedUpdateBody(fetchMock)).toMatchObject({
      type: "inbound",
      config: {
        inputs: [{ name: "issueKey", required: true }],
        recordKey: "issueKey",
        tokenExpiryDays: 90,
      },
    });
  });

  it("regenerates the token and shows the new one once", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: { inputs: [], tokenExpiryDays: 90 },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "active",
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    const fetchMock = stubAcceptedSave({
      token: "pit_regenerated",
      tokenExpiresAt: "2099-04-01T00:00:00.000Z",
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    const confirm = await screen.findAllByRole("button", {
      name: "Regenerate",
    });
    fireEvent.click(confirm[confirm.length - 1]);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "http://test/organizations/org1/workspaces/ws1/triggers/trigger-1/token",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(await screen.findByDisplayValue("pit_regenerated")).toBeVisible();
  });

  it("marks a token regeneration destructive and pending, and an issue neutral", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: { inputs: [], tokenExpiryDays: 90 },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "active",
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    const { resolve } = stubPendingSave({
      token: "pit_regenerated",
      tokenExpiresAt: "2099-04-01T00:00:00.000Z",
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Regenerate",
    });
    expect(confirm).toHaveClass("bg-destructive");

    fireEvent.click(confirm);
    expect(
      await within(dialog).findByRole("button", { name: "Regenerating..." }),
    ).toBeDisabled();

    resolve();
    await waitFor(() =>
      expect(screen.getByDisplayValue("pit_regenerated")).toBeVisible(),
    );
  });

  it("keeps Issue token non-destructive and shows it pending", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: { inputs: [], tokenExpiryDays: 90 },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "none",
      tokenExpiresAt: null,
    });
    const { resolve } = stubPendingSave({
      token: "pit_issued",
      tokenExpiresAt: "2099-04-01T00:00:00.000Z",
    });
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Issue token" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Issue token",
    });
    expect(confirm).not.toHaveClass("bg-destructive");

    fireEvent.click(confirm);
    expect(
      await within(dialog).findByRole("button", {
        name: "Issuing token...",
      }),
    ).toBeDisabled();

    resolve();
    await waitFor(() =>
      expect(screen.getByDisplayValue("pit_issued")).toBeVisible(),
    );
  });

  it("keeps a refused token regenerate in the dialog with the backend's message", async () => {
    setDataFor("/triggers/trigger-1", {
      id: "trigger-1",
      workspaceId: "ws1",
      agentId: "agent-1",
      name: "Ready for AI",
      instruction: "Work the issue",
      type: "inbound",
      config: { inputs: [], tokenExpiryDays: 90 },
      enabled: true,
      maxRunsToKeep: 10,
      tokenStatus: "active",
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
    });
    stubRejectedSave("Token was revoked by an Org Admin", 409);
    render(
      <TriggerForm orgId="org1" workspaceId="ws1" triggerId="trigger-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    const confirm = await screen.findAllByRole("button", {
      name: "Regenerate",
    });
    fireEvent.click(confirm[confirm.length - 1]);

    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("Token was revoked by an Org Admin"),
    ).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });
});
