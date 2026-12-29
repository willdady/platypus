import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  providerCreateSchema,
  providerTestSchema,
  providerUpdateSchema,
  providerUpdateSchemaFor,
  type Provider,
} from "@platypus/schemas";
import {
  authMock,
  authState,
  swrMock,
  setData,
  setDataFor,
  setError,
  resetFormHarness,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import { expectSentBodyToMatchSchema, selectOption } from "@/test/test-utils";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";
import type { FormDraft } from "@/lib/api-write";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ProviderForm } from "./provider-form";
import { UnsavedChangesProvider } from "./unsaved-changes-guard";

const ACCEPTED_SAVE = { id: "p1", aliasRepoints: [] };

function renderEditForm(
  modelIds: Provider["modelIds"],
  overrides: Partial<Provider> = {},
) {
  setData({
    id: "p1",
    name: "OpenAI",
    providerType: "OpenAI",
    apiKey: "sk-test",
    apiMode: "responses",
    modelIds,
    memoryExtractionModelId: "gpt-4o",
    ...overrides,
  });
  return render(<ProviderForm orgId="org1" providerId="p1" />, {
    wrapper: UnsavedChangesProvider,
  });
}

function unload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function modelCard(id: string) {
  const card = screen
    // why: an open dialog hides the form from the accessibility tree
    .getAllByRole("listitem", { hidden: true })
    .find((li) => within(li).queryByText(id, { selector: "p" }));
  if (!card) throw new Error(`No card for model "${id}"`);
  return card;
}

function openAddDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Add model" }));
  return screen.getByRole("dialog", { name: "Add model" });
}

function openEditDialog(id: string) {
  fireEvent.click(
    within(modelCard(id)).getByRole("button", { name: "Edit model" }),
  );
  return screen.getByRole("dialog", { name: "Edit model" });
}

function type(dialog: HTMLElement, label: string, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), {
    target: { value },
  });
}

async function chooseContextWindow(dialog: HTMLElement, option: string) {
  await selectOption(within(dialog).getByLabelText("Context window"), option);
}

function savedProviderBody(fetchMock: ReturnType<typeof vi.fn>) {
  return expectSentBodyToMatchSchema(fetchMock, providerUpdateSchema);
}

function savedModelIds(fetchMock: ReturnType<typeof vi.fn>) {
  return savedProviderBody(fetchMock).modelIds as ({ id: string } & Record<
    string,
    unknown
  >)[];
}

function save() {
  return fireEvent.click(screen.getByRole("button", { name: "Update" }));
}

beforeEach(() => {
  resetFormHarness();
  setDataFor("/web-backends", { results: [] });
});

describe("ProviderForm form submission", () => {
  beforeEach(() => resetFormHarness());

  it("shows a Shared Bedrock Provider's Base URL when its API key is redacted", () => {
    setData({
      id: "p1",
      name: "Shared Bedrock",
      scope: "organization",
      providerType: "Bedrock",
      apiKeySet: { configured: true },
      region: "us-east-1",
      baseUrl: "https://proxy.example",
      searchSource: "none",
      modelIds: [],
    });

    render(<ProviderForm orgId="org1" workspaceId="ws1" providerId="p1" />);

    const url = screen.getByLabelText("Base URL");
    expect(url).toHaveValue("https://proxy.example");
    expect(url).toBeDisabled();
    expect(screen.getByLabelText("API key")).toHaveValue("");
  });

  it("saves a Bedrock Provider without an API key or custom Base URL", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(
      [{ id: "amazon.nova-lite-v1:0", passthroughFileTypes: [] }],
      {
        providerType: "Bedrock",
        apiKey: "",
        region: "us-east-1",
        searchSource: "none",
      },
    );

    expect(screen.queryByLabelText("Base URL")).not.toBeInTheDocument();
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const payload = expectSentBodyToMatchSchema(
      fetchMock,
      providerUpdateSchemaFor({ allowBedrockAmbientCredentials: true }),
    );
    expect(payload.region).toBe("us-east-1");
    expect(payload).not.toHaveProperty("apiKey");
    expect(payload).not.toHaveProperty("baseUrl");
  });

  it("has no Embedding dimensions field and saves an existing Provider without error", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }], {
      embeddingModelId: "text-embedding-3-small",
    });

    expect(
      screen.queryByLabelText("Embedding dimensions"),
    ).not.toBeInTheDocument();

    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock)).toMatchObject({
      embeddingModelId: "text-embedding-3-small",
    });
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const name = await screen.findByLabelText("Name");
    fireEvent.change(name, { target: { value: "Local" } });
    await setupUser().type(name, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock)).toMatchObject({ name: "Local" });
  });

  it("creates a Provider with a model and its memory extraction pointer", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    render(<ProviderForm orgId="org1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Local" },
    });
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-test" },
    });
    const dialog = openAddDialog();
    type(dialog, "Model ID", "gpt-4o");
    await chooseContextWindow(dialog, "Not sure");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await selectOption(
      screen.getByLabelText("Memory extraction model"),
      "gpt-4o",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = expectSentBodyToMatchSchema(fetchMock, providerCreateSchema);
    expect(body).toMatchObject({
      name: "Local",
      apiKey: "sk-test",
      modelIds: [{ id: "gpt-4o" }],
      memoryExtractionModelId: "gpt-4o",
      memoryExtractionModelSettings: null,
    });
    expect(body).not.toHaveProperty("taskModelSettings");
  });
});

