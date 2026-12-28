import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  agentCreateSchema,
  agentUpdateSchema,
  type Provider,
  type ToolSet,
} from "@platypus/schemas";
import {
  authMock,
  authState,
  swrMock,
  push,
  toastError,
  toastSuccess,
  setData,
  setDataFor,
  setError,
  resetFormHarness,
  setLoading,
  setupUser,
  stubAcceptedSave,
  stubRejectedSave,
  stubSaveSequence,
} from "@/test/form-test-harness";
import {
  expectSentBodyToMatchSchema,
  fetchInit,
  selectOption,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { AgentForm } from "./agent-form";
import { UnsavedChangesProvider } from "./unsaved-changes-guard";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";

const provider: Provider = {
  id: "p1",
  name: "OpenAI",
  providerType: "OpenAI",
  apiMode: "chat",
  modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
} as unknown as Provider;

// why: resetFormHarness clears the harness's reads and spies, so this runs after it
function registerSwrData() {
  setData({ results: [] });
  setDataFor("/providers", { results: [provider] });
}

function renderCreateForm() {
  return render(
    <AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} agents={[]} />,
  );
}

describe("AgentForm validation error surfacing", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("renders an inline error and marks the Model control invalid when the server rejects modelId", async () => {
    stubRejectedSave([{ path: ["modelId"], message: "Model is required" }]);

    renderCreateForm();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Model is required")).toBeInTheDocument();

    const trigger = screen.getByRole("combobox", { name: "Model" });
    expect(trigger).toHaveAttribute("aria-invalid", "true");

    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
  });

  it("shows the server's message when the failure maps to no inline field", async () => {
    stubRejectedSave("something went wrong on the server");

    renderCreateForm();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "something went wrong on the server",
      ),
    );
  });

  it("clears a field's error and re-enables Save once the field is edited", async () => {
    stubRejectedSave([{ path: ["maxSteps"], message: "Invalid max steps" }]);

    renderCreateForm();

    const saveButton = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveButton);

    expect(await screen.findByText("Invalid max steps")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Max steps"), {
      target: { value: "10" },
    });

    await waitFor(() =>
      expect(screen.queryByText("Invalid max steps")).not.toBeInTheDocument(),
    );
    expect(saveButton).toBeEnabled();
  });

  it("clears a sampling field's error and re-enables Save once that field is edited", async () => {
    stubRejectedSave([
      { path: ["temperature"], message: "Temperature is required" },
    ]);

    renderCreateForm();

    const trigger = screen.getByRole("button", { name: "Advanced settings" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const saveButton = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveButton);

    expect(
      await screen.findByText("Temperature is required"),
    ).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Temperature"), {
      target: { value: "0.5" },
    });

    await waitFor(() =>
      expect(
        screen.queryByText("Temperature is required"),
      ).not.toBeInTheDocument(),
    );
    expect(saveButton).toBeEnabled();
  });

  it("never disables Save on a rejection keyed to a field with no retracting input", async () => {
    stubRejectedSave([{ path: ["toolSetIds"], message: "Unknown tool set" }]);

    renderCreateForm();

    const saveButton = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE),
    );
    expect(saveButton).toBeEnabled();
  });
});

describe("AgentForm description guidance", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("names the avatar picker and styles its disabled state", () => {
    renderCreateForm();

    const picker = screen.getByRole("button", {
      name: "Choose avatar image",
    });
    expect(picker).toBeEnabled();
    expect(picker).toHaveClass("disabled:opacity-50");
  });

  it("allows a 1024-character description and explains what to write", () => {
    renderCreateForm();

    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "maxLength",
      "1024",
    );
    expect(screen.getByText("0/1024")).toBeInTheDocument();
    expect(
      screen.getByText(/goes into the system prompt of every Agent/),
    ).toBeInTheDocument();
  });

  it("clamps a Sub-Agent's description to six lines", () => {
    setDataFor("/agents", {
      results: [
        { id: "a2", name: "Helper", description: "A long description" },
      ],
    });

    render(<AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} />);

    expect(screen.getByText("A long description")).toHaveClass("line-clamp-6");
  });

  it("keeps a hidden Agent in the Sub-Agents picker", () => {
    setDataFor("/agents", {
      results: [
        {
          id: "a2",
          name: "Hidden Helper",
          description: "Does work",
          isHidden: true,
        },
      ],
    });

    render(<AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} />);

    expect(
      screen.getByRole("switch", { name: /Hidden Helper/ }),
    ).toBeInTheDocument();
  });
});

