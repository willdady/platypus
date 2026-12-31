import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { skillCreateSchema, SKILL_NAME_MAX_LENGTH } from "@platypus/schemas";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";
import {
  authMock,
  authState,
  swrMock,
  resetFormHarness,
  setDataFor,
  setError,
  setLoading,
  setupUser,
  stubAcceptedSave,
  toastSuccess,
} from "@/test/form-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);
vi.mock("@/components/skill-bundle", () => ({
  SkillBundleCard: ({ readOnly }: { readOnly?: boolean }) => (
    <div data-testid="skill-bundle" data-readonly={String(Boolean(readOnly))} />
  ),
}));

import { SkillForm } from "./skill-form";

function renderEditForm() {
  setDataFor("/skills/s1", {
    id: "s1",
    workspaceId: "ws1",
    name: "my-skill",
    description: "A long enough description for the skill.",
    body: "A long enough body for the skill.",
    argumentHint: null,
    disableModelInvocation: false,
    agentIds: ["a1"],
  });
  setDataFor("/agents", {
    results: [{ id: "a1", name: "Helper", description: "" }],
  });
  return render(<SkillForm orgId="o1" workspaceId="ws1" skillId="s1" />);
}

describe("SkillForm form submission", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/agents", { results: [] });
  });

  it("caps the Name field at the schema limit", () => {
    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "maxlength",
      String(SKILL_NAME_MAX_LENGTH),
    );
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "s1" });
    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "new-skill" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "A long enough description for the skill." },
    });
    fireEvent.change(screen.getByLabelText("Body"), {
      target: { value: "A long enough body for the skill." },
    });
    await setupUser().type(screen.getByLabelText("Name"), "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, skillCreateSchema),
    ).toMatchObject({ name: "new-skill" });
  });
});

describe("SkillForm Agent choices", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("keeps a hidden Workspace Agent in the Agent choices", () => {
    setDataFor("/agents", {
      results: [
        {
          id: "a1",
          name: "Hidden Helper",
          description: "",
          scope: "workspace",
          isHidden: true,
        },
      ],
    });

    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    expect(
      screen.getByRole("switch", { name: /Hidden Helper/ }),
    ).toBeInTheDocument();
  });

  it("offers only Workspace Agents, not Shared Organization Agents", () => {
    setDataFor("/agents", {
      results: [
        {
          id: "a1",
          name: "Workspace Helper",
          description: "",
          scope: "workspace",
        },
        {
          id: "a2",
          name: "Shared Helper",
          description: "",
          scope: "organization",
        },
      ],
    });

    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    expect(
      screen.getByRole("switch", { name: /Workspace Helper/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /Shared Helper/ }),
    ).not.toBeInTheDocument();
  });
});

describe("SkillForm Agent read failure", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("shows the Agents read failure with a retry instead of hiding the card", () => {
    setDataFor("/agents", undefined);
    setError(new Error("500"), "/agents");

    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load agents/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("SkillForm loading", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/agents", { results: [] });
  });

  it("shows a Bundle card skeleton while loading an existing Skill", () => {
    setLoading("/skills/s1");
    render(<SkillForm orgId="o1" workspaceId="ws1" skillId="s1" />);

    const loading = screen.getByLabelText("Loading skill");
    /* eslint-disable testing-library/no-node-access */
    // why: the Agents card, then the Bundle card
    expect(loading.querySelectorAll("[data-slot='card']")).toHaveLength(2);
    /* eslint-enable testing-library/no-node-access */
  });

  it("shows no Bundle card skeleton while creating a Skill", () => {
    setLoading("/agents");
    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    const loading = screen.getByLabelText("Loading skill");
    /* eslint-disable testing-library/no-node-access */
    expect(loading.querySelectorAll("[data-slot='card']")).toHaveLength(1);
    /* eslint-enable testing-library/no-node-access */
  });
});

describe("SkillForm Agent descriptions", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("clamps an Agent's description to six lines", () => {
    setDataFor("/agents", {
      results: [
        { id: "a1", name: "Helper", description: "A long description" },
      ],
    });

    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    expect(screen.getByText("A long description")).toHaveClass("line-clamp-6");
  });
});

describe("SkillForm save feedback", () => {
  beforeEach(() => {
    resetFormHarness();
    setDataFor("/agents", { results: [] });
  });

  it("toasts that the Skill was created", async () => {
    stubAcceptedSave({ id: "s1" });
    render(<SkillForm orgId="o1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "new-skill" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "A long enough description for the skill." },
    });
    fireEvent.change(screen.getByLabelText("Body"), {
      target: { value: "A long enough body for the skill." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Skill created"),
    );
  });

  it("toasts that the Skill was updated", async () => {
    stubAcceptedSave({ id: "s1" });
    renderEditForm();

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Skill updated"),
    );
  });

  it("toasts that the Skill was deleted", async () => {
    stubAcceptedSave({});
    renderEditForm();

    fireEvent.click(await screen.findByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Skill deleted"),
    );
  });
});

describe("SkillForm read-only", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  function renderSharedSkill(overrides: Record<string, unknown> = {}) {
    setDataFor("/skills/s1", {
      id: "s1",
      workspaceId: "ws1",
      scope: "organization",
      name: "shared-skill",
      description: "A long enough description for the shared skill.",
      body: "A long enough body for the shared skill.",
      argumentHint: null,
      disableModelInvocation: false,
      agentIds: ["a1"],
      files: [],
      ...overrides,
    });
    setDataFor("/agents", {
      results: [
        { id: "a1", name: "Helper", description: "", scope: "workspace" },
      ],
    });
    return render(<SkillForm orgId="o1" workspaceId="ws1" skillId="s1" />);
  }

  it("is read-only for a Shared Skill, including the Agent switches and bundle", async () => {
    renderSharedSkill();

    expect(await screen.findByDisplayValue("shared-skill")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Organization settings" }),
    ).toHaveAttribute("href", "/o1/settings/skills/s1");
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByLabelText("Description")).toBeDisabled();
    expect(screen.getByLabelText("Body")).toBeDisabled();
    expect(screen.getByLabelText("Argument hint")).toBeDisabled();
    expect(
      screen.getByRole("switch", { name: "User-invocable only" }),
    ).toBeDisabled();
    expect(screen.getByRole("switch", { name: /Helper/ })).toBeDisabled();
    expect(screen.getByTestId("skill-bundle")).toHaveAttribute(
      "data-readonly",
      "true",
    );
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/ }),
    ).not.toBeInTheDocument();
  });

  it("tells a Workspace Owner only an Organization admin can edit a Shared Skill", async () => {
    authState.actor = "workspace-owner";
    renderSharedSkill();

    expect(await screen.findByDisplayValue("shared-skill")).toBeInTheDocument();
    expect(
      screen.getByText(/Only an Organization admin can edit it/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Organization settings" }),
    ).not.toBeInTheDocument();
  });
});

describe("SkillForm Delete", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("is enabled while the agent set matches what is saved", () => {
    renderEditForm();

    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("is blocked, saying why, while agent changes are unsaved", () => {
    renderEditForm();

    fireEvent.click(screen.getByRole("switch", { name: /Helper/ }));

    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(
      screen.getByText("This skill has unsaved agent changes. Update first."),
    ).toBeInTheDocument();
  });
});
