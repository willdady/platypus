import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  authMock,
  swrMock,
  push,
  resetFormHarness,
  setData,
  setDataFor,
  setupUser,
  toastError,
  toastSuccess,
  jsonResponse,
  stubAcceptedSave,
  stubRejectedSave,
} from "@/test/form-test-harness";
import { webhookCreateSchema } from "@platypus/schemas";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";
import { expectSentBodyToMatchSchema } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
// why: the create form keys no fetch off a webhook id, so SWR has nothing
vi.mock("swr", () => swrMock);

import { WebhookForm } from "./webhook-form";

function renderForm() {
  return render(<WebhookForm orgId="org1" workspaceId="ws1" />);
}

function savedCreateBody(fetchMock: ReturnType<typeof vi.fn>) {
  return expectSentBodyToMatchSchema(fetchMock, webhookCreateSchema);
}

describe("WebhookForm event picker", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("groups the Trigger run events under their own heading", () => {
    renderForm();

    const group = screen.getByRole("group", { name: "Trigger runs" });
    for (const label of [
      "Trigger run succeeded",
      "Trigger run failed",
      "Trigger run cancelled",
      "Trigger run suppressed",
    ]) {
      expect(
        within(group).getByRole("switch", { name: label }),
      ).toBeInTheDocument();
    }
    expect(
      within(screen.getByRole("group", { name: "Cards" })).getByRole("switch", {
        name: "Card moved",
      }),
    ).toBeInTheDocument();
  });
});

describe("WebhookForm form submission", () => {
  beforeEach(() => resetFormHarness());

  it("stops the Name at 100 characters, the most a save accepts", () => {
    renderForm();

    expect(screen.getByLabelText("Name")).toHaveAttribute("maxLength", "100");
  });

  it("saves on Enter in the Name field", async () => {
    const fetchMock = stubAcceptedSave({ id: "w1" });
    renderForm();

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com/hook" },
    });
    await setupUser().type(screen.getByLabelText("Name"), "Deploy hook{Enter}");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(savedCreateBody(fetchMock)).toMatchObject({ name: "Deploy hook" });
  });
});

describe("WebhookForm save navigation", () => {
  beforeEach(() => resetFormHarness());

  it("opens the new Webhook's page at the signing secret after create", async () => {
    stubAcceptedSave({ id: "w1" });
    renderForm();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Deploy hook" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com/hook" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/settings/webhooks/w1#signing-secret",
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Webhook created");
  });

  it("returns to the Webhooks list when updating an existing Webhook", async () => {
    const record = {
      id: "wh1",
      name: "Ops",
      url: "https://hooks.test/ops",
      events: ["notification.created"],
      enabled: true,
      headers: null,
      signingSecret: "whsec_old",
    };
    setDataFor("/webhooks/wh1", record);
    const fetchMock = stubAcceptedSave(record);
    render(<WebhookForm orgId="org1" workspaceId="ws1" webhookId="wh1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/settings/webhooks",
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Webhook updated");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("WebhookForm validation error surfacing", () => {
  beforeEach(() => {
    resetFormHarness();
  });

  it("saves, shows the rejected events error, then saves again once corrected", async () => {
    const fetchMock = stubRejectedSave([
      { path: ["events"], message: "At least one event is required" },
    ]);

    renderForm();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Deploy hook" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com/hook" },
    });
    const saveButton = screen.getByRole("button", { name: "Save" });
    fireEvent.click(saveButton);

    expect(
      await screen.findByText("At least one event is required"),
    ).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    fireEvent.click(
      screen.getByRole("switch", { name: "Notification created" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByText("At least one event is required"),
      ).not.toBeInTheDocument(),
    );
    expect(saveButton).toBeEnabled();

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: "w1" }));
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/settings/webhooks/w1#signing-secret",
      ),
    );
    const body = savedCreateBody(fetchMock);
    expect(body.events).not.toContain("notification.created");
    expect(body.events).toContain("notification.updated");
    expect(body.headers).toBeNull();
  });

  it("clears the enabled field's error when the switch is toggled", async () => {
    stubRejectedSave([{ path: ["enabled"], message: "Invalid enabled" }]);

    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Invalid enabled")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }));

    await waitFor(() =>
      expect(screen.queryByText("Invalid enabled")).not.toBeInTheDocument(),
    );
  });

  it("retracts a row-level headers error only when that row is edited", async () => {
    stubRejectedSave([
      { path: ["headers", "X-Foo"], message: "Header value is too long" },
    ]);

    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 1 name" }), {
      target: { value: "X-Foo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 1 value" }), {
      target: { value: "bar" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Header value is too long"),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: "X-Bar" },
    });
    expect(screen.getByText("Header value is too long")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Header 1 name" }), {
      target: { value: "X-Foo-Fixed" },
    });
    await waitFor(() =>
      expect(
        screen.queryByText("Header value is too long"),
      ).not.toBeInTheDocument(),
    );
  });
});