describe("AgentForm form submission", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  const stored = {
    id: "a1",
    name: "Old name",
    description: "A helpful bot",
    providerId: "p1",
    modelId: "gpt-4o",
    maxSteps: 5,
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
  };

  const renderEditForm = () => {
    setDataFor("/agents/a1", stored);
    return render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );
  };

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEditForm();

    const name = await screen.findByDisplayValue("Old name");
    fireEvent.change(name, { target: { value: "Bot" } });
    await setupUser().type(name, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({ name: "Bot" });
  });

  it("sends a create body the strict Agent schema accepts", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderCreateForm();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Bot" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "A test Agent" },
    });
    await selectOption(
      screen.getByRole("combobox", { name: "Model" }),
      "gpt-4o",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentCreateSchema),
    ).toMatchObject({
      name: "Bot",
      description: "A test Agent",
      providerId: "p1",
      modelId: "gpt-4o",
    });
  });

  it("does not let browser constraint validation block a schema-valid save", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEditForm();

    fireEvent.click(screen.getByText("Advanced settings"));
    fireEvent.change(screen.getByLabelText("Top-p"), {
      target: { value: "0.95" },
    });
    await setupUser().type(
      await screen.findByDisplayValue("Old name"),
      "Bot{Enter}",
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({ topP: 0.95 });
  });
});

describe("AgentForm success feedback", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("toasts that the Agent was created", async () => {
    stubAcceptedSave({ id: "a1" });

    renderCreateForm();
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Bot" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Agent created"),
    );
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });

  it("toasts that the Agent was updated", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    });
    stubAcceptedSave({ id: "a1" });

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Agent updated"),
    );
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1");
  });
});