describe("ProviderForm Job settings (ADR-0045)", () => {
  const models = [
    { id: "gpt-4o", passthroughFileTypes: [] },
    { id: "gpt-4o-mini", passthroughFileTypes: [] },
  ];

  function openSettings(label: string) {
    fireEvent.click(screen.getByRole("button", { name: `${label} settings` }));
    return screen.getByRole("dialog", { name: `${label} settings` });
  }

  it("offers the Provider's models and flags a stored id that is not one", async () => {
    renderEditForm(models, { memoryExtractionModelId: "retired-model" });

    const memory = await screen.findByLabelText("Memory extraction model");
    expect(memory).toHaveTextContent("retired-model (not in the model list)");
    expect(
      screen.getByText(/retired-model is not in this provider's model list/),
    ).toBeInTheDocument();

    await selectOption(
      screen.getByLabelText("Memory extraction model"),
      "gpt-4o-mini",
    );
    expect(screen.getByLabelText("Memory extraction model")).toHaveTextContent(
      "gpt-4o-mini",
    );
  });

  it("keeps a stale id on a save that touched something else", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(models, { memoryExtractionModelId: "retired-model" });

    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock)).toMatchObject({
      memoryExtractionModelId: "retired-model",
    });
  });

  it("clears a chosen model back to None, saving an empty id", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(models, { memoryExtractionModelId: "gpt-4o" });

    await selectOption(
      await screen.findByLabelText("Memory extraction model"),
      "None",
    );
    expect(
      screen.getByRole("button", { name: "Memory extraction model settings" }),
    ).toBeDisabled();
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock)).toMatchObject({
      memoryExtractionModelId: "",
    });
  });

  it("disables Settings until a model is chosen", () => {
    render(<ProviderForm orgId="org1" />);
    expect(
      screen.getByRole("button", { name: "Memory extraction model settings" }),
    ).toBeDisabled();
  });

  it("saves the dialog's fields as the block, and loads them back", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(models, {
      memoryExtractionModelSettings: { temperature: 0.2 },
    });
    await screen.findByLabelText("Memory extraction model");

    const dialog = openSettings("Memory extraction model");
    expect(
      screen.getByText(
        "Leave a field empty to send nothing and use the model's own default.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Temperature")).toHaveValue(0.2);
    type(dialog, "Seed", "7");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock)).toMatchObject({
      memoryExtractionModelSettings: { temperature: 0.2, seed: 7 },
    });
  });

  it("stores a block emptied in the dialog as no block", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(models, {
      memoryExtractionModelSettings: { temperature: 0.2 },
    });
    await screen.findByLabelText("Memory extraction model");

    const dialog = openSettings("Memory extraction model");
    type(dialog, "Temperature", "");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock)).toMatchObject({
      memoryExtractionModelSettings: null,
    });
  });

  it("shows a validation error inline and keeps the dialog open", async () => {
    renderEditForm(models);
    await screen.findByLabelText("Memory extraction model");

    const dialog = openSettings("Memory extraction model");
    type(dialog, "Top-p", "2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(within(dialog).getByLabelText("Top-p")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("asks before discarding edits in the model settings dialog", async () => {
    renderEditForm(models, {
      memoryExtractionModelId: "gpt-4o",
      memoryExtractionModelSettings: { temperature: 0.2 },
    });
    await screen.findByLabelText("Memory extraction model");

    const dialog = openSettings("Memory extraction model");
    type(dialog, "Temperature", "0.7");
    fireEvent.keyDown(within(dialog).getByLabelText("Temperature"), {
      key: "Escape",
    });

    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Temperature")).toHaveValue(0.7);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(unload()).toBe(false);
  });

  it("shows Thinking only where the model's Reasoning map declares it", async () => {
    renderEditForm(
      [
        {
          id: "qwen",
          passthroughFileTypes: [],
          reasoning: {
            thinking: { on: { think: true }, off: { think: false } },
          },
        },
        { id: "plain", passthroughFileTypes: [] },
      ],
      {
        apiMode: "chat",
        memoryExtractionModelId: "qwen",
      },
    );
    await screen.findByLabelText("Memory extraction model");

    const qwen = openSettings("Memory extraction model");
    expect(within(qwen).getByLabelText("Thinking")).toBeInTheDocument();
    expect(within(qwen).queryByLabelText("Effort")).not.toBeInTheDocument();
    fireEvent.click(within(qwen).getByRole("button", { name: "Cancel" }));

    await selectOption(
      screen.getByLabelText("Memory extraction model"),
      "plain",
    );
    const plain = openSettings("Memory extraction model");
    expect(within(plain).queryByLabelText("Thinking")).not.toBeInTheDocument();
    expect(within(plain).getByLabelText("Temperature")).toBeInTheDocument();
  });
});