describe("WebhookForm regenerate", () => {
  beforeEach(() => resetFormHarness());

  const record = {
    id: "wh1",
    name: "Ops",
    url: "https://hooks.test/ops",
    events: ["notification.created"],
    enabled: true,
    headers: null,
    signingSecret: "whsec_old",
  };

  const renderEdit = () => {
    setDataFor("/webhooks/wh1", record);
    render(<WebhookForm orgId="org1" workspaceId="ws1" webhookId="wh1" />);
  };

  it("scrolls the masked signing secret into view when opened just after create", async () => {
    window.location.hash = "#signing-secret";
    const scrollIntoView = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {});
    try {
      renderEdit();

      const secret = await screen.findByLabelText("Signing secret");
      expect(secret).toHaveAttribute("type", "password");
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
      expect(window.location.hash).toBe("");
    } finally {
      scrollIntoView.mockRestore();
      window.location.hash = "";
    }
  });

  it("keeps a refused regenerate in the dialog with the backend's message", async () => {
    stubRejectedSave("Signing secret is managed elsewhere", 409);
    renderEdit();

    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    expect(
      await within(dialog).findByText("Signing secret is managed elsewhere"),
    ).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("clears a refusal when the dialog is cancelled", async () => {
    stubRejectedSave("Signing secret is managed elsewhere", 409);
    renderEdit();

    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await within(dialog).findByText("Signing secret is managed elsewhere");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    const reopened = await screen.findByRole("dialog");
    expect(
      within(reopened).queryByText("Signing secret is managed elsewhere"),
    ).not.toBeInTheDocument();
  });

  it("closes the dialog after a successful regenerate", async () => {
    stubAcceptedSave({ message: "ok" });
    renderEdit();

    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
});

describe("WebhookForm delete", () => {
  beforeEach(() => resetFormHarness());

  it("keeps a refused delete in the dialog, with the backend's message", async () => {
    setData({
      id: "wh1",
      name: "Ops",
      url: "https://hooks.test/ops",
      events: ["card.created"],
      enabled: true,
    });
    stubRejectedSave("Webhook is busy", 409);

    render(<WebhookForm orgId="org1" workspaceId="ws1" webhookId="wh1" />);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText("Webhook is busy")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("WebhookForm duplicate header names", () => {
  beforeEach(() => resetFormHarness());

  async function addHeaders(secondName = "x-trace") {
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com/hook" },
    });
    await setupUser().type(screen.getByLabelText("Name"), "Deploy hook");

    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 1 name" }), {
      target: { value: "X-Trace" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Header 1 value" }), {
      target: { value: "one" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add header" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: secondName },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 value" }), {
      target: { value: "two" },
    });
  }

  it("refuses to save two headers whose names differ only in case", async () => {
    const fetchMock = stubAcceptedSave({ id: "w1" });
    renderForm();
    await addHeaders();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/Duplicate header name "x-trace"/),
    ).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows no error toast when the header names are unique", async () => {
    const fetchMock = stubAcceptedSave({ id: "w1" });
    renderForm();
    await addHeaders("X-Request-Id");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("saves once the duplicate is renamed", async () => {
    const fetchMock = stubAcceptedSave({ id: "w1" });
    renderForm();
    await addHeaders();

    fireEvent.change(screen.getByRole("textbox", { name: "Header 2 name" }), {
      target: { value: "X-Request-Id" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