describe("AgentForm avatar write partial-success handling", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/agents/a1", undefined);
  });

  it("surfaces a toast but still navigates when the avatar upload fails after a successful agent save", async () => {
    const file = new File(["avatar-bytes"], "avatar.png", {
      type: "image/png",
    });
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "a1" } },
      { status: 500, body: { error: "Storage unavailable" } },
    );

    renderCreateForm();
    fireEvent.change(screen.getByLabelText("Avatar"), {
      target: { files: [file] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws1"),
    );
    expect(toastError).toHaveBeenCalledWith("Storage unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const avatarInit = fetchInit(fetchMock, 1);
    expect(avatarInit.body).toBeInstanceOf(FormData);
    expect(avatarInit.headers).toBeUndefined();
  });

  it("surfaces a toast but still navigates when the avatar delete fails after a successful agent save", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "A helpful bot",
      instructions: "Be helpful",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      avatarUrl: "http://cdn.test/avatar.png",
    });
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "a1" } },
      { status: 403, body: { error: "Avatar storage locked" } },
    );

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws1"),
    );
    expect(toastError).toHaveBeenCalledWith("Avatar storage locked");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("AgentForm tool set load failure", () => {
  const toolSet = {
    id: "ts1",
    name: "Web Search",
    category: "Built-in",
  } as unknown as ToolSet;

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/agents/a1", undefined);
  });

  it("names authentication as the cause, and keeps the form usable, when the tool sets request was rejected as unauthorized", () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        toolSetsError="unauthorized"
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/tools couldn't be loaded/i);
    expect(alert).toHaveTextContent(/sign(ed)? in|authenticat/i);
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("does not blame authentication when the tool sets request failed for another reason", () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        toolSetsError="unavailable"
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/tools couldn't be loaded/i);
    expect(alert).not.toHaveTextContent(/authenticat/i);
  });

  it("shows the Tools card with Web search when the workspace has no tool sets", () => {
    render(
      <AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} agents={[]} />,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Tools")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Web search" }),
    ).toBeInTheDocument();
  });

  it("renders the Tools card as usual when the tool sets loaded", () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[toolSet]}
        agents={[]}
      />,
    );

    expect(screen.getByText("Tools")).toBeInTheDocument();
    expect(screen.getByText("Web Search")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders no empty description or dangling aria-describedby for a tool set without one", () => {
    const mcpWithoutDescription = {
      id: "mcp-empty",
      name: "Bare MCP",
      category: "MCP",
    } as unknown as ToolSet;

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[mcpWithoutDescription]}
        agents={[]}
      />,
    );

    const toggle = screen.getByRole("switch", { name: "Bare MCP" });
    // why: a description-less tool set must not point at an empty description node.
    expect(toggle).not.toHaveAttribute("aria-describedby");
  });

  it("still groups tool sets by category, keeping Uncategorized last", () => {
    const uncategorised = {
      id: "ts2",
      name: "Loose Tool",
    } as unknown as ToolSet;
    const mcp = {
      id: "ts3",
      name: "Some MCP",
      category: "MCP",
    } as unknown as ToolSet;

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[uncategorised, mcp, toolSet]}
        agents={[]}
      />,
    );

    const headings = screen
      .getAllByText(/^(Built-in|MCP|Uncategorized)$/)
      .map((el) => el.textContent);
    expect(headings).toEqual(["Built-in", "MCP", "Uncategorized"]);
  });

  it("names the Organization, not a Workspace, on a Shared Agent", () => {
    render(
      <AgentForm
        orgId="org1"
        agentId="a1"
        toolSets={[]}
        agents={[]}
        toolSetsError="unauthorized"
        orgScoped
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Organization/);
    expect(alert).not.toHaveTextContent(/Workspace/);
  });

  it("does not promise to preserve selections when creating a new Agent", () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        toolSetsError="unauthorized"
      />,
    );

    expect(screen.getByRole("alert")).not.toHaveTextContent(
      /existing tool selections/i,
    );
  });

  it("preserves an existing agent's tool set selections when the tool sets could not be loaded", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "A helpful bot",
      instructions: "Be helpful",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      toolSetIds: ["ts1", "ts2"],
    });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
        toolSetsError="unauthorized"
      />,
    );

    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(body.toolSetIds).toEqual(["ts1", "ts2"]);
  });
});

describe("AgentForm reference read failures", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("shows the providers read failure with a retry", () => {
    setDataFor("/providers", undefined);
    setError(new Error("500"), "/providers");

    renderCreateForm();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Failed to load providers/);
    expect(alert).toHaveTextContent(
      /providers for this Workspace are unavailable/,
    );
    expect(alert).toHaveTextContent(/create this Agent/);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the skills read failure instead of hiding the Skills card", () => {
    setDataFor("/skills", undefined);
    setError(new Error("500"), "/skills");

    renderCreateForm();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load skills/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the Sub-Agent read failure instead of hiding the card", () => {
    setDataFor("/agents", undefined);
    setError(new Error("500"), "/agents");

    render(<AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load agents/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("keeps an existing Agent's Skill choices, saying they are left unchanged", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "A helpful bot",
      instructions: "Be helpful",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      skillIds: ["s1"],
    });
    setDataFor("/skills", undefined);
    setError(new Error("500"), "/skills");
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /existing Skill choices are left unchanged/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema).skillIds,
    ).toEqual(["s1"]);
  });
});

