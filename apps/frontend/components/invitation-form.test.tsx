import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { invitationCreateSchema, type Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";
import {
  authMock,
  swrMock,
  toastError,
  toastSuccess,
  setData,
  setError,
  setLoading,
  resetFormHarness,
  stubAcceptedSave,
  stubRejectedSave,
} from "@/test/form-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { InvitationForm } from "./invitation-form";

function renderForm(onSuccess?: (invitation: Serialized<Invitation>) => void) {
  return render(<InvitationForm orgId="org1" onSuccess={onSuccess} />);
}

function submit() {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "user@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));
}

beforeEach(() => {
  resetFormHarness();
  setData({ results: [] });
});

describe("InvitationForm conflict handling", () => {
  it("shows the backend's message against the Email field on a duplicate invite", async () => {
    stubRejectedSave(
      "A pending invitation already exists for this user and organization",
      409,
    );

    renderForm();
    submit();

    expect(
      await screen.findByText(
        "A pending invitation already exists for this user and organization",
      ),
    ).toBeInTheDocument();
  });

  it("never discards a rejection silently — a plain 400 message still surfaces", async () => {
    stubRejectedSave("You cannot invite yourself", 400);

    renderForm();
    submit();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("You cannot invite yourself"),
    );
  });

  it("clears the form and reports success once the invite is accepted", async () => {
    const fetchMock = stubAcceptedSave({ id: "inv-1" }, 201);

    renderForm();
    submit();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Invitation created"),
    );
    expect(screen.getByLabelText("Email")).toHaveValue("");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/invitations",
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, invitationCreateSchema),
    ).toEqual({ email: "user@example.com" });
  });

  it("hands the created invitation to its caller", async () => {
    const created = {
      id: "inv-1",
      email: "user@example.com",
      organizationId: "org1",
      invitedBy: null,
      status: "pending",
      token: "tok-1",
      expiresAt: "2030-01-01T00:00:00.000Z",
      createdAt: "2029-12-01T00:00:00.000Z",
    };
    stubAcceptedSave(created, 201);
    const onSuccess = vi.fn();

    renderForm(onSuccess);
    submit();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(created));
  });
});

describe("InvitationForm Blueprints", () => {
  it("names the switch group and ties its error to it", async () => {
    setData({ results: [{ id: "b1", name: "Alpha" }] });
    stubRejectedSave(
      [{ path: ["blueprintIds"], message: "Blueprint is unavailable" }],
      400,
    );
    renderForm();

    const group = screen.getByRole("group", {
      name: "Blueprints (optional)",
    });
    expect(
      within(group).getByRole("switch", { name: "Alpha" }),
    ).toBeInTheDocument();

    submit();

    expect(
      await screen.findByText("Blueprint is unavailable"),
    ).toBeInTheDocument();
    expect(group).toHaveAccessibleDescription(/Blueprint is unavailable/);
  });

  it("sends the chosen Blueprints in the arranged order, with the trimmed Workspace name", async () => {
    setData({
      results: [
        { id: "b1", name: "Alpha" },
        { id: "b2", name: "Beta" },
      ],
    });
    const fetchMock = stubAcceptedSave({ id: "inv-1" }, 201);
    renderForm();

    fireEvent.click(screen.getByRole("switch", { name: "Alpha" }));
    fireEvent.click(screen.getByRole("switch", { name: "Beta" }));
    for (const [name, tooltip] of [
      ["Move Alpha later", /^Move later$/],
      ["Remove Alpha", /^Remove$/],
      ["Move Beta earlier", /^Move earlier$/],
    ] as const) {
      act(() => screen.getByRole("button", { name }).focus());
      expect(screen.getByRole("tooltip")).toHaveTextContent(tooltip);
    }
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Move .* earlier$/ })[1],
    );
    fireEvent.change(screen.getByLabelText("Workspace name"), {
      target: { value: "  Team space  " },
    });
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      expectSentBodyToMatchSchema(fetchMock, invitationCreateSchema),
    ).toEqual({
      email: "user@example.com",
      workspaceName: "Team space",
      blueprintIds: ["b2", "b1"],
    });
  });
});

describe("InvitationForm Blueprints read", () => {
  const noneText = /No blueprints in this organization yet/;

  it("doesn't claim there are no Blueprints while the read is loading", () => {
    setLoading();

    renderForm();

    expect(screen.queryByText(noneText)).not.toBeInTheDocument();
  });

  it("shows the read failure instead of claiming there are none", () => {
    setData(undefined);
    setError(new Error("500"));

    renderForm();

    expect(screen.getByText(/Failed to load blueprints/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText(noneText)).not.toBeInTheDocument();
  });

  it("points Create one at the Blueprint create page, not the list", () => {
    renderForm();

    expect(screen.getByRole("link", { name: "Create one" })).toHaveAttribute(
      "href",
      "/org1/settings/blueprints/create",
    );
  });
});