describe("ProviderForm save feedback", () => {
  it("toasts that the Provider was created", async () => {
    stubAcceptedSave(ACCEPTED_SAVE);
    render(<ProviderForm orgId="org1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Local" },
    });
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-test" },
    });
    const dialog = openAddDialog();
    type(dialog, "Model ID", "gpt-4o");
    await chooseContextWindow(dialog, "Not sure");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Memory extraction model"), {
      target: { value: "gpt-4o" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Provider created"),
    );
  });

  it("toasts that the Provider was updated", async () => {
    stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Provider updated"),
    );
  });

  it("stays quiet when a draft is staged on the setup wizard", async () => {
    const write = vi.fn().mockResolvedValue({
      outcome: "success",
      data: undefined,
      revalidateKeys: [],
    });
    render(
      <ProviderForm
        orgId="org1"
        draft={{ write, onBack: vi.fn(), submitText: "Next" }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("toasts that the Provider was deleted", async () => {
    stubAcceptedSave({});
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog", { name: /Delete/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Provider deleted"),
    );
  });

  it("shows a save conflict in the destructive Alert instead of a toast", async () => {
    stubRejectedSave("Used by the Support Agent", 409);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    save();

    expect(await screen.findByText("Used by the Support Agent")).toBeVisible();
    expect(screen.getByText("Couldn't save the provider")).toBeVisible();
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe("ProviderForm API key", () => {
  it("masks the key and reveals it on demand", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const input = screen.getByLabelText("API key");
    expect(input).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show API key" }));
    expect(input).toHaveAttribute("type", "text");
  });

  it("shows a validation error inline, linked to the input", async () => {
    stubRejectedSave([{ path: ["apiKey"], message: "API key is required" }]);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    save();

    expect(await screen.findByText("API key is required")).toBeVisible();
    const input = screen.getByLabelText("API key");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("API key is required");
  });
});

describe("ProviderForm model cards", () => {
  it("shows each model as a card, with no inputs outside a dialog", () => {
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [] },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    expect(modelCard("gpt-4o")).toBeInTheDocument();
    expect(modelCard("o3")).toBeInTheDocument();
    expect(screen.queryByLabelText("Model ID")).not.toBeInTheDocument();
  });

  it("shows the alias as a badge and only the fields that are set", () => {
    renderEditForm([
      {
        id: "gpt-4o",
        alias: "flagship",
        passthroughFileTypes: [
          "image/*",
          "application/pdf",
          "application/vnd.foo",
        ],
        contextWindow: 128000,
        maxOutputTokens: 64000,
      },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    const full = modelCard("gpt-4o");
    expect(within(full).getByText("flagship")).toBeInTheDocument();
    expect(full).toHaveTextContent("Context window: 128k");
    expect(full).toHaveTextContent(
      "Native file types: Images, PDF, application/vnd.foo",
    );
    expect(full).toHaveTextContent("Max output tokens: 64,000");
    expect(full).not.toHaveTextContent("Max text characters per file");

    const bare = modelCard("o3");
    expect(full).not.toHaveTextContent("Context window not set");
    expect(bare).toHaveTextContent("Context window not set");
    expect(bare).not.toHaveTextContent("Native file types");
    expect(bare).not.toHaveTextContent("Max output tokens");
  });

  it("shows an unlisted Context window as its token count", () => {
    renderEditForm([
      { id: "qwen", passthroughFileTypes: [], contextWindow: 131072 },
    ]);

    expect(modelCard("qwen")).toHaveTextContent("Context window: 131,072");
  });

  it("shows a Reasoning map indicator on a model card", () => {
    renderEditForm([
      {
        id: "reasoner",
        passthroughFileTypes: [],
        reasoning: { thinking: { on: { think: true }, off: { think: false } } },
      },
      { id: "plain", passthroughFileTypes: [] },
    ]);

    expect(modelCard("reasoner")).toHaveTextContent("Reasoning map");
    expect(modelCard("plain")).not.toHaveTextContent("Reasoning map");
  });

  it("shows No models yet. for an empty list", () => {
    renderEditForm([]);

    expect(screen.getByText("No models yet.")).toBeInTheDocument();
  });

  it("removes a card straight away, with no confirm dialog", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [] },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    fireEvent.click(
      within(modelCard("gpt-4o")).getByRole("button", { name: "Remove model" }),
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("gpt-4o")).not.toBeInTheDocument();
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)).toEqual([
      { id: "o3", passthroughFileTypes: [] },
    ]);
  });

  it("sends a declared window back unchanged, so it survives a save", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);

    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [], contextWindow: 200000 },
    ]);
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)).toEqual([
      { id: "gpt-4o", passthroughFileTypes: [], contextWindow: 200000 },
    ]);
  });

  it("offers no Edit, Remove or Add model on a read-only provider", () => {
    setData({
      id: "p1",
      name: "Shared",
      providerType: "OpenAI",
      apiMode: "responses",
      scope: "organization",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    render(<ProviderForm orgId="org1" workspaceId="ws1" providerId="p1" />);

    expect(modelCard("gpt-4o")).toBeInTheDocument();
    expect(modelCard("gpt-4o")).not.toHaveTextContent("Context window not set");
    expect(
      screen.queryByRole("button", { name: "Edit model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Test model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/managed at the Organization level/),
    ).toBeInTheDocument();
  });
});

describe("ProviderForm model dialog", () => {
  it("opens Add model with all six fields and appends the card on Add", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);
    expect(unload()).toBe(false);

    const dialog = openAddDialog();
    for (const label of [
      "Model ID",
      "Alias",
      "Context window",
      "Native file types",
      "Max text characters per file",
      "Max output tokens",
    ]) {
      expect(within(dialog).getByLabelText(label)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: `About ${label}` }),
      ).toBeInTheDocument();
    }
    expect(
      within(dialog).queryByLabelText("Other media types"),
    ).not.toBeInTheDocument();

    type(dialog, "Model ID", "o3");
    await chooseContextWindow(dialog, "128k");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(modelCard("o3")).toBeInTheDocument();
    expect(unload()).toBe(true);
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)).toEqual([
      { id: "gpt-4o", passthroughFileTypes: [] },
      { id: "o3", passthroughFileTypes: [], contextWindow: 128000 },
    ]);
  });

  it("opens Edit model pre-filled and updates the card in place on Save", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([
      {
        id: "gpt-4o",
        alias: "flagship",
        passthroughFileTypes: ["image/*"],
        maxExtractedTextChars: 1000,
        maxOutputTokens: 64000,
        contextWindow: 131072,
      },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    const dialog = openEditDialog("gpt-4o");
    expect(within(dialog).getByLabelText("Model ID")).toHaveValue("gpt-4o");
    expect(within(dialog).getByLabelText("Alias")).toHaveValue("flagship");
    expect(within(dialog).getByLabelText("Context window")).toHaveTextContent(
      "Custom",
    );
    expect(
      within(dialog).getByLabelText("Context window in tokens"),
    ).toHaveValue(131072);
    expect(
      within(dialog).getByRole("switch", { name: "Images" }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole("switch", { name: "PDF" }),
    ).not.toBeChecked();
    expect(
      within(dialog).getByLabelText("Max text characters per file"),
    ).toHaveValue(1000);
    expect(within(dialog).getByLabelText("Max output tokens")).toHaveValue(
      64000,
    );

    type(dialog, "Model ID", "gpt-5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock).map((m: { id: string }) => m.id)).toEqual([
      "gpt-5",
      "o3",
    ]);
  });

  it("carries the memory pointer along when its model is renamed", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm(
      [
        { id: "gpt-4o", passthroughFileTypes: [] },
        { id: "o3", passthroughFileTypes: [] },
      ],
      { memoryExtractionModelId: "gpt-4o" },
    );

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Model ID", "gpt-5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock)).toMatchObject({
      memoryExtractionModelId: "gpt-5",
    });
  });

  it("saves the model on Enter without submitting the Provider form", () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    setData({
      id: "p1",
      name: "OpenAI",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    render(<ProviderForm orgId="org1" providerId="p1" />);

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Model ID", "gpt-5");
    fireEvent.submit(within(dialog).getByLabelText("Model ID"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(modelCard("gpt-5")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("focuses Model ID when the dialog opens", () => {
    renderEditForm([]);

    const dialog = openAddDialog();

    expect(within(dialog).getByLabelText("Model ID")).toHaveFocus();
  });

  it("leaves the form clean after Save with nothing changed", () => {
    renderEditForm([
      { id: "gpt-4o", alias: "flagship", passthroughFileTypes: ["image/*"] },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    for (const id of ["gpt-4o", "o3"]) {
      const dialog = openEditDialog(id);
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    }

    expect(unload()).toBe(false);
  });

  it("makes the form dirty on Remove", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(
      within(modelCard("gpt-4o")).getByRole("button", { name: "Remove model" }),
    );

    expect(unload()).toBe(true);
  });

  it("shows a stored listed size on the closed control", () => {
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [], contextWindow: 128000 },
    ]);

    const dialog = openEditDialog("gpt-4o");
    expect(within(dialog).getByLabelText("Context window")).toHaveTextContent(
      "128k",
    );
    expect(
      within(dialog).queryByLabelText("Context window in tokens"),
    ).not.toBeInTheDocument();
  });

  it.each([
    [
      "Cancel",
      (dialog: HTMLElement) =>
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })),
    ],
    [
      "Esc",
      (dialog: HTMLElement) =>
        fireEvent.keyDown(within(dialog).getByLabelText("Model ID"), {
          key: "Escape",
        }),
    ],
  ])("asks before discarding the dialog's edits on %s", (_, close) => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Model ID", "changed");
    close(dialog);

    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Model ID")).toHaveValue("changed");

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Model ID")).toHaveValue("changed");

    close(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(modelCard("gpt-4o")).toBeInTheDocument();
    expect(unload()).toBe(false);
  });

  it("closes the dialog without a prompt when nothing changed", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("blocks Add on an empty Model ID and stages nothing", () => {
    renderEditForm([]);

    const dialog = openAddDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Model ID")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("No models yet.")).toBeInTheDocument();
  });

  it("blocks Add until a Context window or Not sure is chosen", async () => {
    renderEditForm([]);

    const dialog = openAddDialog();
    const field = within(dialog).getByLabelText("Context window");
    expect(field).toHaveTextContent("Choose a size");
    type(dialog, "Model ID", "o3");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(screen.getByText("Choose a size, or Not sure")).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("No models yet.")).toBeInTheDocument();

    await chooseContextWindow(dialog, "Not sure");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(modelCard("o3")).toHaveTextContent("Context window not set");
  });

  it("blocks Save on Custom with no size typed", () => {
    renderEditForm([
      { id: "qwen", passthroughFileTypes: [], contextWindow: 131072 },
    ]);

    const dialog = openEditDialog("qwen");
    type(dialog, "Context window in tokens", "");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("Enter the size in tokens, or choose Not sure"),
    ).toBeInTheDocument();
    expect(modelCard("qwen")).toHaveTextContent("Context window: 131,072");
  });

  it("blocks Save on an out-of-range Context window", () => {
    renderEditForm([
      { id: "qwen", passthroughFileTypes: [], contextWindow: 131072 },
    ]);

    const dialog = openEditDialog("qwen");
    type(dialog, "Context window in tokens", "128");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      within(dialog).getByLabelText("Context window in tokens"),
    ).toHaveAttribute("aria-invalid", "true");
    expect(modelCard("qwen")).toHaveTextContent("Context window: 131,072");
  });

  it("stores the ticked native file types", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    fireEvent.click(within(dialog).getByRole("switch", { name: "PDF" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Images" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].passthroughFileTypes).toEqual([
      "image/*",
      "application/pdf",
    ]);
  });

  it("keeps other media types through an untouched Save", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: ["image/*", "image/png", "*/*"] },
    ]);

    const dialog = openEditDialog("gpt-4o");
    expect(
      within(dialog).getByRole("switch", { name: "Images" }),
    ).toBeChecked();
    expect(within(dialog).getByLabelText("Other media types")).toHaveValue(
      "image/png, */*",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].passthroughFileTypes).toEqual([
      "image/*",
      "image/png",
      "*/*",
    ]);
  });

  it("leaves the form clean on an untouched Save of types out of toggle order", () => {
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: ["application/pdf", "image/*"] },
    ]);

    const dialog = openEditDialog("gpt-4o");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(unload()).toBe(false);
  });

  it("parses comma-separated other media types under Advanced settings", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Advanced settings" }),
    );
    type(dialog, "Other media types", "image/png, , application/vnd.foo,");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].passthroughFileTypes).toEqual([
      "image/png",
      "application/vnd.foo",
    ]);
  });

  it("stores no native file types when nothing is ticked", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: ["image/*"] }]);

    const dialog = openEditDialog("gpt-4o");
    fireEvent.click(within(dialog).getByRole("switch", { name: "Images" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].passthroughFileTypes).toEqual([]);
  });

  it("clears a declared output ceiling when the input is emptied", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [], maxOutputTokens: 64000 },
    ]);

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Max output tokens", "");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0]).not.toHaveProperty("maxOutputTokens");
  });

  it.each([
    {
      field: "maxOutputTokens",
      label: "Max output tokens",
      typed: "1e5",
      sent: 100_000,
    },
    {
      field: "maxExtractedTextChars",
      label: "Max text characters per file",
      typed: "2e4",
      sent: 20_000,
    },
  ])(
    "sends $label typed as $typed as the number it denotes",
    async ({ field, label, typed, sent }) => {
      const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
      renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

      const dialog = openEditDialog("gpt-4o");
      type(dialog, label, typed);
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      save();

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(savedModelIds(fetchMock)[0][field]).toBe(sent);
    },
  );

  it("rejects a fractional Max output tokens in the dialog", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Max output tokens", "1.9");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(within(dialog).getByLabelText("Max output tokens")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("stages a model from the wizard's draft step", async () => {
    const write = vi.fn<FormDraft["write"]>().mockResolvedValue({
      outcome: "success",
      data: undefined,
      revalidateKeys: [],
    });
    render(
      <ProviderForm
        orgId="org1"
        draft={{ write, onBack: vi.fn(), submitText: "Next" }}
      />,
    );

    const dialog = openAddDialog();
    type(dialog, "Model ID", "gpt-4o");
    await chooseContextWindow(dialog, "Not sure");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(write.mock.calls[0][0].modelIds).toEqual([
      { id: "gpt-4o", passthroughFileTypes: [] },
    ]);
  });
});

