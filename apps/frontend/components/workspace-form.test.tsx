import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { workspaceUpdateSchema } from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  revalidatedKeys,
} from "@/test/test-utils";
import {
  authMock,
  swrMock,
  authState,
  configuredMutate,
  refresh,
  toastSuccess,
  resetFormHarness,
  setDataFor,
  setError,
  setLoading,
  setupUser,
  stubAcceptedSave,
  stubRejectedSave,
} from "@/test/form-test-harness";
import { selectOption } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { WorkspaceForm } from "./workspace-form";

const WORKSPACE_KEY = "/organizations/org1/workspaces/ws1";

function renderForm() {
  return render(<WorkspaceForm orgId="org1" workspaceId="ws1" />);
}

const RESEARCH = {
  id: "ws1",
  organizationId: "org1",
  ownerId: "u1",
  name: "Research",
  context: "",
};

function save() {
  return fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

describe("WorkspaceForm record read", () => {
  beforeEach(() => resetFormHarness());

  it("shows the skeleton, not a blank editable form, while loading", () => {
    setLoading(WORKSPACE_KEY);
    renderForm();

    expect(screen.getByLabelText("Loading workspace")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("shows the failure notice on a cold server error", () => {
    setError({ status: 500 }, WORKSPACE_KEY);
    renderForm();

    expect(screen.getByText("Couldn't load workspace")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Workspace" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1");
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("seeds the fields from the loaded workspace", () => {
    setDataFor(WORKSPACE_KEY, {
      id: "ws1",
      organizationId: "org1",
      ownerId: "u1",
      name: "Research",
      context: "Be brief",
    });
    renderForm();

    expect(screen.getByLabelText("Name")).toHaveValue("Research");
    expect(screen.getByLabelText("About this Workspace")).toHaveValue(
      "Be brief",
    );
  });
});

describe("WorkspaceForm secondary reads", () => {
  beforeEach(() => resetFormHarness());

  it("holds the form back until the providers land, so the selects aren't blank", () => {
    setDataFor(WORKSPACE_KEY, {
      id: "ws1",
      organizationId: "org1",
      ownerId: "u1",
      name: "Research",
      context: "",
    });
    setLoading(`${WORKSPACE_KEY}/providers`);
    renderForm();

    expect(screen.getByLabelText("Loading workspace")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("shows the providers read failure instead of blank provider selects", () => {
    setDataFor(WORKSPACE_KEY, {
      id: "ws1",
      organizationId: "org1",
      ownerId: "u1",
      name: "Research",
      context: "",
    });
    setError(new Error("500"), `${WORKSPACE_KEY}/providers`);
    renderForm();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load providers/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Research");
  });

  it("explains why Allow Inbound Triggers is disabled when the organization read fails", () => {
    setDataFor(WORKSPACE_KEY, {
      id: "ws1",
      organizationId: "org1",
      ownerId: "u1",
      name: "Research",
      context: "",
    });
    setError(new Error("500"), "/organizations/org1");
    renderForm();

    expect(
      screen.getByRole("switch", { name: "Allow Inbound Triggers" }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Couldn't load your organization's Inbound Trigger/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("WorkspaceForm provider selects", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor(WORKSPACE_KEY, RESEARCH);
    setDataFor(`${WORKSPACE_KEY}/providers`, {
      results: [
        {
          id: "p1",
          name: "OpenRouter",
          providerType: "OpenRouter",
          memoryExtractionModelId: "openai/gpt-4o",
          embeddingModelId: "openai/text-embedding-3-small",
        },
      ],
    });
  });

  it("names each provider with the model its slot runs against, in the list and the trigger", async () => {
    renderForm();

    await selectOption(
      screen.getByRole("combobox", { name: "Memory embedding Provider" }),
      "OpenRouter (openai/text-embedding-3-small)",
    );

    expect(
      screen.getByRole("combobox", { name: "Memory embedding Provider" }),
    ).toHaveTextContent("OpenRouter (openai/text-embedding-3-small)");
    expect(
      screen.getByRole("combobox", { name: "Memory extraction Provider" }),
    ).toHaveTextContent("Disabled");
  });

  it("retracts a rejected provider's error when the pointer changes", async () => {
    stubRejectedSave([
      { path: ["memoryExtractionProviderId"], message: "Provider unavailable" },
    ]);
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Provider unavailable")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await selectOption(
      screen.getByRole("combobox", { name: "Memory extraction Provider" }),
      "OpenRouter (openai/gpt-4o)",
    );

    expect(screen.queryByText("Provider unavailable")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });
});

describe("WorkspaceForm save", () => {
  beforeEach(() => resetFormHarness());

  it("saves on Enter in the Name field and refreshes the caller's own Workspace list", async () => {
    setDataFor(WORKSPACE_KEY, RESEARCH);
    const fetchMock = stubAcceptedSave(RESEARCH);
    renderForm();

    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "Renamed" } });
    await setupUser().type(name, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceUpdateSchema),
    ).toMatchObject({ name: "Renamed" });
    await waitFor(() =>
      expect(
        revalidatedKeys(configuredMutate, ["http://test/users/me/workspaces"]),
      ).toEqual(["http://test/users/me/workspaces"]),
    );
  });

  it("sends the edited settings, with an unset provider as null, and refreshes", async () => {
    setDataFor(WORKSPACE_KEY, RESEARCH);
    const fetchMock = stubAcceptedSave(RESEARCH);
    renderForm();

    fireEvent.click(
      screen.getByRole("switch", { name: "Owner-managed MCP servers" }),
    );
    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Workspace updated"),
    );
    expect(refresh).toHaveBeenCalled();
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceUpdateSchema),
    ).toEqual({
      name: "Research",
      context: null,
      memoryExtractionProviderId: null,
      memoryEmbeddingProviderId: null,
      mcpSelfManagement: true,
      inboundTriggersAllowed: false,
    });
  });

  it.each(["off", "all"])(
    "locks the Inbound Trigger switch while the organization gate is %s",
    (gate) => {
      setDataFor(WORKSPACE_KEY, RESEARCH);
      setDataFor("/organizations/org1", { inboundTriggerGate: gate });
      renderForm();

      expect(
        screen.getByRole("switch", { name: "Allow Inbound Triggers" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("link", { name: "Inbound Triggers" }),
      ).toHaveAttribute("href", "/org1/settings/inbound-triggers");
    },
  );

  it("unlocks the Inbound Trigger switch under Selected workspaces", () => {
    setDataFor(WORKSPACE_KEY, RESEARCH);
    setDataFor("/organizations/org1", { inboundTriggerGate: "selected" });
    renderForm();

    expect(
      screen.getByRole("switch", { name: "Allow Inbound Triggers" }),
    ).toBeEnabled();
  });

  it("hides the delegation switches from a workspace owner", () => {
    authState.actor = "workspace-owner";
    setDataFor(WORKSPACE_KEY, RESEARCH);
    renderForm();

    expect(screen.getByLabelText("Name")).toHaveValue("Research");
    expect(
      screen.queryByRole("switch", { name: "Owner-managed MCP servers" }),
    ).not.toBeInTheDocument();
  });
});

describe("WorkspaceForm Admin controls", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor(WORKSPACE_KEY, RESEARCH);
    setDataFor("/organizations/org1", { inboundTriggerGate: "selected" });
  });

  it("groups the two admin switches under Admin controls for an Org Admin", () => {
    renderForm();

    const group = screen.getByRole("group", { name: "Admin controls" });
    expect(
      within(group).getByText("Only Org Admins can see and change these."),
    ).toBeInTheDocument();
    expect(
      within(group).queryByRole("switch", { name: "Owner-managed providers" }),
    ).not.toBeInTheDocument();
    expect(
      within(group).getByRole("switch", {
        name: "Owner-managed MCP servers",
      }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("switch", { name: "Allow Inbound Triggers" }),
    ).toBeInTheDocument();
  });

  it("shows no trace of Admin controls to a Workspace Owner who isn't one", () => {
    authState.actor = "workspace-owner";
    renderForm();

    expect(
      screen.queryByRole("group", { name: "Admin controls" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Admin controls")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Only Org Admins can see and change these."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: "Allow Inbound Triggers" }),
    ).not.toBeInTheDocument();
  });

  it("saves a switch and a Workspace field together with one Save", async () => {
    const fetchMock = stubAcceptedSave(RESEARCH);
    renderForm();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(
      screen.getByRole("switch", { name: "Owner-managed MCP servers" }),
    );
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceUpdateSchema),
    ).toMatchObject({
      name: "Renamed",
      mcpSelfManagement: true,
    });
  });
});

describe("WorkspaceForm 5.0 deprecation notes", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor(WORKSPACE_KEY, RESEARCH);
    setDataFor(`${WORKSPACE_KEY}/providers`, { results: [] });
  });

  it("leaves the Memory Extraction and Embedding Providers without the note", () => {
    renderForm();

    expect(
      screen.getByRole("combobox", { name: "Memory extraction Provider" }),
    ).not.toHaveAccessibleDescription(/5\.0/);
    expect(
      screen.getByRole("combobox", { name: "Memory embedding Provider" }),
    ).not.toHaveAccessibleDescription(/5\.0/);
  });
});
