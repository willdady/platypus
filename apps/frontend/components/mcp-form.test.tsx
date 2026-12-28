import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  authMock,
  authState,
  swrMock,
  setData,
  setError,
  resetFormHarness,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  stubSaveSequence,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";
import {
  mcpCreateSchema,
  mcpTestSchema,
  mcpUpdateSchema,
} from "@platypus/schemas";
import { expectSentBodyToMatchSchema, selectOption } from "@/test/test-utils";
import {
  OAUTH_MCP_ERROR_EVENT,
  OAUTH_MCP_SUCCESS_EVENT,
} from "@/lib/constants";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { McpForm } from "./mcp-form";
import { toast } from "sonner";

function savedMcpBody(fetchMock: ReturnType<typeof vi.fn>) {
  return expectSentBodyToMatchSchema(fetchMock, mcpUpdateSchema);
}

type FetchCall = [url: string, init: RequestInit];

function fetchCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls as FetchCall[];
}

describe("McpForm secret reveal", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("toggles the bearer token between masked and revealed", () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "Bearer",
      bearerToken: "secret-token",
    });
    render(<McpForm orgId="org1" mcpId="m1" />);

    const input = screen.getByLabelText("Bearer token");
    expect(input).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show bearer token" }));
    expect(input).toHaveAttribute("type", "text");

    fireEvent.click(screen.getByRole("button", { name: "Hide bearer token" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("toggles the OAuth client secret between masked and revealed", () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
    });
    render(<McpForm orgId="org1" mcpId="m1" />);

    const input = screen.getByLabelText("Client secret");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAccessibleDescription(
      "Leave blank if the server supports dynamic client registration.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Show client secret" }));
    expect(input).toHaveAttribute("type", "text");

    fireEvent.click(screen.getByRole("button", { name: "Hide client secret" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("shows a validation error inline, linked to the secret input", async () => {
    stubRejectedSave([
      { path: ["bearerToken"], message: "Bearer token is required" },
    ]);
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "Bearer",
      bearerToken: "secret-token",
    });
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(await screen.findByText("Bearer token is required")).toBeVisible();
    const input = screen.getByLabelText("Bearer token");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Bearer token is required");
  });
});

describe("McpForm save feedback", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("toasts that the MCP server was created", async () => {
    stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "http://mcp.test" },
    });
    await setupUser().type(screen.getByLabelText("Name"), "Docs{Enter}");

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("MCP server created"),
    );
  });

  it("toasts that the MCP server was updated", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
    });
    stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("MCP server updated"),
    );
  });

  it("toasts that the MCP server was deleted", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
    });
    stubAcceptedSave({});
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.click(await screen.findByRole("button", { name: /Delete/ }));
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("MCP server deleted"),
    );
  });
});

describe("McpForm locked delete", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("shows the backend's guidance, not an error toast, when the MCP is Shared", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
    });
    stubRejectedSave(
      "This MCP server is managed at the organization level",
      403,
    );

    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "This MCP server is managed at the organization level",
      ),
    );
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("keeps any other refused delete in the dialog", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
    });
    stubRejectedSave("Still used by an Agent", 409);

    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    expect(
      await screen.findByText("Still used by an Agent"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });
});

describe("McpForm record revalidation", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("keeps an unsaved edit when the OAuth status flips underneath it", () => {
    const mcp = {
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthAuthorized: false,
    };
    setData(mcp);
    const { rerender } = render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Edited" },
    });
    setData({ ...mcp, oauthAuthorized: true });
    rerender(<McpForm orgId="org1" mcpId="m1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("Edited");
    expect(screen.getByText("Authorized")).toBeInTheDocument();
  });
});

describe("McpForm read-only", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("is read-only for an undelegated Workspace Owner", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      providerSelfManagement: false,
      mcpSelfManagement: false,
    };
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthAuthorized: false,
      scope: "workspace",
    });

    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(/Owner-managed MCP servers are turned off/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByLabelText("URL")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Test connection" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Authorize" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
  });

  it("shows a read-only create form to an undelegated Workspace Owner", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      providerSelfManagement: false,
      mcpSelfManagement: false,
    };

    render(<McpForm orgId="org1" workspaceId="ws1" />);

    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByText(/Owner-managed MCP servers are turned off/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });

  it("is read-only for a Shared MCP opened from a Workspace", () => {
    setData({
      id: "m1",
      name: "Shared",
      url: "http://mcp.test",
      authType: "None",
      scope: "organization",
    });

    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    expect(
      screen.getByText(/managed at the Organization level/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
  });
});