describe("ProviderForm switching Providers", () => {
  it("repopulates every field when the reader switches to another Provider, even from an already-warm cache", () => {
    setData({
      id: "p1",
      name: "OpenAI provider",
      providerType: "OpenAI",
      apiKey: "sk-p1",
      baseUrl: "https://p1.example.com",
      apiMode: "responses",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    const { rerender } = render(<ProviderForm orgId="org1" providerId="p1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("OpenAI provider");
    expect(modelCard("gpt-4o")).toBeInTheDocument();

    setData({
      id: "p2",
      name: "Anthropic provider",
      providerType: "Anthropic",
      apiKey: "sk-p2",
      baseUrl: "https://p2.example.com",
      apiMode: "responses",
      modelIds: [{ id: "claude-opus", passthroughFileTypes: [] }],
      memoryExtractionModelId: "claude-opus",
    });
    rerender(<ProviderForm orgId="org1" providerId="p2" />);

    expect(screen.getByLabelText("Name")).toHaveValue("Anthropic provider");
    expect(screen.getByLabelText("API key")).toHaveValue("sk-p2");
    expect(screen.getByLabelText("Base URL")).toHaveValue(
      "https://p2.example.com",
    );
    expect(modelCard("claude-opus")).toBeInTheDocument();
  });

  it("does not clobber an in-progress edit when the same Provider's data revalidates", () => {
    const provider = {
      id: "p1",
      name: "OpenAI provider",
      providerType: "OpenAI",
      apiKey: "sk-p1",
      apiMode: "responses",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    } as unknown as Provider;
    setData(provider);
    const { rerender } = render(<ProviderForm orgId="org1" providerId="p1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My edited name" },
    });

    setData({ ...provider });
    rerender(<ProviderForm orgId="org1" providerId="p1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("My edited name");
  });
});

describe("ProviderForm validation errors on model cards", () => {
  const threeModels = () => [
    { id: "a", passthroughFileTypes: [] },
    { id: "b", alias: "dup", passthroughFileTypes: [] },
    { id: "c", alias: "DUP", passthroughFileTypes: [] },
  ];

  it("marks every rejected card invalid with its own message", async () => {
    stubRejectedSave([
      { path: ["modelIds", 1, "alias"], message: "Alias 'dup' duplicates" },
      { path: ["modelIds", 2, "alias"], message: "Alias 'DUP' duplicates" },
    ]);

    renderEditForm(threeModels());
    save();

    expect(
      await within(modelCard("b")).findByText("Alias 'dup' duplicates"),
    ).toBeInTheDocument();
    expect(modelCard("c")).toHaveTextContent("Alias 'DUP' duplicates");
    expect(modelCard("a")).not.toHaveAttribute("data-invalid", "true");
    expect(modelCard("b")).toHaveAttribute("data-invalid", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a card's field error on the matching field in its Edit dialog", async () => {
    stubRejectedSave([
      { path: ["modelIds", 1, "alias"], message: "Alias 'dup' duplicates" },
    ]);

    renderEditForm(threeModels());
    save();
    await within(modelCard("b")).findByText("Alias 'dup' duplicates");

    const dialog = openEditDialog("b");
    expect(within(dialog).getByLabelText("Alias")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Model ID")).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(dialog).toHaveTextContent("Alias 'dup' duplicates");
  });

  it("does not repeat a card's message against the Models field", async () => {
    stubRejectedSave([
      { path: ["modelIds", 1, "alias"], message: "Alias 'dup' duplicates" },
    ]);

    renderEditForm(threeModels());
    save();

    await waitFor(() =>
      expect(screen.getAllByText("Alias 'dup' duplicates")).toHaveLength(1),
    );
  });

  it("still shows an error reported against the list itself", async () => {
    stubRejectedSave([
      { path: ["modelIds"], message: "At least one model is required" },
    ]);

    renderEditForm([]);
    save();

    expect(
      await screen.findByText("At least one model is required"),
    ).toBeInTheDocument();
  });

  it("leaves Save usable after a rejection, so the retry is one click", async () => {
    stubRejectedSave([
      { path: ["modelIds", 1, "alias"], message: "Alias 'dup' duplicates" },
    ]);

    renderEditForm(threeModels());
    save();

    expect(
      await screen.findByText("Alias 'dup' duplicates"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toBeEnabled();
  });

  it.each([
    [
      "edit",
      () => {
        const dialog = openEditDialog("b");
        type(dialog, "Alias", "unique");
        fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      },
    ],
    [
      "remove",
      () =>
        fireEvent.click(
          within(modelCard("a")).getByRole("button", { name: "Remove model" }),
        ),
    ],
    [
      "add",
      async () => {
        const dialog = openAddDialog();
        type(dialog, "Model ID", "d");
        await chooseContextWindow(dialog, "Not sure");
        fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
      },
    ],
  ])(
    "retracts the card errors once a change is staged (%s)",
    async (_, stage: () => void | Promise<void>) => {
      stubRejectedSave([
        { path: ["modelIds", 1, "alias"], message: "Alias 'dup' duplicates" },
        { path: ["modelIds", 2, "alias"], message: "Alias 'DUP' duplicates" },
      ]);

      renderEditForm(threeModels());
      save();
      await screen.findByText("Alias 'dup' duplicates");

      await stage();

      expect(
        screen.queryByText("Alias 'dup' duplicates"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("Alias 'DUP' duplicates"),
      ).not.toBeInTheDocument();
    },
  );
});

describe("ProviderForm headers", () => {
  const openAdvanced = () =>
    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));

  const renderProvider = (overrides: Partial<Provider> = {}) =>
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }], overrides);

  const headerName = (n: number) =>
    screen.getByRole("textbox", { name: `Header ${n} name` });
  const headerValue = (n: number) =>
    screen.getByRole("textbox", { name: `Header ${n} value` });

  it("loads a saved Provider's headers as name and value rows", () => {
    renderProvider({ headers: { "X-Api": "1", "X-Org": "acme" } });

    openAdvanced();

    expect(headerName(1)).toHaveValue("X-Api");
    expect(headerValue(1)).toHaveValue("1");
    expect(headerName(2)).toHaveValue("X-Org");
    expect(headerValue(2)).toHaveValue("acme");
  });

  it("saves the rows as the same header map the API stores", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({ headers: { "X-Api": "1" } });

    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(headerName(2), { target: { value: "X-Org" } });
    fireEvent.change(headerValue(2), { target: { value: "acme" } });
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock).headers).toEqual({
      "X-Api": "1",
      "X-Org": "acme",
    });
  });

  it("drops a row with no name instead of saving an empty header name", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({ headers: { "X-Api": "1" } });

    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(headerValue(2), { target: { value: "orphan" } });
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock).headers).toEqual({ "X-Api": "1" });
  });

  it("clears the stored headers when every row is removed", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({ headers: { "X-Api": "1" } });

    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Remove header" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock).headers).toEqual({});
  });

  it("rejects duplicate header names before saving and clears the error after editing", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({ headers: { "X-Trace": "first" } });

    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(headerName(2), { target: { value: "x-trace" } });
    fireEvent.change(headerValue(2), { target: { value: "second" } });
    save();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(
      screen.getByText(
        'Duplicate header name "x-trace". Header names are case-insensitive, so each one may appear once.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Headers" })).toHaveAttribute(
      "data-invalid",
      "true",
    );

    fireEvent.change(headerName(2), { target: { value: "X-Request-Id" } });

    expect(screen.queryByText(/Duplicate header name/)).not.toBeInTheDocument();
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedProviderBody(fetchMock).headers).toEqual({
      "X-Trace": "first",
      "X-Request-Id": "second",
    });
  });

  it("runs the header check before opening the embedding-change dialog", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({
      embeddingModelId: "text-embedding-3-small",
      headers: { "X-Trace": "first" },
    });

    fireEvent.change(screen.getByLabelText("Embedding model ID"), {
      target: { value: "text-embedding-3-large" },
    });

    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(headerName(2), { target: { value: "x-trace" } });
    fireEvent.change(headerValue(2), { target: { value: "second" } });
    save();

    expect(
      await screen.findByText(/Duplicate header name "x-trace"/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Embedding configuration changed" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("warns that search uses keywords until recaps are embedded again after an embedding change", async () => {
    stubAcceptedSave(ACCEPTED_SAVE);
    renderProvider({
      embeddingModelId: "text-embedding-3-small",
    });

    fireEvent.change(screen.getByLabelText("Embedding model ID"), {
      target: { value: "text-embedding-3-large" },
    });
    save();

    const dialog = await screen.findByRole("dialog", {
      name: "Embedding configuration changed",
    });
    expect(dialog).toHaveTextContent(
      "Changing the embedding model clears nothing. Until recaps are embedded again, Memory search uses keywords only for workspaces using this provider.",
    );
    expect(dialog).not.toHaveTextContent("dimensions");
  });

  it("shows a headers error from the API and retracts it on a row edit", async () => {
    stubRejectedSave([
      {
        path: ["headers"],
        message: "Header values may only use the ${SESSION_ID} placeholder",
      },
    ]);
    renderProvider({ headers: { "X-Api": "1" } });

    openAdvanced();
    save();

    expect(
      await screen.findByText(
        "Header values may only use the ${SESSION_ID} placeholder",
      ),
    ).toBeInTheDocument();

    fireEvent.change(headerValue(1), { target: { value: "2" } });

    expect(
      screen.queryByText(
        "Header values may only use the ${SESSION_ID} placeholder",
      ),
    ).not.toBeInTheDocument();
  });
});

