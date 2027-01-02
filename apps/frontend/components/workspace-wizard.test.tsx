import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  authMock,
  configuredMutate,
  swrMock,
  push,
  resetFormHarness,
  setDataFor,
  setError,
  setLoading,
  stubAcceptedSave,
  toastError,
} from "@/test/form-test-harness";
import { workspaceCreateSchema } from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  revalidatedKeys,
  selectOption,
} from "@/test/test-utils";
import { elsewhereClicked, GuardLink } from "@/test/unsaved-changes-harness";
import { UnsavedChangesProvider } from "./unsaved-changes-guard";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { WorkspaceWizard } from "./workspace-wizard";

function click(name: string) {
  return fireEvent.click(
    screen
      .getAllByRole("button", { name })
      .find((button) => !button.closest("[hidden], [data-state=inactive]"))!,
  );
}

// why: the Provider step has a Name field too; the Workspace's is first
function workspaceName() {
  return screen.getAllByLabelText("Name")[0];
}

function renderWizard() {
  return render(
    <UnsavedChangesProvider>
      <WorkspaceWizard orgId="org1" />
      <GuardLink />
    </UnsavedChangesProvider>,
  );
}

function fillWorkspaceStep(name = "Research") {
  fireEvent.change(workspaceName(), { target: { value: name } });
  click("Next");
}

beforeEach(() => {
  resetFormHarness();
  elsewhereClicked.mockReset();
  setDataFor("/organizations/org1/providers", {
    results: [{ id: "shared-1", name: "Shared OpenAI" }],
  });
});