describe("McpForm detail read failures", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("shows a not-found state with the way back when the MCP is gone", () => {
    setError({ status: 404 });

    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    expect(screen.getByText("Not found")).toBeInTheDocument();
    expect(screen.getByText(/no longer exists/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to MCP servers" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings/mcp");
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("shows the failure state on a server error, not a blank editable form", () => {
    setError({ status: 500 });

    render(<McpForm orgId="org1" mcpId="m1" />);

    expect(screen.getByText("Couldn't load MCP server")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update" }),
    ).not.toBeInTheDocument();
  });
});

describe("McpForm form submission", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" workspaceId="ws1" />);

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "http://mcp.test" },
    });
    await setupUser().type(screen.getByLabelText("Name"), "Docs{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      expectSentBodyToMatchSchema(fetchMock, mcpCreateSchema),
    ).toMatchObject({ name: "Docs" });
  });
});

describe("McpForm save payload", () => {
  afterEach(() => {
    resetFormHarness();
  });

  it("sends only the credential the chosen Auth uses, and only named headers", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "Bearer",
      bearerToken: "secret-token",
      headers: { "X-Api": "1" },
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    await selectOption(screen.getByRole("combobox", { name: "Auth" }), "None");
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    expect(screen.getByRole("textbox", { name: "Header 1 name" })).toHaveValue(
      "X-Api",
    );
    expect(screen.getByRole("textbox", { name: "Header 2 name" })).toHaveValue(
      "",
    );
    expect(screen.getByRole("textbox", { name: "Header 1 value" })).toHaveValue(
      "1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/mcps/m1",
    );
    expect(savedMcpBody(fetchMock)).toEqual({
      name: "Docs",
      url: "http://mcp.test",
      headers: { "X-Api": "1" },
      authType: "None",
    });
  });

  it("keeps the stored client secret and trims the scopes on an Organization MCP", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthRequestedScope: "  calendar email  ",
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    expect(screen.getByLabelText("Client secret")).toHaveAttribute(
      "placeholder",
      "Leave blank to keep current",
    );
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/mcps/m1",
    );
    expect(savedMcpBody(fetchMock)).toEqual({
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthRequestedScope: "calendar email",
    });
  });

  it("sends a Client ID the user edited", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.change(screen.getByLabelText("Client ID"), {
      target: { value: "new-client" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedMcpBody(fetchMock)).toMatchObject({
      oauthClientId: "new-client",
    });
  });

  it("shows client credentials as an OAuth grant and drops the client on a grant change", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "registered-client",
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    expect(screen.getByRole("combobox", { name: "Auth" })).toHaveTextContent(
      "OAuth",
    );
    expect(screen.queryByLabelText("Issuer")).not.toBeInTheDocument();
    await selectOption(
      screen.getByRole("combobox", { name: "Grant type" }),
      "Client credentials (service account)",
    );

    expect(screen.getByLabelText("Client ID")).toHaveValue("");
    expect(screen.getByLabelText("Client secret")).toHaveAttribute(
      "placeholder",
      "OAuth client secret",
    );
    expect(
      screen.queryByRole("button", { name: "Authorize" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Issuer"), {
      target: { value: "https://auth.example.com/tenant" },
    });
    fireEvent.change(screen.getByLabelText("Client ID"), {
      target: { value: "service" },
    });
    fireEvent.change(screen.getByLabelText("Client secret"), {
      target: { value: "service-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedMcpBody(fetchMock)).toEqual({
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthClientSecret: "service-secret",
      oauthIssuer: "https://auth.example.com/tenant",
      oauthRequestedScope: "",
    });
  });

  it("asks for the secret again once the URL of a client-credentials MCP changes", () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthIssuer: "https://auth.example.com/tenant",
    });
    render(<McpForm orgId="org1" mcpId="m1" />);

    const secret = screen.getByLabelText("Client secret");
    expect(secret).toHaveAttribute(
      "placeholder",
      "Leave blank to keep current",
    );
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "http://other.test" },
    });
    expect(secret).toHaveAttribute("placeholder", "OAuth client secret");
  });

  it.each([
    ["Client ID", "other-service"],
    ["Issuer", "https://auth.example.com/other"],
  ])(
    "asks for the secret again once the %s of a client-credentials MCP changes",
    (label, value) => {
      setData({
        id: "m1",
        name: "Docs",
        url: "http://mcp.test",
        authType: "ClientCredentials",
        oauthClientId: "service",
        oauthIssuer: "https://auth.example.com/tenant",
      });
      render(<McpForm orgId="org1" mcpId="m1" />);

      const secret = screen.getByLabelText("Client secret");
      expect(secret).toHaveAttribute(
        "placeholder",
        "Leave blank to keep current",
      );
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      expect(secret).toHaveAttribute("placeholder", "OAuth client secret");
    },
  );

  it("saves emptied scopes on an authorization-code MCP", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthRequestedScope: "calendar",
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.change(screen.getByLabelText("OAuth scopes"), {
      target: { value: "  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedMcpBody(fetchMock)).toMatchObject({
      authType: "OAuth",
      oauthRequestedScope: "",
    });
  });

  it("saves emptied scopes and resends the client ID of a client-credentials MCP", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthIssuer: "https://auth.example.com/tenant",
      oauthRequestedScope: "read",
    });
    const fetchMock = stubAcceptedSave({ id: "m1" });
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.change(screen.getByLabelText("OAuth scopes"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedMcpBody(fetchMock)).toEqual({
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthIssuer: "https://auth.example.com/tenant",
      oauthRequestedScope: "",
    });
  });
});