describe("ProviderForm Models", () => {
  it("names the Models group and its list", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const group = screen.getByRole("group", { name: "Models" });
    expect(within(group).getByText("gpt-4o")).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: "Add model" }),
    ).toBeInTheDocument();
  });
});

describe("ProviderForm extra body", () => {
  const renderOpenRouter = () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }], {
      name: "OpenRouter provider",
      providerType: "OpenRouter",
    });
    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
  };

  it("saves Extra body as the JSON object typed into it", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderOpenRouter();

    fireEvent.change(screen.getByLabelText("Extra body"), {
      target: { value: '{"customField": "value"}' },
    });
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock).extraBody).toEqual({
      customField: "value",
    });
  });

  it("still refuses invalid JSON and re-enables Save once it is fixed", () => {
    renderOpenRouter();
    const saveButton = screen.getByRole("button", { name: "Update" });
    expect(saveButton).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Extra body"), {
      target: { value: "{ not json" },
    });

    expect(screen.getByText("Invalid JSON")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Extra body"), {
      target: { value: "{}" },
    });

    expect(screen.queryByText("Invalid JSON")).not.toBeInTheDocument();
    expect(saveButton).toBeEnabled();
  });
});

describe("ProviderForm Web search selector", () => {
  const CATALOG = [
    { backend: "acme-search.searx", name: "SearXNG", plugin: "acme-search" },
  ];

  const renderWithAdvancedOpen = (overrides: Partial<Provider>) => {
    setData({
      id: "p1",
      name: "vLLM",
      providerType: "OpenAI",
      apiMode: "chat",
      apiKey: "sk-test",
      searchSource: "native",
      modelIds: [{ id: "qwen", passthroughFileTypes: [] }],
      memoryExtractionModelId: "qwen",
      ...overrides,
    });
    const result = render(<ProviderForm orgId="org1" providerId="p1" />);
    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
    return result;
  };

  const searchSelect = () =>
    screen.queryByRole("combobox", { name: "Web search" });

  it("offers the installed backends, annotated with the plugin that contributed them", () => {
    setDataFor("/web-backends", { results: CATALOG });
    renderWithAdvancedOpen({
      searchSource: "acme-search.searx",
    });

    expect(searchSelect()).toHaveTextContent("SearXNG (acme-search)");
  });

  it("omits the built-in search option for a Provider with no native search", () => {
    renderWithAdvancedOpen({ searchSource: "none" });

    expect(searchSelect()).not.toHaveTextContent("built-in search");
  });

  it("offers the built-in search option for a Provider that has native search", () => {
    renderWithAdvancedOpen({ apiMode: "responses" });

    expect(searchSelect()).toHaveTextContent("The provider's built-in search");
  });

  it.each<{ name: string; overrides: Partial<Provider> }>([
    { name: "a chat-mode OpenAI Provider", overrides: {} },
    {
      name: "Bedrock",
      overrides: { providerType: "Bedrock" },
    },
  ])(
    "names a stale native selection as unavailable, for $name",
    ({ overrides }) => {
      renderWithAdvancedOpen(overrides);

      expect(searchSelect()).toHaveTextContent(
        "The provider's built-in search (unavailable here)",
      );
    },
  );

  it("asks for a valid search source before saving or testing a stale native selection", () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);

    renderWithAdvancedOpen({});
    expect(
      screen.getByText("Built-in search is unavailable"),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "warning",
    );
    const updateButton = screen.getByRole("button", { name: "Update" });
    expect(updateButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "Test model" })).toBeDisabled();
    fireEvent.submit(updateButton);

    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stores none when the reader picks it on a Provider with no native search", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);

    renderWithAdvancedOpen({});

    await selectOption(searchSelect()!, "None");
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedProviderBody(fetchMock).searchSource).toBe("none");
  });

  it("selects None when Provider type loses native search", async () => {
    renderWithAdvancedOpen({ apiMode: "responses", searchSource: "native" });
    expect(searchSelect()).toHaveTextContent("The provider's built-in search");

    await selectOption("OpenAI", "Bedrock");

    expect(searchSelect()).toHaveTextContent("None");
  });

  it("restores a selected built-in search when API mode regains native search", async () => {
    renderWithAdvancedOpen({ apiMode: "chat", searchSource: "native" });
    expect(searchSelect()).toHaveTextContent("unavailable here");

    await selectOption("Chat Completions", "Responses");

    expect(searchSelect()).toHaveTextContent("The provider's built-in search");
    expect(searchSelect()).not.toHaveTextContent("unavailable here");
  });

  it("shows a stored backend the catalog no longer lists, and names it as missing", () => {
    renderWithAdvancedOpen({ searchSource: "gone.searx" });

    expect(searchSelect()).toHaveTextContent("gone.searx (not installed)");
  });

  it("keeps the field and says so when the catalog could not be loaded", () => {
    setError(new Error("500"), "/web-backends");
    renderWithAdvancedOpen({});

    expect(searchSelect()).not.toBeNull();
    expect(
      screen.getByText(/Couldn't load Web-search backends/),
    ).toBeInTheDocument();
  });

  it("does not call a stored backend uninstalled when the catalog failed", () => {
    setError(new Error("500"), "/web-backends");
    renderWithAdvancedOpen({
      searchSource: "acme-search.searx",
    });

    expect(searchSelect()).toHaveTextContent("acme-search.searx");
    expect(searchSelect()).not.toHaveTextContent("not installed");
  });

  it.each(["acme-search.searx", "none"])(
    "round-trips %s through a save",
    async (searchSource) => {
      setDataFor("/web-backends", { results: CATALOG });
      const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);

      renderWithAdvancedOpen({ searchSource });
      save();

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(savedProviderBody(fetchMock).searchSource).toBe(searchSource);
    },
  );
});

