import type { ComponentProps } from "react";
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
  authMock,
  authState,
  swrMock,
  push,
  resetFormHarness,
  setDataFor,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import {
  a2aEndpointCreateSchema,
  a2aEndpointUpdateSchema,
  a2aTokenCreateSchema,
} from "@platypus/schemas";
import { expectSentBodyToMatchSchema, selectOption } from "@/test/test-utils";
import { formatDateTime } from "@/lib/format-date";

const backend = vi.hoisted(() => ({ url: "http://test" }));
vi.mock("@/components/auth-provider", () => ({
  ...authMock,
  useBackendUrl: () => backend.url,
}));
vi.mock("swr", () => swrMock);

import { A2aEndpointForm } from "./a2a-endpoint-form";
import { A2aTokens } from "./a2a-tokens";

const endpoint = {
  id: "ep-1",
  workspaceId: "ws1",
  agentId: "agent-1",
  name: "Acme helpdesk",
  description: "Ask about your order",
  enabled: true,
  includeMemories: false,
  extractMemories: false,
  search: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  tokens: [
    {
      id: "tok-1",
      endpointId: "ep-1",
      name: "Hermes",
      tokenStatus: "expiring",
      tokenCreatedAt: "2026-09-02T00:00:00.000Z",
      tokenExpiresAt: "2026-10-02T00:00:00.000Z",
      lastUsedAt: null,
      lastRejectedAt: "2026-09-20T10:00:00.000Z",
      createdAt: "2026-09-02T00:00:00.000Z",
    },
  ],
};

function asOwner(owns: boolean) {
  return Object.assign(authState, { ownsWorkspace: owns });
}

// why: the option's name includes the avatar's label, so match it in part
async function selectAgent(name: string) {
  const user = setupUser();
  await user.click(screen.getByRole("combobox", { name: "Agent" }));
  await user.click(screen.getByRole("option", { name }));
}

beforeEach(() => {
  resetFormHarness();
  asOwner(true);
  backend.url = "http://test";
  setDataFor("/agents", {
    results: [
      { id: "agent-1", name: "Helper", description: "Internal" },
      { id: "agent-2", name: "Scout", description: "Finds things" },
    ],
  });
});

