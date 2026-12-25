import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { agentCreateSchema, type Provider } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import {
  authMock,
  authState,
  configuredMutate,
  push,
  resetFormHarness,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  swrMock,
  toastSuccess,
} from "@/test/form-test-harness";
import {
  expectSentBodyToMatchSchema,
  fetchInit,
  selectOption,
  setupUser,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { FirstAgentForm } from "./first-agent-form";

const openai = {
  id: "p1",
  name: "OpenAI",
  providerType: "OpenAI",
  apiMode: "chat",
  modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
} as unknown as Serialized<Provider>;

const anthropic = {
  id: "p2",
  name: "Anthropic",
  providerType: "Anthropic",
  apiMode: "chat",
  modelIds: [{ id: "claude-sonnet", passthroughFileTypes: [] }],
} as unknown as Serialized<Provider>;

const noModels = {
  id: "p3",
  name: "Empty provider",
  providerType: "OpenAI",
  apiMode: "chat",
  modelIds: [],
} as unknown as Serialized<Provider>;

function renderForm(providers: Serialized<Provider>[] = [openai, anthropic]) {
  return render(
    <FirstAgentForm orgId="org1" workspaceId="ws1" providers={providers} />,
  );
}

function nameInput() {
  return screen.getByLabelText("Name");
}

function modelPicker() {
  return screen.getByRole("combobox", { name: "Model" });
}

function createButton() {
  return screen.getByRole("button", { name: "Create agent" });
}

beforeEach(() => {
  resetFormHarness();
  authState.ownsWorkspace = true;
});

describe("FirstAgentForm defaults", () => {
  it("prefills a valid name and the model the Agent form would pick", () => {
    renderForm();

    expect(nameInput()).toHaveValue("My Assistant");
    expect(modelPicker()).toHaveTextContent("gpt-4o");
  });

  it("picks the first model from the first provider that lists one", () => {
    renderForm([noModels, anthropic]);

    expect(modelPicker()).toHaveTextContent("claude-sonnet");
  });

  it("labels the form and its fields and links the full Agent form", () => {
    renderForm();

    expect(
      screen.getByRole("form", { name: "Create your first agent" }),
    ).toBeInTheDocument();
    expect(nameInput()).toBeInTheDocument();
    expect(modelPicker()).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the full agent form" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/agents/create");
  });
});

describe("FirstAgentForm submission", () => {
  it("sends the prefilled values to the Agent create endpoint", async () => {
    const fetchMock = stubAcceptedSave({ id: "agent-1" });
    renderForm();

    fireEvent.click(createButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/agents",
    );
    expect(fetchInit(fetchMock).method).toBe("POST");
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentCreateSchema),
    ).toMatchObject({
      name: "My Assistant",
      description: "A helpful assistant for this workspace.",
      providerId: "p1",
      modelId: "gpt-4o",
    });
  });

  it("sends a changed name and model", async () => {
    const fetchMock = stubAcceptedSave({ id: "agent-2" });
    renderForm();

    fireEvent.change(nameInput(), { target: { value: "Researcher" } });
    await selectOption(modelPicker(), "claude-sonnet");
    fireEvent.click(createButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentCreateSchema),
    ).toMatchObject({
      name: "Researcher",
      providerId: "p2",
      modelId: "claude-sonnet",
    });
  });

  it("opens a new Session with the created Agent selected", async () => {
    stubAcceptedSave({ id: "agent-1" });
    renderForm();

    fireEvent.click(createButton());

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions?agentId=agent-1",
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Agent created");
  });

  it("waits for the Agent list to refetch before opening the AgentSession, without emptying it", async () => {
    let refetched!: () => void;
    configuredMutate.mockReturnValue(
      new Promise<void>((resolve) => {
        refetched = resolve;
      }),
    );
    stubAcceptedSave({ id: "agent-1" });
    renderForm();

    fireEvent.click(createButton());

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
    // why: a second argument, even undefined, overwrites the cached list
    for (const call of configuredMutate.mock.calls) {
      expect(call).toHaveLength(1);
    }

    refetched();
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  });

  it("creates one Agent on a double click", async () => {
    const { fetchMock, resolve } = stubPendingSave({ id: "agent-1" });
    renderForm();

    const button = createButton();
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Creating..." }),
      ).toBeDisabled(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolve();
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  });

  it("keeps the entered values and shows the reason when creation fails", async () => {
    stubRejectedSave("A backend failure", 500);
    renderForm();

    fireEvent.change(nameInput(), { target: { value: "Researcher" } });
    await selectOption(modelPicker(), "claude-sonnet");
    fireEvent.click(createButton());

    expect(await screen.findByText("A backend failure")).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Researcher");
    expect(modelPicker()).toHaveTextContent("claude-sonnet");
    expect(push).not.toHaveBeenCalled();
  });

  it("shows a rejected name on the field and keeps the rest", async () => {
    stubRejectedSave(
      [{ path: ["name"], message: "Name is already taken" }],
      400,
    );
    renderForm();

    fireEvent.change(nameInput(), { target: { value: "Taken" } });
    fireEvent.click(createButton());

    expect(
      await screen.findByText("Name is already taken"),
    ).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Taken");
    expect(modelPicker()).toHaveTextContent("gpt-4o");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("FirstAgentForm availability", () => {
  it("says when no provider lists a model and offers no create button", () => {
    renderForm([noModels]);

    expect(
      screen.getByText(
        "None of your providers lists a model yet. Add a model to a provider before creating an agent.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create agent" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the full agent form" }),
    ).toBeInTheDocument();
  });

  it("renders nothing for a User who cannot create Agents", () => {
    authState.ownsWorkspace = false;
    renderForm();

    expect(
      screen.queryByText("Create your first agent"),
    ).not.toBeInTheDocument();
  });

  it("submits by keyboard from the name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "agent-1" });
    renderForm();
    const user = setupUser();

    await user.click(nameInput());
    await user.keyboard("{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