describe("McpForm test connection", () => {
  afterEach(() => {
    resetFormHarness();
  });

  const renderBearerMcp = () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "Bearer",
      bearerToken: "secret-token",
    });
    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);
  };

  it("tests the unsaved form and lists the tools, flagging names too long to namespace", async () => {
    const fetchMock = stubAcceptedSave({
      success: true,
      toolNames: ["docs_search"],
      invalidToolNames: ["docs_a_very_long_tool_name"],
    });
    renderBearerMcp();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(
      await screen.findByText("Connection successful"),
    ).toBeInTheDocument();
    expect(screen.getByText("Found 1 tool")).toBeInTheDocument();
    expect(screen.getByText("docs_search")).toHaveClass(
      "bg-secondary",
      "text-secondary-foreground",
    );
    expect(screen.getByText(/names are too long/)).toHaveClass(
      "text-warning-foreground",
    );
    expect(screen.getByText("docs_a_very_long_tool_name")).toHaveClass(
      "bg-warning/10",
      "text-warning-foreground",
    );
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "success",
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/mcps/m1/test",
    );
    expect(expectSentBodyToMatchSchema(fetchMock, mcpTestSchema)).toEqual({
      url: "http://mcp.test",
      authType: "Bearer",
      bearerToken: "secret-token",
      name: "Docs",
    });
  });

  it("shows why the connection failed, and drops the result once the form is edited", async () => {
    stubAcceptedSave({ success: false, error: "401 from upstream" });
    renderBearerMcp();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(await screen.findByText("Connection failed")).toBeInTheDocument();
    expect(screen.getByText("401 from upstream")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "http://other.test" },
    });

    expect(screen.queryByText("Connection failed")).not.toBeInTheDocument();
  });

  it("tests a client-credentials MCP with the fields a save would send", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthIssuer: "https://auth.example.com/tenant",
      oauthRequestedScope: "read",
    });
    const fetchMock = stubAcceptedSave({ success: true, toolNames: [] });
    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);

    fireEvent.change(screen.getByLabelText("OAuth scopes"), {
      target: { value: "  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(expectSentBodyToMatchSchema(fetchMock, mcpTestSchema)).toEqual({
      name: "Docs",
      url: "http://mcp.test",
      authType: "ClientCredentials",
      oauthClientId: "service",
      oauthIssuer: "https://auth.example.com/tenant",
      oauthRequestedScope: "",
    });
  });
});

