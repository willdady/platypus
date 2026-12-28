import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { blueprintCreateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";
import {
  authMock,
  swrMock,
  push,
  resetFormHarness,
  setDataFor,
  setError,
  setLoading,
  setupUser,
  stubAcceptedSave,
  stubRejectedSave,
  stubSaveSequence,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import { selectOption } from "@/test/test-utils";
import { scopedPath } from "@/lib/api-write";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { BlueprintForm } from "./blueprint-form";

describe("BlueprintForm shared resource groups", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", { results: [] });
  });

  it("doesn't claim a group is empty while its list is still loading", () => {
    setLoading("/organizations/org1/agents");

    render(<BlueprintForm orgId="org1" />);

    expect(
      screen.queryByText("No shared agents in this organization yet."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("No shared skills in this organization yet."),
    ).toBeInTheDocument();
  });

  it("holds the form back until the providers land, so its selects aren't blank", () => {
    setLoading("/organizations/org1/providers");

    render(<BlueprintForm orgId="org1" />);

    expect(screen.getByLabelText("Loading blueprint")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
});

describe("BlueprintForm Workspace settings", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", { results: [] });
  });

  it("labels the workspace context field About this Workspace", () => {
    render(<BlueprintForm orgId="org1" />);

    expect(
      screen.getByLabelText("About this Workspace"),
    ).toHaveAccessibleDescription(
      "Fills in the Workspace's About this Workspace field when the Blueprint is applied.",
    );
  });
});

describe("BlueprintForm form submission", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", { results: [] });
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "b1" });
    render(<BlueprintForm orgId="org1" />);

    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "Starter" } });
    await setupUser().type(name, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, blueprintCreateSchema),
    ).toMatchObject({ name: "Starter" });
  });
});

describe("BlueprintForm save feedback", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", { results: [] });
  });

  it("toasts that the Blueprint was created", async () => {
    stubAcceptedSave({ id: "b1" });
    render(<BlueprintForm orgId="org1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Starter" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Blueprint created"),
    );
    expect(push).toHaveBeenCalledWith("/org1/settings/blueprints");
  });

  it("toasts that the Blueprint was updated", async () => {
    setDataFor("/organizations/org1/blueprints/b1", {
      id: "b1",
      name: "Starter",
      description: null,
      context: null,
      items: [],
      memoryExtractionProviderId: null,
      memoryEmbeddingProviderId: null,
    });
    stubAcceptedSave({ id: "b1" });
    render(<BlueprintForm orgId="org1" blueprintId="b1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Blueprint updated"),
    );
  });

  it("toasts that the Blueprint was deleted", async () => {
    setDataFor("/organizations/org1/blueprints/b1", {
      id: "b1",
      name: "Starter",
      description: null,
      context: null,
      items: [],
      memoryExtractionProviderId: null,
      memoryEmbeddingProviderId: null,
    });
    stubAcceptedSave({});
    render(<BlueprintForm orgId="org1" blueprintId="b1" />);

    fireEvent.click(await screen.findByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Blueprint deleted"),
    );
  });

  it("toasts a non-field save failure instead of showing an inline error", async () => {
    stubRejectedSave("Provider is unavailable", 500);

    render(<BlueprintForm orgId="org1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Starter" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Provider is unavailable"),
    );
    expect(
      screen.queryByText("Provider is unavailable"),
    ).not.toBeInTheDocument();
  });

  it("doesn't carry a failed save's message into later edits or a later save", async () => {
    stubSaveSequence(
      { status: 500, body: { error: "Provider is unavailable" } },
      {
        status: 400,
        body: { error: [{ path: ["name"], message: "Name is taken" }] },
      },
    );

    render(<BlueprintForm orgId="org1" />);
    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "Starter" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Provider is unavailable"),
    );
    expect(
      screen.queryByText("Provider is unavailable"),
    ).not.toBeInTheDocument();

    fireEvent.change(name, { target: { value: "Starter kit" } });
    expect(
      screen.queryByText("Provider is unavailable"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Name is taken")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(
      screen.queryByText("Provider is unavailable"),
    ).not.toBeInTheDocument();
  });
});

describe("BlueprintForm shared resource read failures", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", { results: [] });
  });

  it.each([
    ["agents", "agents", "No shared agents in this organization yet."],
    ["skills", "skills", "No shared skills in this organization yet."],
    ["mcps", "MCP servers", "No shared mcp servers in this organization yet."],
    ["providers", "providers", "No shared providers in this organization yet."],
  ])(
    "shows the %s read failure instead of claiming there are none",
    (collection, subject, noneText) => {
      const key = scopedPath(collection, { orgId: "org1" });
      setDataFor(key, undefined);
      setError(new Error("500"), key);

      render(<BlueprintForm orgId="org1" />);

      expect(
        screen.getByText(new RegExp(`Failed to load ${subject}`)),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
      expect(screen.queryByText(noneText)).not.toBeInTheDocument();
    },
  );
});