describe("ProviderForm Test action", () => {
  const SUCCESS = {
    success: true,
    modelId: "gpt-4o",
    sessionIdSubstituted: false,
  };

  const testButton = (id: string) =>
    within(modelCard(id)).getByRole("button", { name: "Test model" });

  it("shows the result inline on the card that was tested", async () => {
    stubAcceptedSave(SUCCESS);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [] },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    fireEvent.click(testButton("gpt-4o"));

    expect(
      await within(modelCard("gpt-4o")).findByText("Connection successful"),
    ).toBeInTheDocument();
    expect(
      within(modelCard("o3")).queryByText("Connection successful"),
    ).not.toBeInTheDocument();
  });

  it("sends connection fields and the selected search source with the model to test", async () => {
    const fetchMock = stubAcceptedSave(SUCCESS);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://unsaved.example/v1" },
    });
    fireEvent.click(testButton("gpt-4o"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe("http://test/organizations/org1/providers/test");
    const body = expectSentBodyToMatchSchema(fetchMock, providerTestSchema);
    expect(body).toEqual(
      expect.objectContaining({
        apiKey: "sk-test",
        baseUrl: "https://unsaved.example/v1",
        modelId: "gpt-4o",
        searchSource: "native",
      }),
    );
    expect(body).not.toHaveProperty("memoryExtractionModelId");
  });

  it("does not test a Provider with duplicate header names", () => {
    const fetchMock = stubAcceptedSave(SUCCESS);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }], {
      headers: { "X-Trace": "first" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: "x-trace" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 value" }), {
      target: { value: "second" },
    });

    fireEvent.click(testButton("gpt-4o"));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Duplicate header name "x-trace". Header names are case-insensitive, so each one may appear once.',
      ),
    ).toBeInTheDocument();
  });

  it("reports a request the API refused as not run, not as a Provider error", async () => {
    stubRejectedSave([{ path: ["apiKey"], message: "API key is required" }]);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));

    const card = modelCard("gpt-4o");
    expect(
      await within(card).findByText("Could not run the test"),
    ).toBeInTheDocument();
    expect(within(card).getByText("API key is required")).toBeInTheDocument();
    expect(within(card).queryByText("Unknown error")).not.toBeInTheDocument();
  });

  it("reports a failed test as its class, with the Provider's message", async () => {
    stubAcceptedSave({
      success: false,
      modelId: "gpt-4o",
      failureClass: "api-key-rejected",
      message: "Incorrect API key provided: sk-test.",
      sessionIdSubstituted: false,
    });
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));

    const card = modelCard("gpt-4o");
    expect(
      await within(card).findByText("API key rejected"),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("Incorrect API key provided: sk-test."),
    ).toBeInTheDocument();
  });

  it("presents a rate limit as a warning rather than an error", async () => {
    stubAcceptedSave({
      success: false,
      modelId: "gpt-4o",
      failureClass: "rate-limited",
      message: "Rate limit reached.",
      sessionIdSubstituted: false,
    });
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));

    const alert = await within(modelCard("gpt-4o")).findByRole("alert");
    expect(alert).toHaveTextContent("Reachable but rate limited");
    expect(alert).toHaveAttribute("data-variant", "warning");
  });

  it("says when a header's ${SESSION_ID} placeholder was replaced", async () => {
    stubAcceptedSave({ ...SUCCESS, sessionIdSubstituted: true });
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));

    expect(
      await within(modelCard("gpt-4o")).findByText(
        "${SESSION_ID} in the headers was replaced with a fixed test id for this request.",
      ),
    ).toBeInTheDocument();
  });

  it("drops a verdict whose config changed while the probe ran", async () => {
    const { resolve } = stubPendingSave(SUCCESS);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    resolve();

    await waitFor(() => expect(testButton("gpt-4o")).toBeEnabled());
    expect(screen.queryByText("Connection successful")).not.toBeInTheDocument();
  });

  it("clears every result when a Provider field changes", async () => {
    stubAcceptedSave(SUCCESS);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));
    await within(modelCard("gpt-4o")).findByText("Connection successful");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });

    expect(screen.queryByText("Connection successful")).not.toBeInTheDocument();
  });

  it("dismisses one model's result", async () => {
    stubAcceptedSave(SUCCESS);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    fireEvent.click(testButton("gpt-4o"));
    await within(modelCard("gpt-4o")).findByText("Connection successful");

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss test result" }),
    );

    expect(screen.queryByText("Connection successful")).not.toBeInTheDocument();
  });

  it("clears only the edited model's result", async () => {
    stubAcceptedSave(SUCCESS);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [] },
      { id: "o3", passthroughFileTypes: [] },
    ]);

    fireEvent.click(testButton("gpt-4o"));
    await within(modelCard("gpt-4o")).findByText("Connection successful");
    fireEvent.click(testButton("o3"));
    await within(modelCard("o3")).findByText("Connection successful");

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Alias", "flagship");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      within(modelCard("gpt-4o")).queryByText("Connection successful"),
    ).not.toBeInTheDocument();
    expect(
      within(modelCard("o3")).getByText("Connection successful"),
    ).toBeInTheDocument();
  });

  it("is read-only for a Workspace Owner without the delegation", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      providerSelfManagement: false,
      mcpSelfManagement: false,
    };
    setData({
      id: "p1",
      name: "Workspace provider",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses",
      scope: "workspace",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    render(<ProviderForm orgId="org1" workspaceId="ws1" providerId="p1" />);

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(/Owner-managed Providers are turned off/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByLabelText("API key")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Test model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add model" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/ }),
    ).not.toBeInTheDocument();
  });

  it("shows a read-only create form to an undelegated Workspace Owner", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      providerSelfManagement: false,
      mcpSelfManagement: false,
    };
    render(<ProviderForm orgId="org1" workspaceId="ws1" />);

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(/Owner-managed Providers are turned off/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("offers no Test button on the Organization surface to a non-admin", () => {
    authState.actor = "org-member";
    setData({
      id: "p1",
      name: "Org provider",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses",
      scope: "organization",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    render(<ProviderForm orgId="org1" providerId="p1" />);

    expect(
      screen.queryByRole("button", { name: "Test model" }),
    ).not.toBeInTheDocument();
  });

  it("offers Test to a Workspace Owner who was delegated Provider management", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      providerSelfManagement: true,
      mcpSelfManagement: false,
    };
    setData({
      id: "p1",
      name: "Workspace provider",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses",
      scope: "workspace",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
    });
    render(<ProviderForm orgId="org1" workspaceId="ws1" providerId="p1" />);

    expect(
      screen.getByRole("button", { name: "Test model" }),
    ).toBeInTheDocument();
  });
});