describe("AgentForm loading gate", () => {
  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("holds the form back until the Skills list lands, so its card can't pop in", () => {
    setLoading("/skills");

    renderCreateForm();

    expect(screen.getByLabelText("Loading form")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("matches the avatar skeleton's circle to the Agent avatar", () => {
    setLoading("/skills");

    renderCreateForm();

    const loading = screen.getByLabelText("Loading form");
    /* eslint-disable testing-library/no-node-access */
    expect(loading.querySelector(".size-20")).toHaveClass("rounded-full");
    const cards = loading.querySelectorAll(".bg-card.rounded-xl");
    expect(cards).toHaveLength(3);
    cards.forEach((card) => expect(card).not.toHaveClass("mb-6"));
    /* eslint-enable testing-library/no-node-access */
  });

  it("lets the FieldSet own the spacing between its cards", () => {
    setDataFor("/skills", {
      results: [{ id: "s1", name: "Writing", description: "Write well" }],
    });
    setDataFor("/agents", {
      results: [{ id: "a2", name: "Helper", description: "Helps" }],
    });

    render(<AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} />);

    /* eslint-disable testing-library/no-node-access */
    const skills = screen.getByText("Skills").closest("[data-slot='card']");
    const subAgents = screen
      .getByText("Sub-Agents")
      .closest("[data-slot='card']");
    /* eslint-enable testing-library/no-node-access */
    expect(skills).not.toHaveClass("mb-6");
    expect(subAgents).not.toHaveClass("mb-6");
  });

  it("holds the form back until the Sub-Agent candidates land", () => {
    setLoading("/agents");

    render(<AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} />);

    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("doesn't wait on an agents read when the page hands the list in", () => {
    setLoading("/agents");

    renderCreateForm();

    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});

describe("AgentForm Skills search", () => {
  const skills = [
    { id: "s2", name: "Writing", description: "Write well" },
    { id: "s1", name: "Analysis", description: "Analyse data" },
    { id: "s3", name: "Research", description: "Find sources" },
  ];

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/skills", { results: skills });
  });

  const skillSwitchIds = () =>
    screen
      .queryAllByRole("switch")
      .filter((el) => el.id.startsWith("skill-"))
      .map((el) => el.id);

  it("renders the Skills alphabetically, with clamped descriptions", () => {
    renderCreateForm();

    expect(skillSwitchIds()).toEqual(["skill-s1", "skill-s3", "skill-s2"]);
    expect(screen.getByText("Write well")).toHaveClass("line-clamp-6");
  });

  it("narrows the switches by name, and restores them when cleared", () => {
    renderCreateForm();
    const search = screen.getByRole("searchbox", { name: "Search skills" });

    fireEvent.change(search, { target: { value: "writ" } });
    expect(skillSwitchIds()).toEqual(["skill-s2"]);

    fireEvent.change(search, { target: { value: "" } });
    expect(skillSwitchIds()).toEqual(["skill-s1", "skill-s3", "skill-s2"]);
  });

  it("says so when the search matches nothing", () => {
    renderCreateForm();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), {
      target: { value: "zzzz" },
    });

    expect(skillSwitchIds()).toEqual([]);
    expect(
      screen.getByText("No skills match your search."),
    ).toBeInTheDocument();
  });

  it("renders no Skills card when the Workspace has no Skills", () => {
    setDataFor("/skills", { results: [] });
    renderCreateForm();

    expect(screen.queryByText("Skills")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("searchbox", { name: "Search skills" }),
    ).not.toBeInTheDocument();
  });

  it("does not save the Agent when Enter is pressed in the skill search", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderCreateForm();

    const search = screen.getByRole("searchbox", { name: "Search skills" });
    fireEvent.change(search, { target: { value: "writ" } });
    await setupUser().type(search, "{Enter}");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a selected Skill in skillIds on Save after the search hides it", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "A helpful bot",
      instructions: "Be helpful",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      skillIds: [],
    });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );
    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Writing" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), {
      target: { value: "analysis" },
    });
    expect(skillSwitchIds()).toEqual(["skill-s1"]);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(body.skillIds).toEqual(["s2"]);
  });

  it("keeps the search usable on a read-only Shared Agent", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      scope: "organization",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    });
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );
    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();

    expect(
      screen.getByRole("searchbox", { name: "Search skills" }),
    ).toBeEnabled();
    expect(screen.getByRole("switch", { name: "Analysis" })).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Organization settings" }),
    ).toHaveAttribute("href", "/org1/settings/agents/a1");
  });

  it("tells a Workspace Owner to clone a Shared Agent instead of linking to admin settings", async () => {
    authState.actor = "workspace-owner";
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      scope: "organization",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    });
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );
    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Clone it/);
    expect(
      screen.queryByRole("link", { name: "Organization settings" }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentForm Reasoning section", () => {
  const thinkingProvider = {
    ...provider,
    providerType: "OpenAI",
    apiMode: "chat",
    modelIds: [
      {
        id: "gpt-4o",
        passthroughFileTypes: [],
        reasoning: {
          thinking: { on: {}, off: {} },
          effort: { high: {} },
          budget: { field: "thinking_token_budget" },
        },
      },
    ],
  } as unknown as Provider;

  const stored = {
    id: "a1",
    name: "Bot",
    description: "A helpful bot",
    instructions: "",
    providerId: "p1",
    modelId: "gpt-4o",
    maxSteps: 5,
    reasoningThinking: true,
    reasoningEffort: "high",
    thinkingBudget: 2048,
  };

  const renderEdit = () =>
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("is absent for a model with no map", async () => {
    setDataFor("/agents/a1", stored);
    renderEdit();

    expect(await screen.findByDisplayValue("Bot")).toBeInTheDocument();
    expect(screen.queryByText("Reasoning")).not.toBeInTheDocument();
  });

  it("offers Thinking and Effort, but no budget, on a native model", async () => {
    setDataFor("/providers", {
      results: [{ ...provider, providerType: "Anthropic" }],
    });
    setDataFor("/agents/a1", stored);
    renderEdit();

    expect(await screen.findByLabelText("Thinking")).toBeInTheDocument();
    expect(screen.getByLabelText("Effort")).toBeInTheDocument();
    expect(screen.queryByLabelText("Thinking budget")).not.toBeInTheDocument();
  });

  it("round-trips all three fields, and a cleared one saves as null", async () => {
    setDataFor("/providers", { results: [thinkingProvider] });
    setDataFor("/agents/a1", stored);
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "a1" } },
      { status: 200, body: { id: "a1" } },
    );
    renderEdit();

    expect(await screen.findByDisplayValue("2048")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({
      reasoningThinking: true,
      reasoningEffort: "high",
      thinkingBudget: 2048,
    });

    fireEvent.change(screen.getByLabelText("Thinking budget"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({
      thinkingBudget: null,
    });
  });
});