describe("BlueprintForm Tier 2 provider slots", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", {
      results: [
        {
          id: "p1",
          name: "OpenAI",
          memoryExtractionModelId: "gpt-4o",
        },
      ],
    });
    setDataFor("/organizations/org1/agents", {
      results: [{ id: "a1", name: "Helper" }],
    });
  });

  const extractionSelect = () =>
    screen.getByRole("combobox", { name: "Memory extraction Provider" });

  const attachProviderAndPickIt = async () => {
    render(<BlueprintForm orgId="org1" />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Starter" },
    });
    expect(extractionSelect()).toBeDisabled();

    fireEvent.click(screen.getByRole("switch", { name: "OpenAI" }));
    await selectOption(extractionSelect(), "OpenAI (gpt-4o)");
    expect(extractionSelect()).toHaveTextContent(/^OpenAI \(gpt-4o\)$/);
  };

  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

  it("saves the attached items and the slot pointing at an attached Provider", async () => {
    const fetchMock = stubAcceptedSave({ id: "bp1" });
    await attachProviderAndPickIt();
    fireEvent.click(screen.getByRole("switch", { name: "Helper" }));
    save();

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/settings/blueprints"),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, blueprintCreateSchema);
    expect(body).toEqual({
      name: "Starter",
      items: [
        { resourceType: "provider", resourceId: "p1" },
        { resourceType: "agent", resourceId: "a1" },
      ],
      context: null,
      memoryExtractionProviderId: "p1",
      memoryEmbeddingProviderId: null,
    });
    expect(body).not.toHaveProperty("taskModelProviderId");
  });

  it("clears a slot when its Provider is detached", async () => {
    const fetchMock = stubAcceptedSave({ id: "bp1" });
    await attachProviderAndPickIt();

    fireEvent.click(screen.getByRole("switch", { name: "OpenAI" }));
    expect(extractionSelect()).toBeDisabled();
    save();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, blueprintCreateSchema),
    ).toMatchObject({
      items: [],
      memoryExtractionProviderId: null,
    });
  });

  it("names an attached provider with the model its slot runs against, in the list and the trigger", async () => {
    setDataFor("/organizations/org1/providers", {
      results: [
        {
          id: "p1",
          name: "OpenAI",
          memoryExtractionModelId: "gpt-4o",
        },
      ],
    });
    render(<BlueprintForm orgId="org1" />);
    fireEvent.click(screen.getByRole("switch", { name: "OpenAI" }));

    const extraction = screen.getByRole("combobox", {
      name: "Memory extraction Provider",
    });
    await selectOption(extraction, "OpenAI (gpt-4o)");

    expect(extraction).toHaveTextContent("OpenAI (gpt-4o)");
  });

  it("retracts a rejected provider's error when the pointer changes", async () => {
    stubRejectedSave([
      { path: ["memoryExtractionProviderId"], message: "Provider unavailable" },
    ]);
    render(<BlueprintForm orgId="org1" />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Starter" },
    });
    fireEvent.click(screen.getByRole("switch", { name: "OpenAI" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Provider unavailable")).toBeInTheDocument();

    await selectOption(extractionSelect(), "OpenAI (gpt-4o)");

    expect(screen.queryByText("Provider unavailable")).not.toBeInTheDocument();
  });
});

describe("BlueprintForm Also attaches", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("blueprints/needs?items=agent%3Aa1", {
      results: [
        { resourceType: "provider", resourceId: "p1", name: "Primary" },
        { resourceType: "skill", resourceId: "s1", name: "Research" },
      ],
    });
    setDataFor("/organizations/org1/providers", { results: [] });
    setDataFor("/organizations/org1/skills", { results: [] });
    setDataFor("/organizations/org1/mcps", { results: [] });
    setDataFor("/organizations/org1/agents", {
      results: [{ id: "a1", name: "Helper" }],
    });
  });

  it("lists the resources a selected Agent needs under Also attaches", async () => {
    render(<BlueprintForm orgId="org1" />);

    fireEvent.click(await screen.findByRole("switch", { name: "Helper" }));

    expect(await screen.findByText("Also attaches")).toBeInTheDocument();
    expect(screen.getByText("Primary")).toBeInTheDocument();
    expect(screen.getByText("Research")).toBeInTheDocument();
  });

  it("shows a read error with a retry when working out Also attaches fails", async () => {
    resetFormHarness();
    setError(new Error("500"), "blueprints/needs?items=agent%3Aa1");
    setDataFor("/organizations/org1/providers", { results: [] });
    setDataFor("/organizations/org1/skills", { results: [] });
    setDataFor("/organizations/org1/mcps", { results: [] });
    setDataFor("/organizations/org1/agents", {
      results: [{ id: "a1", name: "Helper" }],
    });
    render(<BlueprintForm orgId="org1" />);

    fireEvent.click(await screen.findByRole("switch", { name: "Helper" }));

    expect(
      await screen.findByText(
        /Failed to load resources the blueprint also attaches/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("BlueprintForm 5.0 notes", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/organizations/org1/providers", {
      results: [{ id: "p1", name: "OpenAI" }],
    });
    setDataFor("/organizations/org1/agents", { results: [] });
    setDataFor("/organizations/org1/skills", { results: [] });
    setDataFor("/organizations/org1/mcps", { results: [] });
  });

  it("leaves the Memory extraction and embedding providers without the note", async () => {
    render(<BlueprintForm orgId="org1" />);

    expect(
      await screen.findByRole("combobox", {
        name: "Memory extraction Provider",
      }),
    ).not.toHaveAccessibleDescription(/5\.0/);
    expect(
      screen.getByRole("combobox", { name: "Memory embedding Provider" }),
    ).not.toHaveAccessibleDescription(/5\.0/);
  });
});