describe("McpForm OAuth", () => {
  afterEach(() => {
    resetFormHarness();
  });

  const renderOAuthMcp = (oauthAuthorized: boolean) => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthAuthorized,
    });
    return render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);
  };

  it("keeps the browser from filling a saved login into the client fields", () => {
    renderOAuthMcp(false);

    expect(screen.getByLabelText("Client ID")).toHaveAttribute(
      "autocomplete",
      "off",
    );
    expect(screen.getByLabelText("Client secret")).toHaveAttribute(
      "autocomplete",
      "new-password",
    );
  });

  it("accepts an OAuth completion message only from its own origin", () => {
    renderOAuthMcp(false);
    const completion = (origin: string) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          data: { type: OAUTH_MCP_SUCCESS_EVENT },
        }),
      );

    completion("https://evil.test");
    expect(toast.success).not.toHaveBeenCalled();

    completion(window.location.origin);
    expect(toast.success).toHaveBeenCalledWith("OAuth authorization completed");
  });

  it("labels Authorize as Authorizing while the authorization is pending", async () => {
    stubPendingSave({ id: "m1" });
    renderOAuthMcp(false);

    fireEvent.click(await screen.findByRole("button", { name: "Authorize" }));

    expect(
      await screen.findByRole("button", { name: "Authorizing..." }),
    ).toBeDisabled();
  });

  it("saves, then forces a fresh flow when re-authorizing", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "m1" } },
      { status: 200, body: { alreadyAuthorized: true } },
    );
    renderOAuthMcp(true);

    fireEvent.click(screen.getByRole("button", { name: "Re-authorize" }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Already authorized"),
    );
    expect(fetchCalls(fetchMock).map(([url]) => url)).toEqual([
      "http://test/organizations/org1/workspaces/ws1/mcps/m1",
      "http://test/organizations/org1/workspaces/ws1/mcps/m1/oauth/authorize?force=true",
    ]);
  });

  it("does not resend a Client ID edit that Authorize already saved", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "m1" } },
      { status: 200, body: { alreadyAuthorized: true } },
      { status: 200, body: { id: "m1" } },
    );
    renderOAuthMcp(true);

    fireEvent.change(screen.getByLabelText("Client ID"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Re-authorize" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Already authorized"),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, mcpUpdateSchema, 0),
    ).toMatchObject({ oauthClientId: "" });

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(savedMcpBody(fetchMock)).not.toHaveProperty("oauthClientId");
  });

  it("shows the Client ID a URL change cleared, and sends it when re-entered", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: { id: "m1", oauthClientId: null } },
      { status: 200, body: { alreadyAuthorized: true } },
      { status: 200, body: { id: "m1", oauthClientId: "client-id" } },
    );
    renderOAuthMcp(true);

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "http://moved.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Re-authorize" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Client ID")).toHaveValue(""),
    );

    fireEvent.change(screen.getByLabelText("Client ID"), {
      target: { value: "client-id" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(savedMcpBody(fetchMock)).toMatchObject({
      oauthClientId: "client-id",
    });
  });

  it("keeps one popup poll at a time and stops it on unmount", async () => {
    stubSaveSequence(
      { status: 200, body: { id: "m1" } },
      { status: 200, body: { authorizationUrl: "https://idp.test/auth" } },
      { status: 200, body: { id: "m1" } },
      { status: 200, body: { authorizationUrl: "https://idp.test/auth" } },
    );
    const openMock = vi.fn(() => ({ closed: false }));
    vi.stubGlobal("open", openMock);
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    const polls = (): ReturnType<typeof setInterval>[] =>
      setIntervalSpy.mock.results
        .filter((_, i) => setIntervalSpy.mock.calls[i][1] === 500)
        .map((r) => r.value as ReturnType<typeof setInterval>);
    const live = (): ReturnType<typeof setInterval>[] =>
      polls().filter(
        (id) => !clearIntervalSpy.mock.calls.some(([c]) => c === id),
      );
    const { unmount } = renderOAuthMcp(false);

    const authorize = async (opens: number) => {
      fireEvent.click(await screen.findByRole("button", { name: "Authorize" }));
      await waitFor(() => expect(openMock).toHaveBeenCalledTimes(opens));
    };

    await authorize(1);
    expect(live()).toHaveLength(1);

    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: { type: OAUTH_MCP_ERROR_EVENT, message: "denied" },
      }),
    );
    await authorize(2);
    expect(polls()).toHaveLength(2);
    expect(live()).toHaveLength(1);

    unmount();
    expect(live()).toHaveLength(0);
  });

  it("falls back to this window when the popup is blocked", async () => {
    stubSaveSequence(
      { status: 200, body: { id: "m1" } },
      { status: 200, body: { authorizationUrl: "https://idp.test/auth" } },
    );
    vi.stubGlobal(
      "open",
      vi.fn(() => null),
    );
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, replace });
    renderOAuthMcp(false);

    fireEvent.click(await screen.findByRole("button", { name: "Authorize" }));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("https://idp.test/auth"),
    );
  });
});