describe("A2aEndpointForm", () => {
  it("leaves the runs-act-as-you warning to the endpoints list", () => {
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    expect(
      screen.queryByText("Runs act as you, with all of the agent's tools"),
    ).not.toBeInTheDocument();
  });

  it("keeps a hidden Agent in the Agent picker", async () => {
    setDataFor("/agents", {
      results: [
        {
          id: "agent-1",
          name: "Hidden Helper",
          description: "Internal",
          isHidden: true,
        },
      ],
    });
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    await selectAgent("Hidden Helper");
    expect(screen.getByLabelText("Name")).toHaveValue("Hidden Helper");
  });

  it("fills the name and description from the agent picked", async () => {
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    await selectAgent("Helper");
    expect(screen.getByLabelText("Name")).toHaveValue("Helper");
    expect(screen.getByLabelText("Description")).toHaveValue("Internal");

    await selectAgent("Scout");
    expect(screen.getByLabelText("Name")).toHaveValue("Scout");
    expect(screen.getByLabelText("Description")).toHaveValue("Finds things");
  });

  it("keeps a name and description the Owner typed when an agent is picked", async () => {
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Acme helpdesk" },
    });
    await selectAgent("Helper");
    expect(screen.getByLabelText("Name")).toHaveValue("Acme helpdesk");
    expect(screen.getByLabelText("Description")).toHaveValue("Internal");

    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Ask about your order" },
    });
    await selectAgent("Scout");
    expect(screen.getByLabelText("Name")).toHaveValue("Acme helpdesk");
    expect(screen.getByLabelText("Description")).toHaveValue(
      "Ask about your order",
    );
  });

  it("creates an endpoint, then opens it at its URL and tokens", async () => {
    const fetchMock = stubAcceptedSave({ ...endpoint, tokens: undefined });
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    await selectAgent("Helper");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/settings/a2a-endpoints/ep-1#access",
      ),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, a2aEndpointCreateSchema),
    ).toEqual({
      agentId: "agent-1",
      name: "Helper",
      description: "Internal",
      enabled: true,
      includeMemories: false,
      extractMemories: false,
      search: false,
    });
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ ...endpoint, tokens: undefined });
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    await selectAgent("Helper");
    await setupUser().type(screen.getByLabelText("Name"), "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, a2aEndpointCreateSchema),
    ).toMatchObject({ name: "Helper" });
  });

  it("issues a token on Enter in Token name without submitting the endpoint", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave({
      ...endpoint.tokens[0],
      id: "tok-2",
      name: "Rovo",
      token: "pa2a_secret",
    });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    const tokenName = screen.getByLabelText("Token name");
    fireEvent.change(tokenName, { target: { value: "Rovo" } });
    await setupUser().type(tokenName, "{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/a2a-endpoints/ep-1/tokens",
    );
    expect(calls[0][1]).toMatchObject({ method: "POST" });
    expect(
      expectSentBodyToMatchSchema(fetchMock, a2aTokenCreateSchema),
    ).toEqual({ name: "Rovo", expiryDays: 90 });
  });

  it("does not submit the endpoint on Enter in an empty Token name", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave(endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    await setupUser().type(screen.getByLabelText("Token name"), "{Enter}");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lands on the token name when opened just after create", async () => {
    window.location.hash = "#access";
    const scrollIntoView = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {});
    try {
      setDataFor("/a2a-endpoints/ep-1", endpoint);
      render(
        <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
      );

      await waitFor(() =>
        expect(screen.getByLabelText("Token name")).toHaveFocus(),
      );
      expect(scrollIntoView).toHaveBeenCalled();
      expect(window.location.hash).toBe("");
    } finally {
      scrollIntoView.mockRestore();
      window.location.hash = "";
    }
  });

  it("turns on both memory settings", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave(endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    const include = screen.getByRole("switch", { name: /Include memories/ });
    const extract = screen.getByRole("switch", { name: /Extract memories/ });
    expect(
      screen.getByText(
        "Give Sessions your User facts and the Agent's recent recaps, and let it search past recaps.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Write a recap of each Session for the Agent to find later. Clients never create User facts.",
      ),
    ).toBeInTheDocument();
    expect(include).not.toBeChecked();
    expect(extract).not.toBeChecked();
    fireEvent.click(include);
    fireEvent.click(extract);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(
        expectSentBodyToMatchSchema(fetchMock, a2aEndpointUpdateSchema),
      ).toEqual({
        name: "Acme helpdesk",
        description: "Ask about your order",
        enabled: true,
        includeMemories: true,
        extractMemories: true,
        search: false,
      }),
    );
  });

  it("shows the Include memories warning as soon as the switch is on, and hides it when off", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    const warning =
      "Anyone with a token for this endpoint could make the Agent reveal your User facts and Session recaps.";
    const include = screen.getByRole("switch", { name: /Include memories/ });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    fireEvent.click(include);
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.click(include);
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("turns on web search", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave(endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    const search = screen.getByRole("switch", { name: /Web search/ });
    expect(search).not.toBeChecked();
    fireEvent.click(search);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(
        expectSentBodyToMatchSchema(fetchMock, a2aEndpointUpdateSchema),
      ).toEqual({
        name: "Acme helpdesk",
        description: "Ask about your order",
        enabled: true,
        includeMemories: false,
        extractMemories: false,
        search: true,
      }),
    );
  });

  it("shows the card URL and a new token once", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave({
      id: "tok-2",
      endpointId: "ep-1",
      name: "Rovo",
      createdAt: "2026-09-03T00:00:00.000Z",
      tokenExpiresAt: "2026-11-01T00:00:00.000Z",
      token: "pa2a_secret",
    });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    expect(screen.getByLabelText("Agent card URL")).toHaveValue(
      "http://test/a2a/ep-1/.well-known/agent-card.json",
    );
    expect(screen.getByText("Hermes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "Rovo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add token" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Token")).toHaveValue("pa2a_secret"),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/a2a-endpoints/ep-1/tokens",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, a2aTokenCreateSchema),
    ).toEqual({ name: "Rovo", expiryDays: 90 });
    expect(
      screen.getByText(
        `Expires ${formatDateTime("2026-11-01T00:00:00.000Z")}.`,
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "I've copied it" }));
    expect(screen.queryByDisplayValue("pa2a_secret")).not.toBeInTheDocument();
  });

  it("shows each token's status, expiry, last used and last rejected", () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    expect(screen.getByText("Expiring soon")).toHaveClass(
      "bg-warning/10",
      "text-warning-foreground",
    );
    const row = screen
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText("Hermes"));
    if (!row) throw new Error('No token row for "Hermes"');
    expect(row).toHaveTextContent(/Expires: .*2026/);
    expect(row).toHaveTextContent(/Last used: Never/);
    expect(row).toHaveTextContent(/Last rejected: .*2026/);
    expect(row).toHaveTextContent(formatDateTime("2026-10-02T00:00:00.000Z"));
    expect(row).toHaveTextContent(formatDateTime("2026-09-02T00:00:00.000Z"));
  });

  it("shows a token issued with no backend URL, saying where the card URL will be", async () => {
    backend.url = "";
    const fetchMock = stubAcceptedSave({
      ...endpoint.tokens[0],
      id: "tok-2",
      name: "Rovo",
      token: "pa2a_secret",
    });
    render(
      <A2aTokens
        orgId="org1"
        endpoint={
          endpoint as unknown as ComponentProps<typeof A2aTokens>["endpoint"]
        }
        mutate={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.queryByLabelText("Agent card URL")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "Rovo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add token" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Token")).toHaveValue("pa2a_secret"),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/organizations/org1/workspaces/ws1/a2a-endpoints/ep-1/tokens",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      screen.getByText(/agent card URL appears on this page once the backend/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Agent card URL")).not.toBeInTheDocument();
  });

  it("tells screen readers the token dialog closes only from its button", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    stubAcceptedSave({ ...endpoint.tokens[0], token: "pa2a_secret" });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "Rovo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add token" }));

    expect(await screen.findByRole("dialog")).toHaveAccessibleDescription(
      /closes only with the “I've copied it” button/,
    );
  });

  it("issues a token with the lifetime picked", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave({ ...endpoint.tokens[0], token: "x" });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "Rovo" },
    });
    await selectOption("90 days", "365 days");
    fireEvent.click(screen.getByRole("button", { name: "Add token" }));

    await waitFor(() =>
      expect(
        expectSentBodyToMatchSchema(fetchMock, a2aTokenCreateSchema),
      ).toEqual({ name: "Rovo", expiryDays: 365 }),
    );
  });

  it("regenerates a token after confirming, and shows the new one once", async () => {
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    const fetchMock = stubAcceptedSave({
      ...endpoint.tokens[0],
      token: "pa2a_fresh",
    });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    const regenerateToken = screen.getByRole("button", {
      name: "Regenerate token Hermes",
    });
    act(() => regenerateToken.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Regenerate token$/);
    fireEvent.click(regenerateToken);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Token")).toHaveValue("pa2a_fresh"),
    );
    expect(
      screen.getByText(
        `Expires ${formatDateTime("2026-10-02T00:00:00.000Z")}.`,
      ),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/a2a-endpoints/ep-1/tokens/tok-1/regenerate",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("is read-only for an Org Admin in another Owner's workspace", () => {
    asOwner(false);
    setDataFor("/a2a-endpoints/ep-1", endpoint);
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Only the Workspace Owner can create or edit A2A endpoints/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByText("Hermes")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add token" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete token Hermes" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Regenerate token Hermes" }),
    ).not.toBeInTheDocument();
  });

  it("is read-only with an explanation on the create URL for a non-Owner", () => {
    asOwner(false);
    render(<A2aEndpointForm orgId="org1" workspaceId="ws1" />);

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Only the Workspace Owner can create or edit A2A endpoints/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("shows an archived Agent by name in the disabled Agent picker", () => {
    setDataFor("/agents", { results: [{ id: "agent-2", name: "Scout" }] });
    setDataFor("/a2a-endpoints/ep-1", {
      ...endpoint,
      agentId: "agent-gone",
      agentName: "Gone",
      agentArchived: true,
      tokens: [],
    });
    render(
      <A2aEndpointForm orgId="org1" workspaceId="ws1" endpointId="ep-1" />,
    );

    expect(screen.getByRole("combobox", { name: "Agent" })).toHaveTextContent(
      "Gone (archived)",
    );
  });
});