describe("ProviderForm embedding test action", () => {
  const EMBEDDING = "text-embedding-3-small";
  const success = (dimensions = 1536) => ({
    success: true,
    modelId: EMBEDDING,
    dimensions,
    sessionIdSubstituted: false,
  });

  const embeddingTestButton = () =>
    screen.getByRole("button", { name: "Test embedding model" });

  it("hides embedding fields and the test action on a legacy Anthropic Provider", () => {
    renderWithEmbedding({ providerType: "Anthropic" });

    expect(
      screen.queryByLabelText("Embedding model ID"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Test embedding model" }),
    ).not.toBeInTheDocument();
  });

  const renderWithEmbedding = (overrides: Partial<Provider> = {}) =>
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }], {
      embeddingModelId: EMBEDDING,
      ...overrides,
    });

  it("sends the typed id and kind unsaved", async () => {
    const fetchMock = stubAcceptedSave(success());
    renderWithEmbedding();

    fireEvent.click(embeddingTestButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, providerTestSchema);
    expect(body).toEqual(
      expect.objectContaining({
        kind: "embedding",
        modelId: EMBEDDING,
      }),
    );
  });

  it("tests the embedding model with an empty Models list", async () => {
    const fetchMock = stubAcceptedSave(success());
    renderEditForm([], {
      embeddingModelId: EMBEDDING,
    });

    fireEvent.click(embeddingTestButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, providerTestSchema);
    expect(body).toEqual(
      expect.objectContaining({ kind: "embedding", modelId: EMBEDDING }),
    );
    expect(body).not.toHaveProperty("modelIds");
  });

  it("names the model and the dimensions the Provider returned", async () => {
    stubAcceptedSave(success(1536));
    renderWithEmbedding();

    fireEvent.click(embeddingTestButton());

    expect(
      await screen.findByText("Embedding connection successful"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `The Provider answered on ${EMBEDDING} and returned 1536 dimensions.`,
      ),
    ).toBeInTheDocument();
  });

  it("reports the returned dimensions without warning about a mismatch", async () => {
    stubAcceptedSave(success(3072));
    renderWithEmbedding();

    fireEvent.click(embeddingTestButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Embedding connection successful");
    expect(alert).toHaveTextContent(
      `The Provider answered on ${EMBEDDING} and returned 3072 dimensions.`,
    );
    expect(alert).not.toHaveTextContent("Embedding dimensions differ");
    expect(alert).toHaveAttribute("data-variant", "success");
  });

  it("says plainly when the Provider type has no embedding model", async () => {
    stubAcceptedSave({
      success: false,
      modelId: EMBEDDING,
      failureClass: "embeddings-unsupported",
      message: "Provider type 'Anthropic' does not support text embeddings.",
      sessionIdSubstituted: false,
    });
    renderWithEmbedding();

    fireEvent.click(embeddingTestButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Embeddings not supported");
    expect(alert).toHaveTextContent(
      "Provider type 'Anthropic' does not support text embeddings.",
    );
    expect(alert).toHaveAttribute("data-variant", "destructive");
  });

  it("disables the test while the Embedding model ID is empty", () => {
    renderWithEmbedding({ embeddingModelId: null });

    expect(embeddingTestButton()).toBeDisabled();
  });

  it("clears the embedding verdict when any field changes", async () => {
    stubAcceptedSave(success());
    renderWithEmbedding();

    fireEvent.click(embeddingTestButton());
    await screen.findByText("Embedding connection successful");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });

    expect(
      screen.queryByText("Embedding connection successful"),
    ).not.toBeInTheDocument();
  });

  it("hides the test from a caller who cannot configure providers", () => {
    authState.actor = "org-member";
    renderWithEmbedding();

    expect(
      screen.queryByRole("button", { name: "Test embedding model" }),
    ).not.toBeInTheDocument();
  });

  it("hides the test on a read-only Organization-shared Provider", () => {
    setData({
      id: "p1",
      name: "Shared",
      providerType: "OpenAI",
      apiKey: "sk-test",
      apiMode: "responses",
      scope: "organization",
      modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
      memoryExtractionModelId: "gpt-4o",
      embeddingModelId: EMBEDDING,
    });
    render(<ProviderForm orgId="org1" workspaceId="ws1" providerId="p1" />);

    expect(
      screen.queryByRole("button", { name: "Test embedding model" }),
    ).not.toBeInTheDocument();
  });
});

