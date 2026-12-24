import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { workspaceUpdateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";
import {
  authMock,
  swrMock,
  authState,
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
  maxDailySummaries: 90,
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
      screen.getByRole("link", { name: "Back to workspace" }),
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
    expect(screen.getByDisplayValue("Be brief")).toBeInTheDocument();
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
          taskModelId: "openai/gpt-4o-mini",
          memoryExtractionModelId: "openai/gpt-4o",
          embeddingModelId: "openai/text-embedding-3-small",
        },
      ],
    });
  });

  it("names each provider with the model its slot runs against, in the list and the trigger", async () => {
    renderForm();

    await selectOption(
      screen.getByRole("combobox", { name: "Memory Embedding Provider" }),
      "OpenRouter (openai/text-embedding-3-small)",
    );

    expect(
      screen.getByRole("combobox", { name: "Memory Embedding Provider" }),
    ).toHaveTextContent("OpenRouter (openai/text-embedding-3-small)");
    expect(
      screen.getByRole("combobox", { name: "Memory Extraction Provider" }),
    ).toHaveTextContent("Disabled");
  });

  it("names a provider without a model id for the slot on its own, with no brackets", async () => {
    setDataFor(`${WORKSPACE_KEY}/providers`, {
      results: [{ id: "p1", name: "OpenRouter", taskModelId: "" }],
    });
    renderForm();

    await selectOption(
      screen.getByRole("combobox", { name: "Task Model Provider" }),
      "OpenRouter",
    );

    expect(
      screen.getByRole("combobox", { name: "Task Model Provider" }),
    ).toHaveTextContent(/^OpenRouter$/);
  });

  it("retracts a rejected provider's error when the pointer changes", async () => {
    stubRejectedSave([
      { path: ["taskModelProviderId"], message: "Provider unavailable" },
    ]);
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Provider unavailable")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await selectOption(
      screen.getByRole("combobox", { name: "Task Model Provider" }),
      "OpenRouter (openai/gpt-4o-mini)",
    );

    expect(screen.queryByText("Provider unavailable")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });
});

describe("WorkspaceForm save", () => {
  beforeEach(() => resetFormHarness());

  it("saves on Enter in the Name field", async () => {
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
  });

  it("sends the edited settings, with an unset provider as null, and refreshes", async () => {
    setDataFor(WORKSPACE_KEY, RESEARCH);
    const fetchMock = stubAcceptedSave(RESEARCH);
    renderForm();

    fireEvent.click(
      screen.getByRole("switch", { name: "Owner-managed providers" }),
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
      taskModelProviderId: null,
      memoryExtractionProviderId: null,
      memoryEmbeddingProviderId: null,
      maxDailySummaries: 90,
      providerSelfManagement: true,
      mcpSelfManagement: false,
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
      screen.queryByRole("switch", { name: "Owner-managed providers" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: "Owner-managed MCP servers" }),
    ).not.toBeInTheDocument();
  });
});

describe("WorkspaceForm 5.0 deprecation notes", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor(WORKSPACE_KEY, RESEARCH);
    setDataFor(`${WORKSPACE_KEY}/providers`, { results: [] });
  });

  it("says Task Model Provider goes away in 5.0", () => {
    renderForm();

    const taskProvider = screen.getByRole("combobox", {
      name: "Task Model Provider",
    });
    expect(taskProvider).toHaveAccessibleDescription(
      /Goes away in 5\.0\. From then, Chats are no longer titled by a model/,
    );
  });

  it("says Memory Summary Retention goes away and daily summaries are not converted", () => {
    renderForm();

    const retention = screen.getByLabelText("Memory Summary Retention");
    expect(retention).toHaveAccessibleDescription(
      /Goes away in 5\.0\. Daily summaries are deleted on upgrading and are not converted; Memory is then built afresh from recent conversations/,
    );
  });

  it("leaves the Memory Extraction and Embedding Providers without the note", () => {
    renderForm();

    expect(
      screen.getByRole("combobox", { name: "Memory Extraction Provider" }),
    ).not.toHaveAccessibleDescription(/5\.0/);
    expect(
      screen.getByRole("combobox", { name: "Memory Embedding Provider" }),
    ).not.toHaveAccessibleDescription(/5\.0/);
  });
});