describe("AgentForm Fallback model", () => {
  const fallbackProvider = {
    ...provider,
    id: "p2",
    name: "Anthropic",
    modelIds: [{ id: "claude-sonnet-4-5", passthroughFileTypes: [] }],
  } as unknown as Provider;

  const stored = {
    id: "a1",
    name: "Bot",
    description: "A helpful bot",
    instructions: "",
    providerId: "p1",
    modelId: "gpt-4o",
    fallbackProviderId: "p2",
    fallbackModelId: "claude-sonnet-4-5",
    maxSteps: 5,
  };

  const renderEdit = () =>
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/providers", { results: [provider, fallbackProvider] });
  });

  it("shows the field with the Agent's stored fallback and saves it", async () => {
    setDataFor("/agents/a1", stored);
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    expect(await screen.findByText("Fallback model")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Used by Trigger runs when this Agent's primary Provider is unavailable. Turns never switch models.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({
      fallbackProviderId: "p2",
      fallbackModelId: "claude-sonnet-4-5",
    });
  });

  it("saves an Agent with no fallback as null", async () => {
    setDataFor("/agents/a1", {
      ...stored,
      fallbackProviderId: null,
      fallbackModelId: null,
    });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    expect(await screen.findByText("Fallback model")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({
      fallbackProviderId: null,
      fallbackModelId: null,
    });
  });

  it("clears both fallback fields when None is picked", async () => {
    setDataFor("/agents/a1", stored);
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    expect(await screen.findByText("Fallback model")).toBeInTheDocument();
    await selectOption(
      screen.getByRole("combobox", { name: "Fallback model" }),
      "None",
    );
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({
      fallbackProviderId: null,
      fallbackModelId: null,
    });
  });

  it.each([
    ["fallbackProviderId", "Provider unavailable"],
    ["fallbackModelId", "Model is required"],
  ])(
    "shows an error keyed to %s on the one control",
    async (field, message) => {
      setDataFor("/agents/a1", stored);
      stubRejectedSave([{ path: [field], message }]);
      renderEdit();

      fireEvent.click(await screen.findByRole("button", { name: "Update" }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(
        screen.getByRole("combobox", { name: "Fallback model" }),
      ).toHaveAttribute("aria-invalid", "true");
    },
  );
});

describe("AgentForm Web search switch", () => {
  const searchableProvider = {
    ...provider,
    searchSource: "tavily",
  };
  const stored = {
    id: "a1",
    name: "Bot",
    description: "A helpful bot",
    instructions: "",
    providerId: "p1",
    modelId: "gpt-4o",
    maxSteps: 5,
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
  };

  const renderEdit = () =>
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );

  beforeEach(() => {
    resetFormHarness();
  });

  it("is off by default on a new Agent", async () => {
    setDataFor("/providers", { results: [searchableProvider] });
    renderCreateForm();

    const search = await screen.findByRole("switch", { name: "Web search" });
    await waitFor(() => expect(search).toBeEnabled());
    expect(search).not.toBeChecked();
  });

  it.each([
    ["None", { ...provider, searchSource: "none" }],
    [
      "built-in search on a Provider without it",
      {
        ...provider,
        providerType: "OpenAI",
        apiMode: "chat",
        searchSource: "native",
      },
    ],
  ])(
    "is disabled with a short reason when the Provider's Web search is %s",
    async (_label, providerRow) => {
      setDataFor("/providers", { results: [providerRow as Provider] });
      setDataFor("/agents/a1", stored);
      renderEdit();

      const search = await screen.findByRole("switch", { name: "Web search" });
      expect(search).toBeDisabled();
      expect(
        screen.getByText(/The chosen Provider can't search the web/),
      ).toBeInTheDocument();
    },
  );

  it("turns on and saves when the chosen Provider can search", async () => {
    setDataFor("/providers", { results: [searchableProvider] });
    setDataFor("/agents/a1", stored);
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeEnabled();
    expect(search).not.toBeChecked();
    fireEvent.click(search);
    expect(search).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema).search,
    ).toBe(true);
  });

  it("leaves a stored on switch clean when its Provider can't search, and keeps it when saving another field", async () => {
    const plainProvider = {
      ...provider,
      searchSource: "none",
    };
    setDataFor("/providers", { results: [plainProvider] });
    setDataFor("/agents/a1", { ...stored, search: true });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    render(
      <UnsavedChangesProvider>
        <AgentForm
          orgId="org1"
          workspaceId="ws1"
          toolSets={[]}
          agents={[]}
          agentId="a1"
        />
      </UnsavedChangesProvider>,
    );

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeChecked();
    expect(search).toBeEnabled();
    expect(
      screen.getByText(/The chosen Provider can't search the web/),
    ).toBeInTheDocument();
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema),
    ).toMatchObject({ name: "Renamed", search: true });
  });

  it("lets the user turn off a stored on switch when its Provider can't search", async () => {
    const plainProvider = {
      ...provider,
      searchSource: "none",
    };
    setDataFor("/providers", { results: [plainProvider] });
    setDataFor("/agents/a1", { ...stored, search: true });
    renderEdit();

    const search = await screen.findByRole("switch", { name: "Web search" });
    fireEvent.click(search);
    expect(search).not.toBeChecked();
    expect(search).toBeDisabled();
  });

  it("keeps Web search available when the tool sets could not be loaded", async () => {
    setDataFor("/providers", { results: [searchableProvider] });
    setDataFor("/agents/a1", stored);

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
        toolSetsError="unavailable"
      />,
    );

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeEnabled();
    expect(screen.getByText(/Tools couldn't be loaded/)).toBeInTheDocument();
  });

  it("clears Web search when switching to a Provider that can't search", async () => {
    const plainProvider = {
      ...provider,
      id: "p2",
      name: "Plain",
      searchSource: "none",
      modelIds: [{ id: "gpt-4o-mini", passthroughFileTypes: [] }],
    } as Provider;
    setDataFor("/providers", {
      results: [searchableProvider, plainProvider],
    });
    setDataFor("/agents/a1", { ...stored, search: true });
    renderEdit();

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeChecked();
    await selectOption(
      screen.getByRole("combobox", { name: "Model" }),
      "gpt-4o-mini",
    );

    await waitFor(() => expect(search).not.toBeChecked());
    expect(search).toBeDisabled();
  });

  it("keeps Web search when picking another model on the same Provider", async () => {
    const twoModelProvider = {
      ...provider,
      searchSource: "tavily",
      modelIds: [
        { id: "gpt-4o", passthroughFileTypes: [] },
        { id: "gpt-4o-mini", passthroughFileTypes: [] },
      ],
    } as Provider;
    setDataFor("/providers", { results: [twoModelProvider] });
    setDataFor("/agents/a1", { ...stored, search: true });
    renderEdit();

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeChecked();
    await selectOption(
      screen.getByRole("combobox", { name: "Model" }),
      "gpt-4o-mini",
    );

    expect(search).toBeChecked();
  });

  it("shows an Agent's stored switch on and is disabled on a read-only Shared Agent", async () => {
    setDataFor("/providers", { results: [searchableProvider] });
    setDataFor("/agents/a1", {
      ...stored,
      search: true,
      scope: "organization",
    });
    renderEdit();

    const search = await screen.findByRole("switch", { name: "Web search" });
    expect(search).toBeChecked();
    expect(search).toBeDisabled();
  });
});

