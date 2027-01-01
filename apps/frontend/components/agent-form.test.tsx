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

async function openPicker(name: "Add tools" | "Add skills" | "Add sub-agents") {
  await setupUser().click(screen.getByRole("button", { name }));
}

async function openAdvancedSettings() {
  await setupUser().click(
    screen.getByRole("button", { name: "Advanced settings" }),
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

  it("opens Advanced settings for a Max steps error and clears it once edited", async () => {
    stubRejectedSave([{ path: ["maxSteps"], message: "Invalid max steps" }]);

    renderCreateForm();

    const advanced = screen.getByRole("button", { name: "Advanced settings" });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    const saveButton = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveButton);

    expect(await screen.findByText("Invalid max steps")).toBeInTheDocument();
    expect(advanced).toHaveAttribute("aria-expanded", "true");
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
      screen.getByText(/Added to the system prompt of every Agent/),
    ).toBeInTheDocument();
  });

  it("shows a chosen Sub-Agent's description clamped in the list", async () => {
    setDataFor("/agents", {
      results: [
        { id: "a2", name: "Helper", description: "A long description" },
      ],
    });
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Bot",
      description: "A helpful bot",
      instructions: "",
      providerId: "p1",
      modelId: "gpt-4o",
      maxSteps: 5,
      skillIds: [],
      subAgentIds: ["a2"],
    });

    render(
      <AgentForm orgId="org1" workspaceId="ws1" toolSets={[]} agentId="a1" />,
    );

    expect(await screen.findByText("Helper")).toBeInTheDocument();
    expect(screen.getByText("A long description")).toHaveClass("line-clamp-2");
  });

  it("keeps a hidden Agent in the Sub-Agents picker", async () => {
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

    await openPicker("Add sub-agents");
    expect(
      await screen.findByRole("switch", { name: /Hidden Helper/ }),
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

  it("lists only chosen tools, leaving unchosen ones for the Add dialog", async () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[toolSet]}
        agents={[]}
      />,
    );

    expect(screen.getByText("Tools")).toBeInTheDocument();
    expect(screen.getByText("No tools chosen.")).toBeInTheDocument();
    expect(screen.queryByText("Web Search")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await openPicker("Add tools");
    expect(
      screen.getByRole("switch", { name: /Web Search/ }),
    ).toBeInTheDocument();
  });

  it("shows a tool set without a description by name only", async () => {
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

    await openPicker("Add tools");
    expect(
      screen.getByRole("switch", { name: "Bare MCP" }),
    ).toBeInTheDocument();
  });

  it("still groups tool sets by category, keeping Uncategorized last", async () => {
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

    await openPicker("Add tools");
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

describe("AgentForm Skills", () => {
  const skills = [
    { id: "s2", name: "Writing", description: "Write well" },
    { id: "s1", name: "Analysis", description: "Analyse data" },
    { id: "s3", name: "Research", description: "Find sources" },
  ];
  const stored = (skillIds: string[], over: Record<string, unknown> = {}) => ({
    id: "a1",
    name: "Bot",
    description: "A helpful bot",
    instructions: "Be helpful",
    providerId: "p1",
    modelId: "gpt-4o",
    maxSteps: 5,
    toolSetIds: [],
    skillIds,
    subAgentIds: [],
    ...over,
  });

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
    setDataFor("/skills", { results: skills });
  });

  it("lists only chosen Skills and shows the rest alphabetically in the Add dialog", async () => {
    setDataFor("/agents/a1", stored(["s2"]));
    renderEdit();

    expect(await screen.findByText("Writing")).toBeInTheDocument();
    expect(screen.queryByText("Analysis")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Writing" }),
    ).toBeInTheDocument();

    await openPicker("Add skills");
    const names = screen
      .getAllByRole<HTMLButtonElement>("switch")
      .map((box) => box.labels?.[0]?.textContent ?? "");
    expect(names).toHaveLength(2);
    expect(names[0]).toContain("Analysis");
    expect(names[1]).toContain("Research");
    expect(
      screen.queryByRole("switch", { name: /Writing/ }),
    ).not.toBeInTheDocument();
  });

  it("narrows the picker by name and description, and restores when cleared", async () => {
    setDataFor("/agents/a1", stored([]));
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add skills");
    const search = screen.getByRole("searchbox", { name: "Search skills" });

    fireEvent.change(search, { target: { value: "writ" } });
    expect(screen.getByRole("switch", { name: /Writing/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /Analysis/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "sources" } });
    expect(
      screen.getByRole("switch", { name: /Research/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /Writing/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("switch")).toHaveLength(3);
  });

  it("says so when the search matches nothing", async () => {
    setDataFor("/agents/a1", stored([]));
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add skills");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), {
      target: { value: "zzzz" },
    });

    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(
      screen.getByText("No skills match your search."),
    ).toBeInTheDocument();
  });

  it("says so when every Skill is already chosen", async () => {
    setDataFor("/agents/a1", stored(["s1", "s2", "s3"]));
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add skills");
    expect(
      screen.getByText("Every Skill is already chosen."),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
  });

  it("keeps the Skills card visible with an empty state when the Workspace has no Skills", async () => {
    setDataFor("/skills", { results: [] });
    renderCreateForm();

    expect(screen.getByText("Skills")).toBeInTheDocument();
    expect(screen.getByText("No skills chosen.")).toBeInTheDocument();
    await openPicker("Add skills");
    expect(
      screen.getByText("No Skills in this Workspace yet."),
    ).toBeInTheDocument();
  });

  it("does not save the Agent when Enter is pressed in the skill search", async () => {
    setDataFor("/agents/a1", stored([]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add skills");
    const search = screen.getByRole("searchbox", { name: "Search skills" });
    fireEvent.change(search, { target: { value: "writ" } });
    await setupUser().type(search, "{Enter}");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds several Skills at once and saves them", async () => {
    setDataFor("/agents/a1", stored([]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add skills");
    fireEvent.click(screen.getByRole("switch", { name: /Writing/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Research/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 2" }));

    expect(
      screen.getByRole("button", { name: "Remove Writing" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Research" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect([...(body.skillIds ?? [])].sort()).toEqual(["s2", "s3"]);
  });

  it("removes a chosen Skill and saves without it", async () => {
    setDataFor("/agents/a1", stored(["s1", "s2"]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();
    await screen.findByDisplayValue("Bot");

    const removeAnalysis = screen.getByRole("button", {
      name: "Remove Analysis",
    });
    act(() => removeAnalysis.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Remove$/);
    fireEvent.click(removeAnalysis);
    expect(screen.queryByText("Analysis")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(body.skillIds).toEqual(["s2"]);
  });

  it("says when one chosen Skill isn't available here and keeps it on save", async () => {
    setDataFor("/agents/a1", stored(["gone"]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    expect(
      await screen.findByText(
        "This Agent has 1 Skill it can't use, because it isn't available in this Workspace.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("No skills chosen.")).not.toBeInTheDocument();
    expect(screen.queryByText("gone")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema).skillIds,
    ).toEqual(["gone"]);
  });

  it("says when an unavailable Skill sits beside an available one", async () => {
    setDataFor("/agents/a1", stored(["s2", "gone"]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    expect(await screen.findByText("Writing")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This Agent also has 1 Skill it can't use, because it isn't available in this Workspace.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema).skillIds,
    ).toEqual(["s2", "gone"]);
  });

  it("uses the plural when several chosen Skills are unavailable", async () => {
    setDataFor("/agents/a1", stored(["gone-1", "gone-2"]));
    renderEdit();

    expect(
      await screen.findByText(
        "This Agent has 2 Skills it can't use, because they aren't available in this Workspace.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("No skills chosen.")).not.toBeInTheDocument();
  });

  it("removes only the unavailable Skills with Remove them", async () => {
    setDataFor("/agents/a1", stored(["gone-1", "s2", "gone-2"]));
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();

    const remove = await screen.findByRole("button", { name: "Remove them" });
    expect(remove).toHaveAccessibleDescription(
      "This Agent also has 2 Skills it can't use, because they aren't available in this Workspace.",
    );
    fireEvent.click(remove);

    expect(screen.queryByText(/it can't use/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add skills" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema).skillIds,
    ).toEqual(["s2"]);
  });

  it("shows an unavailable chosen Skill on a read-only Shared Agent", async () => {
    setDataFor("/agents/a1", stored(["gone"], { scope: "organization" }));
    renderEdit();

    expect(
      await screen.findByText(
        "This Agent has 1 Skill it can't use, because it isn't available in this Workspace.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("No skills chosen.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove it" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add skills" })).toBeDisabled();
  });

  it("shows chosen Skills on a read-only Shared Agent with Add and Remove disabled", async () => {
    setDataFor("/agents/a1", stored(["s2"], { scope: "organization" }));
    renderEdit();

    expect(await screen.findByText("Writing")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Writing" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add skills" })).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Organization settings" }),
    ).toHaveAttribute("href", "/org1/settings/agents/a1");
  });

  it("tells a Workspace Owner to clone a Shared Agent instead of linking to admin settings", async () => {
    authState.actor = "workspace-owner";
    setDataFor("/agents/a1", stored([], { scope: "organization" }));
    renderEdit();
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
    await openAdvancedSettings();
    expect(screen.queryByText("Reasoning")).not.toBeInTheDocument();
  });

  it("offers Thinking and Effort, but no budget, on a native model", async () => {
    setDataFor("/providers", {
      results: [{ ...provider, providerType: "Anthropic" }],
    });
    setDataFor("/agents/a1", stored);
    renderEdit();

    await screen.findByDisplayValue("Bot");
    await openAdvancedSettings();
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

    await screen.findByDisplayValue("Bot");
    await openAdvancedSettings();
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

  it("opens Advanced settings when a Reasoning field has an error", async () => {
    setDataFor("/providers", { results: [thinkingProvider] });
    setDataFor("/agents/a1", stored);
    stubRejectedSave([{ path: ["thinkingBudget"], message: "Budget too big" }]);
    renderEdit();

    await screen.findByDisplayValue("Bot");
    const advanced = screen.getByRole("button", { name: "Advanced settings" });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(await screen.findByText("Budget too big")).toBeInTheDocument();
    expect(advanced).toHaveAttribute("aria-expanded", "true");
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

    await screen.findByDisplayValue("Bot");
    await openAdvancedSettings();
    expect(await screen.findByText("Fallback model")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Used by Trigger runs when the primary Provider is unavailable. Turns never switch models.",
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

    await screen.findByDisplayValue("Bot");
    await openAdvancedSettings();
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

    await screen.findByDisplayValue("Bot");
    await openAdvancedSettings();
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

      await screen.findByDisplayValue("Bot");
      const advanced = screen.getByRole("button", {
        name: "Advanced settings",
      });
      expect(advanced).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(screen.getByRole("button", { name: "Update" }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(advanced).toHaveAttribute("aria-expanded", "true");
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
        screen.getByText(/This Provider can't search the web/),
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
      screen.getByText(/This Provider can't search the web/),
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

  const stored = {
    id: "a1",
    name: "Bot",
    description: "A helpful bot",
    instructions: "",
    providerId: "p1",
    modelId: "gpt-4o",
    maxSteps: 5,
    toolSetIds: ["sandbox"],
    skillIds: [],
    subAgentIds: [],
  };

  const renderWorkspaceForm = () =>
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[sandboxToolSet]}
        agents={[]}
        agentId="a1"
      />,
    );

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/agents/a1", stored);
  });

  it("shows the warning on a chosen Sandbox tool when the workspace has no Sandbox", async () => {
    setDataFor("/sandbox", null);
    renderWorkspaceForm();

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      await screen.findByText(/No Sandbox is configured for this workspace/),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("status").map((status) => status.textContent),
    ).toContainEqual(
      expect.stringMatching(/No Sandbox is configured for this workspace/),
    );
    expect(
      screen.getByRole("button", { name: "Remove Sandbox" }),
    ).toBeEnabled();
  });

  it("shows the warning on a Sandbox tool added from the dialog", async () => {
    setDataFor("/agents/a1", { ...stored, toolSetIds: [] });
    setDataFor("/sandbox", null);
    renderWorkspaceForm();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add tools");
    fireEvent.click(screen.getByRole("switch", { name: /Sandbox/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 1" }));

    expect(
      await screen.findByText(/No Sandbox is configured for this workspace/),
    ).toBeInTheDocument();
  });

  it("does not hint while the sandbox read is pending", async () => {
    setLoading("/sandbox");
    renderWorkspaceForm();

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("does not hint when the sandbox read failed", async () => {
    setError(new Error("boom"), "/sandbox");
    renderWorkspaceForm();

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("keeps the hint hidden when a cached null is followed by a failed revalidation", async () => {
    // why: SWR keeps stale data=null while setting error; the error guard, not the null check alone, must suppress the hint
    setDataFor("/sandbox", null);
    setError(new Error("revalidate boom"), "/sandbox");
    renderWorkspaceForm();

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("does not hint when a Sandbox is configured", async () => {
    setDataFor("/sandbox", { id: "sb1", backend: "docker" });
    renderWorkspaceForm();

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });

  it("never shows the workspace hint on the organization-level Shared Agent form", async () => {
    setDataFor("/sandbox", null);
    setDataFor("/agents/a1", { ...stored, scope: "organization" });
    render(
      <AgentForm
        orgId="org1"
        toolSets={[sandboxToolSet]}
        agents={[]}
        agentId="a1"
        orgScoped
      />,
    );

    expect(await screen.findByText("Sandbox")).toBeInTheDocument();
    expect(
      screen.queryByText(/No Sandbox is configured for this workspace/),
    ).not.toBeInTheDocument();
  });
});

describe("AgentForm reference pickers", () => {
  const toolSets = [
    {
      id: "ts1",
      name: "Kanban Cards",
      category: "Kanban",
      description: "Manage cards",
    },
    {
      id: "ts2",
      name: "Sessions",
      category: "Productivity",
      description: "Read past Sessions",
    },
  ] as unknown as ToolSet[];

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
        toolSets={toolSets}
        agentId="a1"
      />,
    );

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/agents/a1", stored);
  });

  it("adds several tools at once from the searchable dialog and saves them", async () => {
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add tools");
    expect(
      screen.getByRole("dialog", { name: "Add tools" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /Kanban Cards/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Kanban")).toBeInTheDocument();
    expect(screen.getByText("Manage cards")).toBeInTheDocument();

    const search = screen.getByRole("searchbox", { name: "Search tools" });
    fireEvent.change(search, { target: { value: "productivity" } });
    expect(
      screen.getByRole("switch", { name: /Sessions/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /Kanban Cards/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("switch", { name: /Kanban Cards/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Sessions/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 2" }));

    expect(
      screen.getByRole("button", { name: "Remove Kanban Cards" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Sessions" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(body.toolSetIds).toEqual(["ts1", "ts2"]);
  });

  it("adds and removes references by keyboard and returns focus after removal", async () => {
    const user = setupUser();
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={toolSets}
        agents={[]}
      />,
    );

    const addButton = screen.getByRole("button", { name: "Add tools" });
    addButton.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Add tools" });
    const toggle = within(dialog).getByRole("switch", {
      name: /Kanban Cards/,
    });
    toggle.focus();
    await user.keyboard(" ");
    expect(toggle).toBeChecked();

    const dialogAdd = within(dialog).getByRole("button", { name: "Add 1" });
    dialogAdd.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Add tools" })).toHaveFocus();

    const remove = await screen.findByRole("button", {
      name: "Remove Kanban Cards",
    });
    remove.focus();
    await user.keyboard("{Enter}");
    expect(
      screen.queryByRole("button", { name: "Remove Kanban Cards" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tools" })).toHaveFocus();
  });

  it("returns focus to the Add button after closing the dialog", async () => {
    const user = setupUser();
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={toolSets}
        agents={[]}
      />,
    );

    const addButton = screen.getByRole("button", { name: "Add tools" });
    addButton.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Add tools" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(addButton).toHaveFocus();
  });

  it("starts with a fresh search and selection each time the dialog opens", async () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={toolSets}
        agents={[]}
      />,
    );

    await openPicker("Add tools");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), {
      target: { value: "kanban" },
    });
    fireEvent.click(screen.getByRole("switch", { name: /Kanban Cards/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await openPicker("Add tools");
    expect(screen.getByRole("searchbox", { name: "Search tools" })).toHaveValue(
      "",
    );
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    expect(
      screen.getByRole("switch", { name: /Kanban Cards/ }),
    ).not.toBeChecked();
  });

  it("counts ticked choices on Add even when the search hides them", async () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={toolSets}
        agents={[]}
      />,
    );

    await openPicker("Add tools");
    const dialog = screen.getByRole("dialog", { name: "Add tools" });
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();

    fireEvent.click(screen.getByRole("switch", { name: /Kanban Cards/ }));
    expect(within(dialog).getByRole("button", { name: "Add 1" })).toBeEnabled();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), {
      target: { value: "sessions" },
    });
    expect(
      screen.queryByRole("switch", { name: /Kanban Cards/ }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add 1" })).toBeEnabled();

    fireEvent.click(screen.getByRole("switch", { name: /Sessions/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add 2" }));
    expect(
      screen.getByRole("button", { name: "Remove Kanban Cards" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Sessions" }),
    ).toBeInTheDocument();
  });

  it("offers other Agents as Sub-Agents, excluding itself, and saves the choice", async () => {
    setDataFor("/agents", {
      results: [
        { id: "a1", name: "Self", description: "Me" },
        { id: "a2", name: "Helper", description: "Helps" },
      ],
    });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });
    renderEdit();
    await screen.findByDisplayValue("Bot");

    await openPicker("Add sub-agents");
    expect(
      screen.queryByRole("switch", { name: /Self/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: /Helper/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(body.subAgentIds).toEqual(["a2"]);
  });

  it("shows chosen Tools, Skills and Sub-Agents on a read-only Shared Agent", async () => {
    setDataFor("/skills", {
      results: [{ id: "s1", name: "Writing", description: "Write well" }],
    });
    setDataFor("/agents", {
      results: [{ id: "a2", name: "Helper", description: "Helps" }],
    });
    setDataFor("/agents/a1", {
      ...stored,
      scope: "organization",
      toolSetIds: ["ts1"],
      skillIds: ["s1"],
      subAgentIds: ["a2"],
    });

    renderEdit();

    expect(await screen.findByText("Kanban Cards")).toBeInTheDocument();
    expect(screen.getByText("Writing")).toBeInTheDocument();
    expect(screen.getByText("Helper")).toBeInTheDocument();
    for (const name of [
      "Remove Kanban Cards",
      "Remove Writing",
      "Remove Helper",
      "Add tools",
      "Add skills",
      "Add sub-agents",
    ]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });
});

describe("AgentForm Advanced settings", () => {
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
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
  };

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/providers", { results: [thinkingProvider] });
    setDataFor("/agents/a1", stored);
  });

  it("keeps Fallback model, Max steps, Reasoning and sampling collapsed until requested", async () => {
    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[]}
        agents={[]}
        agentId="a1"
      />,
    );
    await screen.findByDisplayValue("Bot");

    const advanced = screen.getByRole("button", { name: "Advanced settings" });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Fallback model")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Max steps")).not.toBeInTheDocument();
    expect(screen.queryByText("Reasoning")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Temperature")).not.toBeInTheDocument();

    await setupUser().click(advanced);
    expect(advanced).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Fallback model")).toBeInTheDocument();
    expect(screen.getByLabelText("Max steps")).toBeInTheDocument();
    expect(screen.getByText("Reasoning")).toBeInTheDocument();
    expect(screen.getByLabelText("Temperature")).toBeInTheDocument();
  });
});

describe("AgentForm saving without edits", () => {
  const toolSet = {
    id: "ts1",
    name: "Kanban Cards",
    category: "Kanban",
    description: "Cards",
  } as unknown as ToolSet;

  beforeEach(() => {
    resetFormHarness();
    registerSwrData();
    setDataFor("/providers", { results: [provider] });
    setDataFor("/skills", {
      results: [{ id: "s1", name: "Writing", description: "Write well" }],
    });
    setDataFor("/agents", {
      results: [{ id: "a2", name: "Helper", description: "Helps" }],
    });
  });

  it("saves an existing Agent without edits with every stored field and choice unchanged", async () => {
    setDataFor("/agents/a1", {
      id: "a1",
      name: "Old name",
      description: "A helpful bot",
      instructions: "Be careful",
      providerId: "p1",
      modelId: "gpt-4o",
      fallbackProviderId: "p2",
      fallbackModelId: "claude-sonnet-4-5",
      maxSteps: 5,
      temperature: 0.4,
      topP: 0.9,
      topK: 40,
      seed: 7,
      presencePenalty: 0.1,
      frequencyPenalty: 0.2,
      reasoningThinking: false,
      reasoningEffort: "low",
      thinkingBudget: 1000,
      search: false,
      toolSetIds: ["ts1"],
      skillIds: ["s1"],
      subAgentIds: ["a2"],
      scope: "workspace",
    });
    const fetchMock = stubSaveSequence({ status: 200, body: { id: "a1" } });

    render(
      <AgentForm
        orgId="org1"
        workspaceId="ws1"
        toolSets={[toolSet]}
        agentId="a1"
      />,
    );
    await screen.findByDisplayValue("Old name");
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const raw = expectSentBodyToMatchSchema(fetchMock, agentUpdateSchema);
    expect(raw).toEqual({
      providerId: "p1",
      name: "Old name",
      description: "A helpful bot",
      instructions: "Be careful",
      modelId: "gpt-4o",
      fallbackProviderId: "p2",
      fallbackModelId: "claude-sonnet-4-5",
      maxSteps: 5,
      temperature: 0.4,
      topP: 0.9,
      topK: 40,
      seed: 7,
      presencePenalty: 0.1,
      frequencyPenalty: 0.2,
      reasoningThinking: false,
      reasoningEffort: "low",
      thinkingBudget: 1000,
      search: false,
      toolSetIds: ["ts1"],
      skillIds: ["s1"],
      subAgentIds: ["a2"],
    });
    expect(raw).not.toHaveProperty("inputPlaceholder");
  });

  it("has no Input placeholder field in the form", () => {
    renderCreateForm();

    expect(screen.queryByText("Input placeholder")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Input placeholder"),
    ).not.toBeInTheDocument();
  });
});