describe("A2aTokens delete", () => {
  const renderTokens = () => {
    const mutate = vi.fn().mockResolvedValue(undefined);
    render(
      <A2aTokens
        orgId="org1"
        endpoint={
          endpoint as unknown as ComponentProps<typeof A2aTokens>["endpoint"]
        }
        mutate={mutate}
      />,
    );
    const deleteToken = screen.getByRole("button", {
      name: "Delete token Hermes",
    });
    act(() => deleteToken.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Delete token$/);
    fireEvent.click(deleteToken);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    return { mutate, dialog };
  };

  it("deletes a token and rereads the endpoint without a success toast", async () => {
    stubAcceptedSave({});
    const { mutate } = renderTokens();

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("keeps a refused delete in the dialog, with the backend's message", async () => {
    stubRejectedSave("Token is locked", 409);
    const { mutate, dialog } = renderTokens();

    expect(await within(dialog).findByText("Token is locked")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("A2aTokens regenerate", () => {
  it("keeps a refused regenerate in the dialog with the backend's message", async () => {
    stubRejectedSave("Token is locked", 409);
    const mutate = vi.fn().mockResolvedValue(undefined);
    render(
      <A2aTokens
        orgId="org1"
        endpoint={
          endpoint as unknown as ComponentProps<typeof A2aTokens>["endpoint"]
        }
        mutate={mutate}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate token Hermes" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    expect(await within(dialog).findByText("Token is locked")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("clears a refusal when the dialog is cancelled", async () => {
    stubRejectedSave("Token is locked", 409);
    const mutate = vi.fn().mockResolvedValue(undefined);
    render(
      <A2aTokens
        orgId="org1"
        endpoint={
          endpoint as unknown as ComponentProps<typeof A2aTokens>["endpoint"]
        }
        mutate={mutate}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate token Hermes" }),
    );
    let dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await within(dialog).findByText("Token is locked");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate token Hermes" }),
    );
    dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByText("Token is locked"),
    ).not.toBeInTheDocument();
  });

  it("disables the confirm button while the regenerate is in flight", async () => {
    const { fetchMock, resolve } = stubPendingSave({
      ...endpoint.tokens[0],
      token: "pa2a_fresh",
    });
    render(
      <A2aTokens
        orgId="org1"
        endpoint={
          endpoint as unknown as ComponentProps<typeof A2aTokens>["endpoint"]
        }
        mutate={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate token Hermes" }),
    );
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Regenerate" });
    expect(confirm).toHaveClass("bg-destructive");

    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    expect(confirm).toHaveTextContent("Regenerating...");

    fireEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolve();
    await waitFor(() =>
      expect(screen.getByLabelText("Token")).toHaveValue("pa2a_fresh"),
    );
  });
});
