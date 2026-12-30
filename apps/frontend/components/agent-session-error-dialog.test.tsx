import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { APICallError } from "ai";
import { setupUser } from "@/test/test-utils";

const copyWithToast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clipboard", () => ({ copyWithToast }));

import { AgentSessionErrorDialog } from "./agent-session-error-dialog";

// why: a property, so an explicit undefined isn't defaulted
function renderDialog(
  {
    error,
    canUploadToSandbox,
  }: { error?: Error; canUploadToSandbox?: boolean } = {
    error: new Error("Rate limited"),
  },
) {
  const onOpenChange = vi.fn();
  render(
    <AgentSessionErrorDialog
      isOpen
      onOpenChange={onOpenChange}
      error={error}
      canUploadToSandbox={canUploadToSandbox}
    />,
  );
  return onOpenChange;
}

function fileRefusal(files: string[] = ["scan.pdf"]) {
  const responseBody = JSON.stringify({
    error: "No readable text could be extracted from scan.pdf.",
    files,
  });
  return new APICallError({
    message: responseBody,
    url: "http://localhost:4001/sessions/turns",
    requestBodyValues: {},
    statusCode: 400,
    responseBody,
  });
}

function copyButton() {
  return screen.getByRole("button", { name: "Copy error details" });
}
// why: no accessible name, so compare the markup with its resting state
function iconMarkup() {
  return copyButton().innerHTML;
}

beforeEach(() => copyWithToast.mockReset());
afterEach(() => vi.useRealTimers());

describe("AgentSessionErrorDialog", () => {
  it("shows the error message", () => {
    renderDialog();

    expect(screen.getByText("Rate limited")).toBeInTheDocument();
  });

  it.each([undefined, new Error("")])(
    "falls back to a generic message for %s",
    (error) => {
      renderDialog({ error });

      expect(
        screen.getByText("An unknown error occurred."),
      ).toBeInTheDocument();
    },
  );

  it("shows a JSON API failure's message in plain words", () => {
    const responseBody = JSON.stringify({
      error:
        "This Agent's Provider is not attached to this Workspace. Ask an Organization admin to attach it.",
    });
    renderDialog({
      error: new APICallError({
        message: responseBody,
        url: "http://localhost:4001/sessions/turns",
        requestBodyValues: {},
        statusCode: 404,
        responseBody,
      }),
    });

    expect(
      screen.getByText(
        "This Agent's Provider is not attached to this Workspace. Ask an Organization admin to attach it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(responseBody)).not.toBeInTheDocument();
  });

  it("closes on OK", async () => {
    const onOpenChange = renderDialog();

    await setupUser().click(screen.getByRole("button", { name: "OK" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the copy action's name on hover", async () => {
    vi.useFakeTimers();
    try {
      renderDialog();
      fireEvent.pointerMove(copyButton(), { pointerType: "mouse" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Copy error details",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  // why: the button shows its own success state, so no success toast is asked for
  it("copies the message and briefly shows a check", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    copyWithToast.mockResolvedValue(true);
    renderDialog();
    const resting = iconMarkup();

    await setupUser().click(copyButton());

    expect(copyWithToast).toHaveBeenCalledWith("Rate limited", false);
    await waitFor(() => expect(iconMarkup()).not.toBe(resting));
    vi.advanceTimersByTime(2000);
    await waitFor(() => expect(iconMarkup()).toBe(resting));
  });

  // why: copyWithToast already reported the failure; the icon must not claim success
  it("keeps the copy icon when copying fails", async () => {
    copyWithToast.mockResolvedValue(false);
    renderDialog();
    const resting = iconMarkup();

    await setupUser().click(copyButton());

    await waitFor(() => expect(copyWithToast).toHaveBeenCalled());
    expect(iconMarkup()).toBe(resting);
  });
});

describe("AgentSessionErrorDialog Sandbox hint", () => {
  it("points a file refusal at Upload to Sandbox when it is offered", () => {
    renderDialog({ error: fileRefusal(), canUploadToSandbox: true });

    expect(screen.getByText(/Upload to Sandbox/)).toBeInTheDocument();
  });

  it("leaves a file refusal without the hint when Upload to Sandbox is not offered", () => {
    renderDialog({ error: fileRefusal() });

    expect(screen.queryByText(/Upload to Sandbox/)).not.toBeInTheDocument();
  });

  it("shows no hint for an ordinary error, even when Upload to Sandbox is offered", () => {
    renderDialog({
      error: new Error("Rate limited"),
      canUploadToSandbox: true,
    });

    expect(screen.queryByText(/Upload to Sandbox/)).not.toBeInTheDocument();
  });
});
