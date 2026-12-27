import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type {
  AgentResponse,
  Provider,
  Skill,
  ToolSet,
} from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import {
  authMock,
  authState,
  navigationMock,
  push,
  setupUser,
} from "@/test/test-utils";

vi.mock("next/navigation", () => ({
  ...navigationMock,
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));
vi.mock("@/components/auth-provider", () => authMock);

import { Dialog } from "./ui/dialog";
import { AgentInfoDialog } from "./agent-info-dialog";

function agent(
  overrides: Partial<Serialized<AgentResponse>> = {},
): Serialized<AgentResponse> {
  return {
    id: "agent-1",
    name: "Helper",
    providerId: "provider-1",
    modelId: "gpt-4o",
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
    scope: "workspace",
    ...overrides,
  } as Serialized<AgentResponse>;
}

const providers = [
  { id: "provider-1", name: "OpenAI" },
] as Serialized<Provider>[];
const toolSets = [
  { id: "ts-1", name: "Web Search" },
  { id: "ts-2", name: "Filesystem" },
] as ToolSet[];
const skills = [{ id: "skill-1", name: "Summarise" }] as Serialized<Skill>[];
const agents = [
  { id: "agent-1", name: "Helper" },
  { id: "agent-2", name: "Researcher" },
] as Serialized<AgentResponse>[];

function renderDialog(
  props: Partial<Parameters<typeof AgentInfoDialog>[0]> = {},
) {
  return render(
    <Dialog open>
      <AgentInfoDialog
        agent={agent()}
        agents={agents}
        toolSets={toolSets}
        skills={skills}
        providers={providers}
        {...props}
      />
    </Dialog>,
  );
}

beforeEach(() => {
  push.mockReset();
  authState.actor = "org-admin";
});

describe("AgentInfoDialog", () => {
  it("shows the provider, model, instructions and max steps", () => {
    renderDialog({
      agent: agent({ instructions: "Be terse.", maxSteps: 12 }),
    });

    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.getByText("gpt-4o")).toBeInTheDocument();
    expect(screen.getByText("Be terse.")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("falls back when the provider is missing and fields are unset", () => {
    renderDialog({ agent: agent({ providerId: "gone" }) });

    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.getByText("No instructions set")).toBeInTheDocument();
    expect(screen.getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByText("Input Placeholder")).not.toBeInTheDocument();
  });

  it("shows the input placeholder when the agent sets one", () => {
    renderDialog({ agent: agent({ inputPlaceholder: "Ask me anything" }) });

    expect(screen.getByText("Ask me anything")).toBeInTheDocument();
  });

  it("lists the agent's tools, skills and sub-agents by name", () => {
    renderDialog({
      agent: agent({
        toolSetIds: ["ts-1", "ts-missing"],
        skillIds: ["skill-1"],
        subAgentIds: ["agent-2"],
      }),
    });

    expect(screen.getByText("Web Search")).toBeInTheDocument();
    expect(screen.queryByText("Filesystem")).not.toBeInTheDocument();
    expect(screen.queryByText("ts-missing")).not.toBeInTheDocument();
    expect(screen.getByText("Summarise")).toBeInTheDocument();
    expect(screen.getByText("Researcher")).toBeInTheDocument();
  });

  it("hides the tools, skills and sub-agents sections when there are none", () => {
    renderDialog();

    expect(screen.queryByText("Tools")).not.toBeInTheDocument();
    expect(screen.queryByText("Skills")).not.toBeInTheDocument();
    expect(screen.queryByText("Sub-Agents")).not.toBeInTheDocument();
  });

  it("reveals the sampling settings under Advanced settings", async () => {
    renderDialog({ agent: agent({ temperature: 0, topK: 40 }) });

    expect(screen.queryByText("Temperature")).not.toBeInTheDocument();
    await setupUser().click(
      screen.getByRole("button", { name: "Toggle advanced settings" }),
    );

    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("40")).toBeInTheDocument();
    expect(screen.getAllByText("Not set")).toHaveLength(5);
  });

  it("opens a workspace agent's edit page and closes on request", async () => {
    const onClose = vi.fn();
    renderDialog({ onClose });
    const user = setupUser();

    await user.click(screen.getByRole("button", { name: "Edit agent" }));
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1/agents/agent-1");

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("sends an Org Admin editing a Shared Agent to Organization settings", async () => {
    renderDialog({ agent: agent({ scope: "organization" }) });

    await setupUser().click(screen.getByRole("button", { name: "Edit agent" }));
    expect(push).toHaveBeenCalledWith("/org1/settings/agents/agent-1");
  });

  it("offers a Workspace Owner Edit for a Workspace Agent, not a Shared one", async () => {
    authState.actor = "workspace-owner";
    const { rerender } = renderDialog({ agent: agent({ scope: "workspace" }) });
    expect(
      screen.getByRole("button", { name: "Edit agent" }),
    ).toBeInTheDocument();

    rerender(
      <Dialog open>
        <AgentInfoDialog
          agent={agent({ scope: "organization" })}
          agents={agents}
          toolSets={toolSets}
          skills={skills}
          providers={providers}
        />
      </Dialog>,
    );
    expect(
      screen.queryByRole("button", { name: "Edit agent" }),
    ).not.toBeInTheDocument();
  });
});
