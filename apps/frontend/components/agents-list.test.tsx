import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  agentCreateSchema,
  AGENT_NAME_MAX_LENGTH,
  type Agent,
} from "@platypus/schemas";
import {
  chooseRowMenuAction,
  authMock,
  swrMock,
  mockScopedSWR,
  authState,
  resetListHarness,
  renderList,
  confirmDialog,
  stubAcceptedSave,
  stubRejectedSave,
  jsonResponse,
  push,
  mutate,
  swrConfigs,
  toastError,
  menuItemLabels,
  setupUser,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import userEvent from "@testing-library/user-event";
import {
  expectSentBodyToMatchSchema,
  openDropdownMenu,
  stubPendingSave,
} from "@/test/test-utils";
import {
  AGENT_LIST_IDLE_POLL_INTERVAL_MS,
  AGENT_LIST_POLL_INTERVAL_MS,
} from "@/lib/agent-sidebar";
import { AgentsList } from "./agents-list";

type AgentWithScope = Agent & { scope?: "organization" | "workspace" };

const orgAgent: AgentWithScope = {
  id: "a1",
  name: "Shared Agent",
  description: "desc",
  scope: "organization",
  providerId: "p1",
  modelId: "gpt-4o",
  toolSetIds: [],
  skillIds: [],
  subAgentIds: [],
} as unknown as AgentWithScope;

const workspaceAgent: AgentWithScope = {
  id: "a2",
  name: "Workspace Agent",
  description: "desc",
  scope: "workspace",
  providerId: "p1",
  modelId: "gpt-4o",
  toolSetIds: [],
  skillIds: [],
  subAgentIds: [],
} as unknown as AgentWithScope;

function renderAgents(agents: AgentWithScope[], menuItem?: string) {
  mockScopedSWR({ "/agents": agents });
  return renderList(<AgentsList orgId="org1" workspaceId="ws1" />, menuItem);
}

beforeEach(resetListHarness);

describe("AgentsList replying", () => {
  it("shows a spinner on a replying Agent's card only and polls faster while it runs", async () => {
    const replying = { ...workspaceAgent, isRunning: true } as AgentWithScope;
    await renderAgents([orgAgent, replying]);

    const card = screen.getByRole("link", { name: /Workspace Agent/ });
    expect(
      within(card).getByRole("img", { name: "Replying" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Replying" })).toHaveLength(1);

    const refreshInterval = swrConfigs.get(
      "http://test/organizations/org1/workspaces/ws1/agents",
    )?.refreshInterval as (latest: unknown) => number;
    expect(refreshInterval({ results: [replying] })).toBe(
      AGENT_LIST_POLL_INTERVAL_MS,
    );
    expect(refreshInterval({ results: [orgAgent] })).toBe(
      AGENT_LIST_IDLE_POLL_INTERVAL_MS,
    );
  });
});

describe("AgentsList detach", () => {
  it("surfaces the backend's reason and keeps the row when detach is refused", async () => {
    const fetchMock = stubRejectedSave(
      "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      409,
    );

    await renderAgents([orgAgent], "Detach");
    await confirmDialog(/Detach/);

    expect(
      await screen.findByText(
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      ),
    ).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Detach shared agent")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/attachments/agent/a1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("says the Agent's Sessions here are kept and become read-only", async () => {
    await renderAgents([orgAgent], "Detach");

    expect(
      screen.getByText(/Its sessions here are kept and become read-only\./),
    ).toBeInTheDocument();
  });

  it("refreshes the scope's Agents and Session keys after detaching", async () => {
    stubAcceptedSave();

    await renderAgents([orgAgent], "Detach");
    await confirmDialog(/Detach/);

    await waitFor(() =>
      expect(mutate.mock.calls.some(([key]) => typeof key === "function")).toBe(
        true,
      ),
    );
    const predicate = mutate.mock.calls.find(
      ([key]) => typeof key === "function",
    )![0] as (key: unknown) => boolean;
    expect(
      predicate(
        "http://test/organizations/org1/workspaces/ws1/sessions/chat-1",
      ),
    ).toBe(true);
    expect(
      predicate("http://test/organizations/org1/workspaces/ws1/agents/a1"),
    ).toBe(true);
  });

  it("points the detach dialog's Org settings link at that agent's organization page", async () => {
    await renderAgents([orgAgent], "Detach");

    expect(screen.getByRole("link", { name: /Org settings/ })).toHaveAttribute(
      "href",
      "/org1/settings/agents/a1",
    );
  });

  it("keeps Detach disabled while the detach is in flight", async () => {
    const { fetchMock, resolve } = stubPendingSave();

    await renderAgents([orgAgent], "Detach");
    fireEvent.click(screen.getByRole("button", { name: /Detach/ }));

    const detachButton = screen.getByRole("button", { name: /Detach/ });
    await waitFor(() => expect(detachButton).toBeDisabled());
    fireEvent.click(detachButton);
    expect(fetchMock).toHaveBeenCalledOnce();

    resolve();
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(screen.queryByText("Detach shared agent")).not.toBeInTheDocument();
  });

  it("revalidates and closes the dialog when detach succeeds", async () => {
    stubAcceptedSave();

    await renderAgents([orgAgent], "Detach");
    await confirmDialog(/Detach/);

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(screen.queryByText("Detach shared agent")).not.toBeInTheDocument();
  });
});

describe("AgentsList archive", () => {
  it("archives the workspace-scoped agent through the request module", async () => {
    authState.ownsWorkspace = true;
    const fetchMock = stubAcceptedSave();

    await renderAgents([workspaceAgent], "Archive");
    await confirmDialog("Archive");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a2/archive",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("names the Agent in the confirmation and lists its A2A endpoints", async () => {
    authState.ownsWorkspace = true;
    mockScopedSWR({
      "/agents": [workspaceAgent],
      "/a2a-endpoints": [
        {
          id: "ep1",
          agentId: "a2",
          name: "Support endpoint",
          enabled: true,
          liveTokenCount: 1,
        },
      ],
    });
    render(<AgentsList orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();
    await setupUser().click(screen.getByRole("menuitem", { name: /Archive/ }));

    expect(
      await screen.findByText("Archive Workspace Agent?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /It leaves the sidebar and can't be used until you restore it/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/These A2A endpoints stop answering until then:/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Support endpoint/)).toBeInTheDocument();
  });

  it("says so when the A2A endpoints couldn't be loaded", async () => {
    authState.ownsWorkspace = true;
    mockScopedSWR({
      "/agents": [workspaceAgent],
      "/a2a-endpoints": { error: { status: 500, message: "Server error" } },
    });
    render(<AgentsList orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();
    await setupUser().click(screen.getByRole("menuitem", { name: /Archive/ }));

    expect(
      await screen.findByText(/A2A endpoints couldn't be loaded/),
    ).toBeInTheDocument();
  });

  it("refreshes the scope's Session keys after archiving", async () => {
    authState.ownsWorkspace = true;
    stubAcceptedSave();

    await renderAgents([workspaceAgent], "Archive");
    await confirmDialog("Archive");

    await waitFor(() =>
      expect(mutate.mock.calls.some(([key]) => typeof key === "function")).toBe(
        true,
      ),
    );
    const predicate = mutate.mock.calls.find(
      ([key]) => typeof key === "function",
    )![0] as (key: unknown) => boolean;
    expect(
      predicate(
        "http://test/organizations/org1/workspaces/ws1/sessions/chat-1",
      ),
    ).toBe(true);
    expect(
      predicate("http://test/organizations/org1/workspaces/ws1/agents/a2"),
    ).toBe(true);
  });

  it("shows the API's refusal in the dialog and keeps the Agent", async () => {
    authState.ownsWorkspace = true;
    stubRejectedSave(
      "This Agent is replying. Stop it or wait until it finishes, then archive it",
      409,
    );

    await renderAgents([workspaceAgent], "Archive");
    await confirmDialog("Archive");

    expect(
      await screen.findByText(
        "This Agent is replying. Stop it or wait until it finishes, then archive it",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Archive Workspace Agent?")).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("offers no Archive to someone who is not the Workspace Owner", async () => {
    authState.ownsWorkspace = false;
    await renderAgents([workspaceAgent]);
    await openDropdownMenu();
    expect(
      screen.queryByRole("menuitem", { name: "Archive" }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentsList clone", () => {
  it("names the copy after the original", async () => {
    await renderAgents([workspaceAgent], "Clone");

    const name = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name",
    });
    expect(name).toHaveValue("Workspace Agent (copy)");
    expect(name.labels?.[0]).toHaveTextContent("Name");
  });

  it("navigates to the new agent on success", async () => {
    const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);

    await renderAgents([{ ...workspaceAgent, isPinned: true }], "Clone");
    await confirmDialog("Clone");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws1/agents/a3"),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents",
      expect.objectContaining({ method: "POST" }),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, agentCreateSchema);
    expect(body).not.toHaveProperty("workspaceId");
    expect(body).not.toHaveProperty("isPinned");
  });

  it("surfaces the backend's reason when clone fails", async () => {
    stubRejectedSave("Name already in use", 409);

    await renderAgents([workspaceAgent], "Clone");
    await confirmDialog("Clone");

    expect(await screen.findByText("Name already in use")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("names a too-long copy's name on the field, then clones once shortened", async () => {
    const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);
    const longName = "A".repeat(AGENT_NAME_MAX_LENGTH);

    await renderAgents([{ ...workspaceAgent, name: longName }], "Clone");
    const name = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name",
    });
    expect(name).toHaveValue(`${longName} (copy)`);
    expect(name).toHaveAttribute("maxlength", String(AGENT_NAME_MAX_LENGTH));

    await confirmDialog("Clone");

    expect(screen.getByRole("alert")).toHaveTextContent(
      `${AGENT_NAME_MAX_LENGTH} characters`,
    );
    expect(
      screen.queryByText("This Agent cannot be cloned."),
    ).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Clone agent" })).toBeVisible();

    fireEvent.change(name, { target: { value: "Short copy" } });
    await confirmDialog("Clone");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws1/agents/a3"),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, agentCreateSchema),
    ).toMatchObject({ name: "Short copy" });
  });
});

describe("AgentsList promote", () => {
  it("surfaces blockers from a refused promote", async () => {
    // why: a refused promote carries blockers beside the error, which stubRejectedSave cannot send
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(422, {
        error: "Promote blocked",
        blockers: [{ type: "skill", id: "s1", name: "Private Skill" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await renderAgents([workspaceAgent], "Promote to organization");
    await confirmDialog("Promote");

    expect(await screen.findByText("Private Skill")).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a2/promote",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

describe("AgentsList pinning", () => {
  const agent = (id: string, name: string, isPinned = false) =>
    ({
      id,
      name,
      description: "desc",
      scope: "workspace",
      isPinned,
      providerId: "p1",
      modelId: "gpt-4o",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    }) as unknown as AgentWithScope;

  const namesIn = (list: string) =>
    within(screen.getByRole("list", { name: list }))
      .getAllByRole("listitem")
      .map((item) => within(item).getAllByText(/./)[0].textContent);
  const pinnedNames = () =>
    within(screen.getByRole("list", { name: "Agents" }))
      .getAllByRole("listitem")
      .filter((item) => within(item).queryByRole("img", { name: "Pinned" }))
      .map((item) => within(item).getAllByText(/./)[0].textContent);

  beforeEach(() => {
    authState.ownsWorkspace = true;
  });

  afterEach(() => {
    delete authState.ownsWorkspace;
  });

  it("lists pinned agents first in the one list, each marked with a pin, both parts sorted by name", async () => {
    await renderAgents([
      agent("a1", "Zed", true),
      agent("a2", "Mia"),
      agent("a3", "Abe", true),
      agent("a4", "Bob"),
    ]);

    expect(namesIn("Agents")).toEqual(["Abe", "Zed", "Bob", "Mia"]);
    expect(pinnedNames()).toEqual(["Abe", "Zed"]);
    expect(
      screen.queryByRole("heading", { name: "Pinned" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("marks no agent when nothing is pinned", async () => {
    await renderAgents([agent("a2", "Mia"), agent("a4", "Bob")]);

    expect(namesIn("Agents")).toEqual(["Bob", "Mia"]);
    expect(pinnedNames()).toEqual([]);
  });

  it.each([
    ["a workspace agent", workspaceAgent],
    ["an attached shared agent", orgAgent],
  ])("lets the Owner pin %s", async (_label, target) => {
    authState.actor = "workspace-owner";
    const fetchMock = stubAcceptedSave();

    await renderAgents([target], "Pin");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      `http://test/organizations/org1/workspaces/ws1/agents/${target.id}/pin`,
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("lets the Owner unpin a pinned agent", async () => {
    const fetchMock = stubAcceptedSave();

    await renderAgents([agent("a2", "Mia", true)], "Unpin");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a2/pin",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("pins at once and sends one pin while the first is in flight, however often it is picked", async () => {
    const { fetchMock, resolve } = stubPendingSave();

    await renderAgents([workspaceAgent], "Pin");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(pinnedNames()).toEqual([workspaceAgent.name]);

    await openDropdownMenu();
    const pending = screen.getByRole("menuitem", { name: /Unpin/ });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pending);
    expect(fetchMock).toHaveBeenCalledOnce();

    resolve();
    await waitFor(() => expect(mutate).toHaveBeenCalled());
  });

  it("surfaces the backend's reason when a pin is refused", async () => {
    stubRejectedSave("Agent not found", 404);

    await renderAgents([workspaceAgent], "Pin");

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Agent not found"),
    );
    expect(pinnedNames()).toEqual([]);
  });

  it("offers a non-owner no Pin or Unpin", async () => {
    authState.ownsWorkspace = false;

    await renderAgents([agent("a2", "Mia", true), agent("a4", "Bob")]);
    for (const trigger of screen.getAllByRole("button", {
      name: /Actions for/,
    })) {
      fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
      fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
      fireEvent.click(trigger, { button: 0 });
      expect(screen.queryByText(/^(Un)?pin$/)).not.toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    }
    expect(pinnedNames()).toEqual(["Mia"]);
  });
});

describe("AgentsList empty state", () => {
  afterEach(() => {
    authState.ownsWorkspace = undefined;
  });

  it("shows the empty state when the workspace has no agents", async () => {
    authState.ownsWorkspace = true;
    await renderAgents([]);

    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Create agent/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/agents/create"),
    );
  });

  it("keeps the empty card but adjusts its copy when archived agents exist", async () => {
    authState.ownsWorkspace = false;
    mockScopedSWR({
      "/agents?archived=true": [
        { id: "old-agent", name: "Old Agent", reason: "archived" },
      ],
      "/agents": [],
      "/providers": [],
    });

    await renderList(<AgentsList orgId="org1" workspaceId="ws1" />);

    expect(screen.getByText("No active agents")).toBeInTheDocument();
    expect(
      screen.getByText(/Archived agents appear in the Archived section/),
    ).toBeInTheDocument();
  });
});

describe("AgentsList model and details", () => {
  const details = async (name = "Workspace Agent") => {
    await setupUser().click(
      screen.getByRole("button", { name: `Details for ${name}` }),
    );
    return screen.findByRole("dialog", { name: `${name} details` });
  };
  const provider = {
    id: "p1",
    name: "Main Provider",
    modelIds: [{ id: "gpt-4o" }, { id: "claude-opus-5-6", alias: "flagship" }],
  };

  it("shows the model on the card, and everything else behind Details", async () => {
    mockScopedSWR({
      "/tools": [
        { id: "t1", name: "Web" },
        { id: "t2", name: "Files" },
      ],
      "/skills": [{ id: "s1", name: "Research" }],
      "/providers": [provider],
    });
    await renderAgents([
      {
        ...workspaceAgent,
        toolSetIds: ["t1", "t2", "gone"],
        skillIds: ["s1"],
        subAgentIds: ["a1"],
        fallbackProviderId: "p1",
        fallbackModelId: "alias:flagship",
      },
      orgAgent,
    ]);

    const card = screen.getByRole("link", { name: /^Workspace Agent/ });
    expect(within(card).getByText("gpt-4o")).toBeInTheDocument();
    expect(screen.queryByText("Research")).not.toBeInTheDocument();

    const dialog = await details();
    expect(push).not.toHaveBeenCalled();
    expect(
      within(dialog)
        .getAllByRole("definition")
        .map((row) => row.textContent),
    ).toEqual([
      "gpt-4oMain Provider",
      "claude-opus-5-6 (alias flagship)Main Provider",
      "WebFiles",
      "Research",
      "Shared Agent",
    ]);
  });

  it("shows the real model id for an Agent that uses an alias", async () => {
    mockScopedSWR({ "/providers": [provider] });
    await renderAgents([{ ...workspaceAgent, modelId: "alias:flagship" }]);

    expect(screen.getByText("claude-opus-5-6")).toBeInTheDocument();
    expect(screen.queryByText(/alias:/)).not.toBeInTheDocument();
  });

  it("keeps the stored model and says so when its Provider isn't available here", async () => {
    await renderAgents([{ ...workspaceAgent, modelId: "alias:flagship" }]);

    expect(screen.getByText("flagship")).toBeInTheDocument();
    expect(
      within(await details()).getByText(
        "Provider not available in this workspace",
      ),
    ).toBeInTheDocument();
  });

  it("says None for what an Agent doesn't have", async () => {
    await renderAgents([{ ...workspaceAgent, description: "" }]);

    expect(screen.getByText("No description")).toBeInTheDocument();
    expect(screen.getByText("No sub-agents")).toBeInTheDocument();
    const dialog = await details();
    expect(within(dialog).getAllByText("None")).toHaveLength(3);
    expect(
      within(dialog).queryByText("Fallback model"),
    ).not.toBeInTheDocument();
  });

  it("never says None while tool sets and skills are still loading", async () => {
    mockScopedSWR({
      "/tools": { isLoading: true },
      "/skills": { isLoading: true },
    });
    await renderAgents([
      { ...workspaceAgent, toolSetIds: ["t1"], skillIds: ["s1"] },
    ]);

    expect(within(await details()).getAllByText("Loading...")).toHaveLength(2);
  });

  it("shows failed tool-set and skill reads above the list and in Details", async () => {
    mockScopedSWR({
      "/tools": { error: new Error("tools down") },
      "/skills": { error: new Error("skills down") },
    });
    await renderAgents([workspaceAgent]);

    expect(screen.getByText(/Failed to load tool sets/)).toBeInTheDocument();
    expect(screen.getByText(/Failed to load skills/)).toBeInTheDocument();
    expect(within(await details()).getAllByText("Couldn't load")).toHaveLength(
      2,
    );
  });
});

describe("AgentsList Sub-Agent avatars", () => {
  function withSubAgents(
    id: string,
    name: string,
    subAgentIds: string[],
  ): AgentWithScope {
    return {
      ...workspaceAgent,
      id,
      name,
      subAgentIds,
    };
  }

  it("shows up to five avatars with +N, and the tooltip lists every name", async () => {
    const workers = [
      withSubAgents("w1", "Worker", []),
      withSubAgents("w2", "Researcher", []),
      withSubAgents("w3", "Writer", []),
      withSubAgents("w4", "Editor", []),
      withSubAgents("w5", "Reviewer", []),
      withSubAgents("w6", "Planner", []),
      withSubAgents("w7", "Tester", []),
    ];
    const chief = withSubAgents("c1", "Chief of Staff", [
      "w1",
      "w2",
      "w3",
      "w4",
      "w5",
      "w6",
      "w7",
    ]);
    await renderAgents([chief, ...workers]);

    const card = screen.getByRole("link", { name: /^Chief of Staff/ });
    // eslint-disable-next-line testing-library/no-node-access
    expect(card.querySelectorAll('[data-slot="avatar"].size-5')).toHaveLength(
      5,
    );
    // eslint-disable-next-line testing-library/no-node-access
    expect(card.querySelector('[data-slot="avatar"].size-5')).toHaveClass(
      "border-card",
    );
    expect(within(card).getByText("+2")).toBeInTheDocument();
    expect(
      within(card).getByText(
        "Can delegate to Worker, Researcher, Writer, Editor, Reviewer, Planner, Tester",
      ),
    ).toHaveClass("sr-only");

    vi.useFakeTimers();
    try {
      fireEvent.pointerMove(within(card).getByText("+2"), {
        pointerType: "mouse",
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      const tooltip = screen.getByRole("tooltip");
      expect(
        within(tooltip)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "Worker",
        "Researcher",
        "Writer",
        "Editor",
        "Reviewer",
        "Planner",
        "Tester",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops archived and detached Sub-Agents from the avatars and screen reader names", async () => {
    const chief = withSubAgents("c1", "Chief of Staff", [
      "w1",
      "archived",
      "detached",
    ]);
    await renderAgents([chief, withSubAgents("w1", "Worker", [])]);

    const card = screen.getByRole("link", { name: /^Chief of Staff/ });
    // eslint-disable-next-line testing-library/no-node-access
    expect(card.querySelectorAll('[data-slot="avatar"].size-5')).toHaveLength(
      1,
    );
    expect(
      within(card).getByText("Can delegate to Worker"),
    ).toBeInTheDocument();
    expect(
      within(card).queryByText(/archived|detached/),
    ).not.toBeInTheDocument();
  });
});

describe("AgentsList card actions", () => {
  it("links each card, shared ones included, to the Agent's Sessions screen", async () => {
    await renderAgents([workspaceAgent, orgAgent]);

    for (const agent of [workspaceAgent, orgAgent]) {
      const card = screen.getByRole("link", {
        name: new RegExp(`^${agent.name}`),
      });
      expect(card).toHaveAttribute(
        "href",
        `/org1/workspace/ws1/agents/${agent.id}/sessions`,
      );
      expect(
        within(card).getByRole("button", { name: `Actions for ${agent.name}` }),
      ).toBeInTheDocument();
    }
    expect(screen.getAllByText("Organization")).toHaveLength(1);
  });

  describe("search", () => {
    it("filters pinned and other Agents by name", async () => {
      await renderAgents([
        { ...workspaceAgent, id: "a1", name: "Mia", isPinned: true },
        { ...workspaceAgent, id: "a2", name: "Bob" },
        { ...workspaceAgent, id: "a3", name: "Miles" },
      ] as AgentWithScope[]);

      const search = screen.getByRole("searchbox", { name: "Search agents" });
      await userEvent.type(search, "mi");
      expect(screen.getByText("Mia")).toBeInTheDocument();
      expect(screen.getByText("Miles")).toBeInTheDocument();
      expect(screen.queryByText("Bob")).not.toBeInTheDocument();

      await userEvent.type(search, "xx");
      expect(
        screen.getByText("No agents match your search."),
      ).toBeInTheDocument();
    });

    it("is left out while the Workspace has no Agents", async () => {
      await renderAgents([]);
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    });
  });

  describe("Archived section", () => {
    const renderArchived = async () => {
      mockScopedSWR({
        "/agents?archived=true": [
          { id: "old1", name: "Old Bot", reason: "archived" },
          { id: "det1", name: "Shared Bot", reason: "detached" },
        ],
      });
      await renderAgents([]);
      const toggle = screen.getByRole("button", { name: "Archived" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(toggle);
      return screen.getByRole("list", { name: "Archived" });
    };

    afterEach(() => {
      delete authState.ownsWorkspace;
    });

    it("links each Agent to its Sessions tray and badges a detached one", async () => {
      const list = await renderArchived();

      expect(
        within(list).getByRole("link", { name: "Old Bot" }),
      ).toHaveAttribute(
        "href",
        "/org1/workspace/ws1/agents/old1/sessions?sessions=old1",
      );
      expect(within(list).getByText("Detached")).toBeInTheDocument();
    });

    it("lets the Owner restore an archived Agent, never a detached one", async () => {
      authState.ownsWorkspace = true;
      const fetchMock = stubAcceptedSave();
      await renderArchived();

      expect(
        screen.queryByRole("button", { name: "Actions for Shared Bot" }),
      ).not.toBeInTheDocument();
      await chooseRowMenuAction("Old Bot", "Restore");
      await waitFor(() => expect(mutate).toHaveBeenCalled());
      expect(fetchMock).toHaveBeenCalledWith(
        "http://test/organizations/org1/workspaces/ws1/agents/old1/archive",
        expect.objectContaining({ method: "DELETE" }),
      );
      const refreshes = mutate.mock.calls
        .map(([key]) => key as unknown)
        .filter((key) => typeof key === "function");
      expect(
        refreshes.some((matches) =>
          (matches as (key: string) => boolean)(
            "http://test/organizations/org1/workspaces/ws1/sessions?agentId=old1",
          ),
        ),
      ).toBe(true);
    });

    it("offers no Restore to someone who is not the Workspace Owner", async () => {
      authState.ownsWorkspace = false;
      const list = await renderArchived();

      expect(within(list).getByText("Old Bot")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Actions for Old Bot" }),
      ).not.toBeInTheDocument();
    });
  });

  it("draws each skeleton card's actions once", async () => {
    mockScopedSWR({
      "/agents": { isLoading: true },
    });
    await renderList(<AgentsList orgId="org1" workspaceId="ws1" />);

    const cards = screen.getAllByRole("listitem");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(within(card).getAllByTestId("skeleton-card-actions")).toHaveLength(
        1,
      );
    }
  });
});

describe("AgentsList menu", () => {
  afterEach(() => {
    authState.ownsWorkspace = undefined;
  });

  it("orders an agent's menu Edit, its own items, Clone, then Archive", async () => {
    authState.ownsWorkspace = true;

    await renderAgents([workspaceAgent]);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual([
      "Edit",
      "Pin",
      "Promote to organization",
      "Clone",
      "Archive",
    ]);
  });

  it("orders a shared agent's menu Edit in org settings, Pin, then Detach", async () => {
    authState.ownsWorkspace = true;

    await renderAgents([orgAgent]);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual([
      "Edit in org settings",
      "Pin",
      "Clone",
      "Detach",
    ]);
  });

  it("offers an Owner who isn't an Org Admin Pin and Clone on a shared agent", async () => {
    authState.ownsWorkspace = true;
    authState.actor = "workspace-owner";

    await renderAgents([orgAgent]);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual(["Pin", "Clone"]);
  });

  it("offers a read-only viewer no Clone of a shared agent", async () => {
    authState.ownsWorkspace = false;

    await renderAgents([orgAgent]);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual(["Edit in org settings", "Detach"]);
  });
});

describe("AgentsList clone of a shared agent", () => {
  beforeEach(() => {
    authState.ownsWorkspace = true;
    mockScopedSWR({
      "/tools": [{ id: "t1", name: "Search" }],
      "/skills": [{ id: "s1", name: "Writing" }],
    });
  });

  afterEach(() => {
    authState.ownsWorkspace = undefined;
  });

  it("copies every reference visible in the workspace", async () => {
    const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);

    await renderAgents(
      [
        {
          ...orgAgent,
          providerId: "p1",
          isPinned: true,
          subAgentIds: ["a2"],
          skillIds: ["s1"],
          toolSetIds: ["t1"],
        },
        workspaceAgent,
      ],
      "Clone",
    );
    expect(screen.queryByText(/Not included/)).not.toBeInTheDocument();
    await confirmDialog("Clone");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/org1/workspace/ws1/agents/a3"),
    );
    const body = expectSentBodyToMatchSchema(fetchMock, agentCreateSchema);
    expect(body).toMatchObject({
      name: "Shared Agent (copy)",
      providerId: "p1",
      subAgentIds: ["a2"],
      skillIds: ["s1"],
      toolSetIds: ["t1"],
    });
    expect(body).not.toHaveProperty("workspaceId");
    expect(body).not.toHaveProperty("isPinned");
    expect(body).not.toHaveProperty("scope");
  });

  it("leaves out, and names, the references not attached here", async () => {
    const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);

    await renderAgents(
      [
        {
          ...orgAgent,
          subAgentIds: ["a2", "a9"],
          skillIds: ["s9"],
          toolSetIds: ["t1", "t8", "t9"],
        },
        workspaceAgent,
      ],
      "Clone",
    );
    expect(
      screen.getByText(
        "Not included, as not attached to this workspace: 1 sub-agent, 1 skill, 2 tool sets.",
      ),
    ).toBeInTheDocument();
    await confirmDialog("Clone");

    await waitFor(() => expect(push).toHaveBeenCalled());
    const body = expectSentBodyToMatchSchema(fetchMock, agentCreateSchema);
    expect(body).toMatchObject({
      subAgentIds: ["a2"],
      skillIds: [],
      toolSetIds: ["t1"],
    });
  });

  it.each([
    ["tool sets", "/tools"],
    ["skills", "/skills"],
  ])(
    "cannot create a clone while the %s read is loading",
    async (_subject, collection) => {
      mockScopedSWR({ [collection]: { isLoading: true } });
      const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);

      await renderAgents([orgAgent], "Clone");

      expect(screen.getByRole("button", { name: "Clone" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Clone" }));
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["tool sets", "/tools"],
    ["skills", "/skills"],
  ])(
    "shows the %s read failure and cannot create a clone",
    async (subject, collection) => {
      mockScopedSWR({ [collection]: { error: new Error("500") } });
      const fetchMock = stubAcceptedSave({ id: "a3", name: "Cloned" }, 201);

      await renderAgents([orgAgent], "Clone");

      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(new RegExp(`Failed to load ${subject}`)),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Retry" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Not included/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Clone" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Clone" }));
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("AgentsList paging", () => {
  const agent = (n: number, isPinned = false) =>
    ({
      id: `a${n}`,
      name: `agent-${String(n).padStart(2, "0")}`,
      description: "desc",
      scope: "workspace",
      isPinned,
      providerId: "p1",
      modelId: "gpt-4o",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    }) as unknown as AgentWithScope;
  const namesIn = (list: string) =>
    within(screen.getByRole("list", { name: list }))
      .getAllByRole("listitem")
      .map((item) => within(item).getAllByText(/./)[0].textContent);
  const pinnedNames = () =>
    within(screen.getByRole("list", { name: "Agents" }))
      .getAllByRole("listitem")
      .filter((item) => within(item).queryByRole("img", { name: "Pinned" }))
      .map((item) => within(item).getAllByText(/./)[0].textContent);
  const pages = () =>
    screen.queryByRole("navigation", { name: "Agents pages" });

  it("pages pinned agents with the rest, pinned ones first", async () => {
    await renderAgents([
      ...Array.from({ length: 10 }, (_, i) => agent(i + 1)),
      ...[11, 12, 13].map((n) => agent(n, true)),
    ]);

    expect(namesIn("Agents")).toHaveLength(8);
    expect(namesIn("Agents").slice(0, 4)).toEqual([
      "agent-11",
      "agent-12",
      "agent-13",
      "agent-01",
    ]);
    expect(pinnedNames()).toHaveLength(3);
    expect(pages()).toHaveTextContent("Page 1 of 2");

    await setupUser().click(screen.getByRole("button", { name: "Next page" }));

    expect(window.location.search).toBe("?agentsPage=2");
    expect(namesIn("Agents")).toEqual([
      "agent-06",
      "agent-07",
      "agent-08",
      "agent-09",
      "agent-10",
    ]);
    expect(pinnedNames()).toEqual([]);
  });

  it("draws no page controls for eight agents", async () => {
    await renderAgents(Array.from({ length: 8 }, (_, i) => agent(i + 1)));

    expect(namesIn("Agents")).toHaveLength(8);
    expect(pages()).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Create agent/ }),
    ).toBeInTheDocument();
  });
});