describe("ProviderForm model dialog Reasoning map", () => {
  const MAP = { thinking: { on: { think: true }, off: { think: false } } };

  const openReasoning = (dialog: HTMLElement) =>
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Advanced settings" }),
    );

  it("keeps a stored map through an unrelated edit", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([
      { id: "gpt-4o", passthroughFileTypes: [], reasoning: MAP },
    ]);

    const dialog = openEditDialog("gpt-4o");
    type(dialog, "Alias", "fast");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].reasoning).toEqual(MAP);
  });

  it("reopens Advanced settings when a refused map is hidden", () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    openReasoning(dialog);
    type(dialog, "Reasoning map", "{ nope");
    openReasoning(dialog);
    expect(
      within(dialog).queryByLabelText("Reasoning map"),
    ).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(within(dialog).getByLabelText("Reasoning map")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("saves a good map", async () => {
    const fetchMock = stubAcceptedSave(ACCEPTED_SAVE);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    openReasoning(dialog);
    type(dialog, "Reasoning map", JSON.stringify(MAP));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedModelIds(fetchMock)[0].reasoning).toEqual(MAP);
  });

  it.each([
    ["not JSON", "{ thinking:", /not valid JSON/],
    [
      "a reserved key",
      JSON.stringify({ always: { messages: [] } }),
      /always cannot set "messages"/,
    ],
  ])("shows an inline error for a map that is %s", (_, text, message) => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const dialog = openEditDialog("gpt-4o");
    openReasoning(dialog);
    type(dialog, "Reasoning map", text);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(within(dialog).getByText(message)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Reasoning map")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
});

describe("ProviderForm API mode placement", () => {
  it("keeps API mode in Advanced settings until Base URL is filled, then moves it below Base URL with its value", async () => {
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    expect(
      screen.queryByRole("combobox", { name: "API mode" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
    const apiMode = screen.getByRole("combobox", { name: "API mode" });
    expect(apiMode).toHaveTextContent("Responses");
    await selectOption(apiMode, "Chat Completions");
    expect(apiMode).toHaveTextContent("Chat Completions");

    const baseUrl = screen.getByLabelText("Base URL");
    fireEvent.change(baseUrl, {
      target: { value: "http://localhost:11434/v1" },
    });

    const moved = screen.getByRole("combobox", { name: "API mode" });
    expect(screen.getAllByRole("combobox", { name: "API mode" })).toHaveLength(
      1,
    );
    expect(moved).toHaveTextContent("Chat Completions");
    expect(
      baseUrl.compareDocumentPosition(moved) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      moved.compareDocumentPosition(
        screen.getByRole("group", { name: "Models" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
    expect(
      screen.getByRole("combobox", { name: "API mode" }),
    ).toBeInTheDocument();

    fireEvent.change(baseUrl, { target: { value: "" } });
    expect(
      screen.queryByRole("combobox", { name: "API mode" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
    expect(
      screen.getByRole("combobox", { name: "API mode" }),
    ).toHaveTextContent("Chat Completions");
  });

  it("shows API mode below Base URL on an edit with a saved Base URL", () => {
    renderEditForm([{ id: "qwen", passthroughFileTypes: [] }], {
      baseUrl: "http://localhost:11434/v1",
      apiMode: "chat",
    });

    expect(
      screen.getByRole("button", { name: "Advanced settings" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("combobox", { name: "API mode" }),
    ).toHaveTextContent("Chat Completions");
  });

  it("opens Advanced settings when a field inside it has an error", async () => {
    stubRejectedSave([
      { path: ["securityGuardrails"], message: "Security guardrails too long" },
    ]);
    renderEditForm([{ id: "gpt-4o", passthroughFileTypes: [] }]);

    const trigger = screen.getByRole("button", { name: "Advanced settings" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    save();

    expect(
      await screen.findByText("Security guardrails too long"),
    ).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });
});