describe("McpForm duplicate header names", () => {
  afterEach(() => resetFormHarness());

  function renderWithOneHeader() {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
      headers: { "X-Trace": "one" },
    });
    render(<McpForm orgId="org1" mcpId="m1" />);
  }

  function addHeader(name: string) {
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: name },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 value" }), {
      target: { value: "two" },
    });
  }

  const addCollidingHeader = () => addHeader("x-trace");

  it("refuses to save headers whose names differ only in case", () => {
    const fetchMock = stubAcceptedSave({ id: "m1" });
    renderWithOneHeader();
    addCollidingHeader();

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(screen.getByText(/Duplicate header name "x-trace"/)).toBeVisible();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: "X-Other" },
    });

    expect(
      screen.queryByText(/Duplicate header name "x-trace"/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toBeEnabled();
  });

  it("clears a hidden OAuth scopes error when Auth leaves OAuth", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthRequestedScope: "calendar",
    });
    stubRejectedSave(
      [{ path: ["oauthRequestedScope"], message: "Scope is not allowed" }],
      400,
    );
    render(<McpForm orgId="org1" mcpId="m1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));
    expect(await screen.findByText("Scope is not allowed")).toBeVisible();
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();

    await selectOption(screen.getByRole("combobox", { name: "Auth" }), "None");

    expect(screen.queryByText("Scope is not allowed")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toBeEnabled();
  });

  it("shows no error toast when the header names are unique", async () => {
    const fetchMock = stubAcceptedSave({ id: "m1" });
    renderWithOneHeader();
    addHeader("X-Request-Id");

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("refuses to test the connection with a duplicate header", () => {
    const fetchMock = stubAcceptedSave({ id: "m1" });
    renderWithOneHeader();
    addCollidingHeader();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(screen.getByText(/Duplicate header name "x-trace"/)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("refuses Authorize with a duplicate header inline, without a toast or OAuth call", async () => {
    const fetchMock = stubAcceptedSave({ id: "m1" });
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "OAuth",
      oauthClientId: "client-id",
      oauthIssuer: "https://auth.example.com",
      headers: { "X-Trace": "one" },
    });
    render(<McpForm orgId="org1" workspaceId="ws1" mcpId="m1" />);
    addCollidingHeader();

    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));

    expect(
      await screen.findByText(/Duplicate header name "x-trace"/),
    ).toBeVisible();
    expect(toastError).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("McpForm advanced settings", () => {
  afterEach(() => resetFormHarness());

  it("keeps Custom headers collapsed for a new MCP without saved headers", () => {
    render(<McpForm orgId="org1" workspaceId="ws1" />);

    const trigger = screen.getByRole("button", { name: "Advanced settings" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Custom headers")).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Custom headers")).toBeInTheDocument();
  });

  it("opens Advanced settings automatically when headers are saved", () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
      headers: { "X-Api": "1" },
    });
    render(<McpForm orgId="org1" mcpId="m1" />);

    expect(
      screen.getByRole("button", { name: "Advanced settings" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Header 1 name" })).toHaveValue(
      "X-Api",
    );
  });

  it("opens Advanced settings when a header error appears while it is collapsed", async () => {
    setData({
      id: "m1",
      name: "Docs",
      url: "http://mcp.test",
      authType: "None",
      headers: { "X-Api": "1" },
    });
    stubRejectedSave([{ path: ["headers"], message: "Headers are invalid" }]);
    render(<McpForm orgId="org1" mcpId="m1" />);

    const trigger = screen.getByRole("button", { name: "Advanced settings" });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(await screen.findByText("Headers are invalid")).toBeVisible();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });
});