describe("WorkspaceWizard", () => {
  it("labels the workspace context field About this Workspace", () => {
    render(<WorkspaceWizard orgId="org1" />);

    expect(screen.getByLabelText("About this Workspace")).toBeInTheDocument();
  });

  it("stays on the first step until the workspace has a valid name", () => {
    render(<WorkspaceWizard orgId="org1" />);

    click("Next");

    expect(
      screen.getByText("Name must be at least 3 characters"),
    ).toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Workspace",
    );
  });

  it("does not move past a new provider the schema rejects, and writes nothing", async () => {
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "New provider" }));

    click("Next");

    expect(
      await screen.findByText("At least one model is required"),
    ).toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Provider",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens the Provider step on Existing provider when the org has some", () => {
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Existing provider",
    );
  });

  it("opens the Provider step on New provider when the org has none", () => {
    setDataFor("/organizations/org1/providers", { results: [] });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "New provider",
    );
  });

  it("says a New provider is added to the Organization and admins can attach it to other Workspaces", () => {
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    expect(
      screen.getByText(
        /added to your Organization, and admins can attach it to other Workspaces/,
      ),
    ).toBeInTheDocument();
  });

  it("says there are no providers configured when the org has none", () => {
    setDataFor("/organizations/org1/providers", { results: [] });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    const panel = () =>
      screen.getByRole("tabpanel", { name: "Existing provider" });
    expect(panel()).toHaveAttribute("data-state", "inactive");

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));

    expect(panel()).toHaveAttribute("data-state", "active");
    expect(
      within(panel()).getByText("No providers configured"),
    ).toBeInTheDocument();
  });

  it("creates the workspace with an existing provider and owner picked, and opens it", async () => {
    setDataFor("/organizations/org1/members", {
      results: [{ userId: "u2", user: { name: "Bea", email: "bea@x.test" } }],
    });
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    renderWizard();

    fireEvent.change(workspaceName(), {
      target: { value: "Research" },
    });
    await selectOption(" (you)", "Bea");
    click("Next");

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared OpenAI" }));
    click("Next");
    click("Next");
    expect(fetchMock).not.toHaveBeenCalled();

    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/workspaces",
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema),
    ).toEqual({
      name: "Research",
      context: null,
      ownerId: "u2",
      sharedProviderIds: ["shared-1"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      revalidatedKeys(configuredMutate, ["http://test/users/me/workspaces"]),
    ).toEqual(["http://test/users/me/workspaces"]);
  });

  it("creates the sandbox with the workspace when one is configured", async () => {
    setDataFor("/organizations/org1/sandbox-backends", {
      results: [{ backend: "docker", name: "Docker" }],
    });
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared OpenAI" }));
    click("Next");
    click("Next");

    fireEvent.click(
      screen.getByRole("switch", { name: "Configure a sandbox (Recommended)" }),
    );
    fireEvent.change(screen.getAllByLabelText("Name").at(-1)!, {
      target: { value: "Dev box" },
    });
    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema).sandbox,
    ).toMatchObject({
      name: "Dev box",
      backend: "docker",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("steps from Provider to Memory and then to Sandbox, leaving Memory off by default", () => {
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared OpenAI" }));
    click("Next");

    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Memory",
    );
    expect(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    ).not.toBeChecked();

    click("Next");

    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Sandbox",
    );
  });

  it("turns Memory on with a chosen Provider, defaulting to the first that can serve Memory", async () => {
    setDataFor("/organizations/org1/providers", {
      results: [
        {
          id: "shared-bare",
          name: "Shared Bare",
          providerType: "OpenAI",
          memoryExtractionModelId: "",
        },
        {
          id: "shared-a",
          name: "Shared A",
          providerType: "OpenAI",
          memoryExtractionModelId: "gpt-4o",
        },
        {
          id: "shared-b",
          name: "Shared B",
          providerType: "OpenAI",
          memoryExtractionModelId: "gpt-4o-mini",
        },
      ],
    });
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    renderWizard();
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared Bare" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared A" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared B" }));
    click("Next");

    expect(
      screen.queryByRole("combobox", { name: "Memory extraction Provider" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    );

    const select = screen.getByRole("combobox", {
      name: "Memory extraction Provider",
    });
    expect(select).toHaveTextContent("Shared A");
    await selectOption(select, "Shared B");
    click("Next");
    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema),
    ).toMatchObject({
      sharedProviderIds: ["shared-bare", "shared-a", "shared-b"],
      memory: { source: "shared", providerId: "shared-b" },
    });
  });

  it("disables the Memory switch and says why when no chosen Provider can serve Memory", () => {
    setDataFor("/organizations/org1/providers", {
      results: [
        {
          id: "shared-bare",
          name: "Shared Bare",
          providerType: "OpenAI",
          memoryExtractionModelId: "",
        },
      ],
    });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared Bare" }));
    click("Next");

    const toggle = screen.getByRole("switch", {
      name: "Turn on Memory (Recommended)",
    });
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText(
        /None of the chosen Providers has a Memory extraction model/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  async function fillNewProvider({ memoryModel }: { memoryModel: boolean }) {
    fireEvent.mouseDown(screen.getByRole("tab", { name: "New provider" }));
    fireEvent.change(screen.getAllByLabelText("Name").at(-1)!, {
      target: { value: "Local" },
    });
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add model" }));
    const dialog = screen.getByRole("dialog", { name: "Add model" });
    fireEvent.change(within(dialog).getByLabelText("Model ID"), {
      target: { value: "gpt-4o" },
    });
    await selectOption(
      within(dialog).getByLabelText("Context window"),
      "Not sure",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    if (memoryModel) {
      await selectOption(
        screen.getByLabelText("Memory extraction model"),
        "gpt-4o",
      );
    }
  }

  it("shows a Provider name clash on the Provider Name field, creates nothing, and stays on the Provider step", async () => {
    const clash =
      'A Provider named "Local" already exists in this Organization';
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: "",
      json: () =>
        Promise.resolve({
          error: [{ path: ["provider", "name"], message: clash }],
        }),
    });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: true });
    click("Next");
    click("Next");
    click("Save");

    expect(await screen.findByText(clash)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Provider",
    );
  });

  it("does not treat a Provider name clash as a sandbox save", async () => {
    setDataFor("/organizations/org1/sandbox-backends", {
      results: [{ backend: "docker", name: "Docker" }],
    });
    const clash =
      'A Provider named "Local" already exists in this Organization';
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: "",
      json: () =>
        Promise.resolve({
          error: [{ path: ["provider", "name"], message: clash }],
        }),
    });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: true });
    click("Next");
    click("Next");
    fireEvent.click(
      screen.getByRole("switch", { name: "Configure a sandbox (Recommended)" }),
    );
    fireEvent.change(screen.getAllByLabelText("Name").at(-1)!, {
      target: { value: "Dev box" },
    });
    click("Save");

    expect(await screen.findByText(clash)).toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(
      "Provider",
    );
    expect(toastError).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("turns Memory on with a Provider created in the same wizard", async () => {
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: true });
    click("Next");

    fireEvent.click(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    );
    click("Next");
    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema);
    expect(body.memory).toEqual({ source: "new" });
    expect(body).toHaveProperty("provider");
  });

  it("lets Memory be turned on by picking a Memory extraction model in the Memory step", async () => {
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: false });
    click("Next");

    const toggle = screen.getByRole("switch", {
      name: "Turn on Memory (Recommended)",
    });
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText(
        /Choose a Memory extraction model below to turn on Memory/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Go back to the Provider step/),
    ).not.toBeInTheDocument();

    await selectOption(
      screen.getByRole("combobox", { name: "Memory extraction model" }),
      "gpt-4o",
    );
    expect(toggle).toBeEnabled();

    fireEvent.click(toggle);
    click("Next");
    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema);
    expect(body.memory).toEqual({ source: "new" });
    expect(body.provider).toMatchObject({
      memoryExtractionModelId: "gpt-4o",
      modelIds: [{ id: "gpt-4o" }],
    });
  });

  it("keeps a Memory extraction model picked in the Memory step when going back", async () => {
    const fetchMock = stubAcceptedSave({ id: "ws9" });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: false });
    click("Next");

    const toggle = screen.getByRole("switch", {
      name: "Turn on Memory (Recommended)",
    });
    await selectOption(
      screen.getByRole("combobox", { name: "Memory extraction model" }),
      "gpt-4o",
    );
    fireEvent.click(toggle);

    click("Back");
    expect(
      screen.getByRole("combobox", { name: "Memory extraction model" }),
    ).toHaveTextContent("gpt-4o");
    click("Next");

    expect(toggle).toBeEnabled();
    expect(toggle).toBeChecked();
    click("Next");
    click("Save");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws9"),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, workspaceCreateSchema);
    expect(body.memory).toEqual({ source: "new" });
    expect(body.provider).toMatchObject({
      memoryExtractionModelId: "gpt-4o",
    });
  });

  it("turns Memory off when the Provider's Memory extraction model is cleared after going back", async () => {
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    await fillNewProvider({ memoryModel: false });
    click("Next");

    const toggle = screen.getByRole("switch", {
      name: "Turn on Memory (Recommended)",
    });
    await selectOption(
      screen.getByRole("combobox", { name: "Memory extraction model" }),
      "gpt-4o",
    );
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    click("Back");
    await selectOption(
      screen.getByRole("combobox", { name: "Memory extraction model" }),
      "None",
    );
    click("Next");

    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
  });

  it("turns the Memory switch off when the Provider changes so Memory is no longer possible", () => {
    setDataFor("/organizations/org1/providers", {
      results: [
        {
          id: "shared-a",
          name: "Shared A",
          providerType: "OpenAI",
          memoryExtractionModelId: "gpt-4o",
        },
        {
          id: "shared-bare",
          name: "Shared Bare",
          providerType: "OpenAI",
          memoryExtractionModelId: "",
        },
      ],
    });
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared A" }));
    click("Next");
    fireEvent.click(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    );

    click("Back");
    fireEvent.click(screen.getByRole("switch", { name: "Shared A" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared Bare" }));
    click("Next");

    expect(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Turn on Memory (Recommended)" }),
    ).toBeDisabled();
  });

  it("keeps what was entered when going back", () => {
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep("Research");

    click("Back");

    expect(workspaceName()).toHaveValue("Research");
  });

  it("navigates freely before anything has been entered", () => {
    renderWizard();

    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("holds a link click once something has been entered", () => {
    renderWizard();

    fireEvent.change(workspaceName(), { target: { value: "Research" } });
    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).not.toHaveBeenCalled();
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
  });

  it("is clean again once a typed name is cleared", () => {
    renderWizard();

    fireEvent.change(workspaceName(), { target: { value: "Research" } });
    fireEvent.change(workspaceName(), { target: { value: "" } });
    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("does not count re-picking the default owner as an edit", async () => {
    setDataFor("/organizations/org1/members", {
      results: [{ userId: "u2", user: { name: "Bea", email: "bea@x.test" } }],
    });
    renderWizard();

    await selectOption(" (you)", "(you)");
    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("holds a link click after moving to the next step", () => {
    renderWizard();
    fillWorkspaceStep();

    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).not.toHaveBeenCalled();
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
  });
});

describe("WorkspaceWizard secondary reads", () => {
  const SHARED_PROVIDERS = "/organizations/org1/providers";
  const BACKENDS = "/organizations/org1/sandbox-backends";

  function reachSandboxStep() {
    fillWorkspaceStep();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Existing provider" }));
    fireEvent.click(screen.getByRole("switch", { name: "Shared OpenAI" }));
    click("Next");
    click("Next");
  }

  it("doesn't claim there are no providers while the read is loading", () => {
    setLoading(SHARED_PROVIDERS);
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    expect(
      screen.queryByText("No providers configured"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Loading providers")).toBeInTheDocument();
  });

  it("shows the members read failure on the Owner field instead of silently omitting members", () => {
    setDataFor("/organizations/org1/members", undefined);
    setError(new Error("500"), "/organizations/org1/members");
    render(<WorkspaceWizard orgId="org1" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load members/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows an existing providers read failure instead of claiming there are none", () => {
    setDataFor(SHARED_PROVIDERS, undefined);
    setError(new Error("500"), SHARED_PROVIDERS);
    render(<WorkspaceWizard orgId="org1" />);
    fillWorkspaceStep();

    expect(screen.getByText(/Failed to load providers/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(
      screen.queryByText("No providers configured"),
    ).not.toBeInTheDocument();
  });

  it("doesn't claim no sandbox backends are installed while the read is loading", () => {
    setLoading(BACKENDS);
    render(<WorkspaceWizard orgId="org1" />);
    reachSandboxStep();

    expect(
      screen.queryByText("No sandbox backends are installed on this server."),
    ).not.toBeInTheDocument();
  });

  it("shows the sandbox backends read failure instead of claiming none are installed", () => {
    setDataFor(BACKENDS, undefined);
    setError(new Error("500"), BACKENDS);
    render(<WorkspaceWizard orgId="org1" />);
    reachSandboxStep();

    expect(
      screen.getByText(/Failed to load sandbox backends/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(
      screen.queryByText("No sandbox backends are installed on this server."),
    ).not.toBeInTheDocument();
  });
});