describe("AgentForm sandbox toolset availability hint", () => {
  const sandboxToolSet = {
    id: "sandbox",
    name: "Sandbox",
    category: "Sandbox",
    description: "Shell and filesystem access inside the workspace sandbox",
  } as unknown as ToolSet;

  const renderWorkspaceForm = () =>
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[sandboxToolSet]}
        agents={[]}
      />,
    );

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
  });

  it("hints that the workspace has no Sandbox but keeps the switch usable", async () => {
    setDataFor("/sandbox", null);
    renderWorkspaceForm();

    await screen.findByText(/No Sandbox is configured for this workspace/);
    expect(
      screen.getAllByRole("status").map((status) => status.textContent),
    ).toContainEqual(
      expect.stringMatching(/No Sandbox is configured for this workspace/),
    );

    const toggle = screen.getByRole("switch", { name: "Sandbox" });
    expect(toggle).toBeEnabled();
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
  });

  it("does not hint while the sandbox read is pending", () => {
    setLoading("/sandbox");
    renderWorkspaceForm();

    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("does not hint when the sandbox read failed", () => {
    setError(new Error("boom"), "/sandbox");
    renderWorkspaceForm();

    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("keeps the hint hidden when a cached null is followed by a failed revalidation", () => {
    // why: SWR keeps stale data=null while setting error; the error guard, not the null check alone, must suppress the hint
    setDataFor("/sandbox", null);
    setError(new Error("revalidate boom"), "/sandbox");
    renderWorkspaceForm();

    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("does not hint when a Sandbox is configured", async () => {
    setDataFor("/sandbox", { id: "sb1", backend: "docker" });
    renderWorkspaceForm();

    await screen.findByRole("switch", { name: "Sandbox" });
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("never shows the workspace hint on the organization-level Shared Agent form", () => {
    setDataFor("/sandbox", null);
    render(
      <AgentForm
        orgId="org1"
        toolSets={[sandboxToolSet]}
        agents={[]}
        orgScoped
      />,
    );

    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });
});
