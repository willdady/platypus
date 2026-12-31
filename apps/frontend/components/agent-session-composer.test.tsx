import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PromptInputMessage } from "./ai-elements/prompt-input";
import { silentSubmitError } from "@/lib/silent-submit-error";
import { AgentSessionComposer } from "./agent-session-composer";
import type { InboxRestore } from "@/lib/agent-session-inbox";
import { reportPdf } from "@/test/agent-session-test-fixtures";
import { resetSharedSpies, toastError } from "@/test/test-utils";

function setup({
  onSubmit = vi.fn<(message: PromptInputMessage) => void | Promise<void>>(),
  onQueue,
  onSteer,
  replyInFlight = false,
  restore = null,
}: {
  onSubmit?: (message: PromptInputMessage) => void | Promise<void>;
  onQueue?: (message: PromptInputMessage) => void | Promise<void>;
  onSteer?: (message: PromptInputMessage) => void | Promise<void>;
  replyInFlight?: boolean;
  restore?: InboxRestore | null;
} = {}) {
  const view = render(
    <AgentSessionComposer
      onSubmit={onSubmit}
      onQueue={onQueue}
      onSteer={onSteer}
      replyInFlight={replyInFlight}
      restore={restore}
      canUploadToSandbox={false}
      commands={[]}
      slashEnabled={false}
      placeholder="Ask anything"
      status={replyInFlight ? "streaming" : "ready"}
      disabled={false}
      passthroughFileTypes={[]}
      submit={
        replyInFlight ? (
          <button type="button">Stop</button>
        ) : (
          <button type="submit">Send</button>
        )
      }
    />,
  );
  return {
    ...view,
    textarea: screen.getByLabelText("Message"),
    rerenderWith: (props: Parameters<typeof setup>[0]) =>
      view.rerender(
        <AgentSessionComposer
          onSubmit={props?.onSubmit ?? onSubmit}
          onQueue={props?.onQueue ?? onQueue}
          onSteer={props?.onSteer ?? onSteer}
          replyInFlight={props?.replyInFlight ?? replyInFlight}
          restore={props?.restore ?? restore}
          canUploadToSandbox={false}
          commands={[]}
          slashEnabled={false}
          placeholder="Ask anything"
          status={
            (props?.replyInFlight ?? replyInFlight) ? "streaming" : "ready"
          }
          disabled={false}
          passthroughFileTypes={[]}
          submit={
            (props?.replyInFlight ?? replyInFlight) ? (
              <button type="button">Stop</button>
            ) : (
              <button type="submit">Send</button>
            )
          }
        />,
      ),
  };
}

const createObjectURL = vi.fn(() => "blob:test");
const revokeObjectURL = vi.fn();

beforeEach(() => {
  resetSharedSpies();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

afterEach(() => {
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

describe("Queue while a reply runs", () => {
  it("shows Send and Queue only when the message box has content", () => {
    setup({ replyInFlight: true, onQueue: vi.fn(), onSteer: vi.fn() });

    expect(
      screen.queryByRole("button", { name: "Queue" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "later" },
    });

    expect(screen.getByRole("button", { name: "Queue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("shows Queue and Send when a file is attached without text", () => {
    setup({ replyInFlight: true, onQueue: vi.fn(), onSteer: vi.fn() });

    const input = screen.getByLabelText<HTMLInputElement>("Upload files");
    fireEvent.change(input, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });

    expect(screen.getByRole("button", { name: "Queue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("sends the message with the reply on Send and clears the box once saved", async () => {
    const onSteer = vi.fn().mockResolvedValue(undefined);
    const onQueue = vi.fn();
    const onSubmit = vi.fn();
    setup({ replyInFlight: true, onSteer, onQueue, onSubmit });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "change direction" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(onSteer).toHaveBeenCalledWith(
        expect.objectContaining({ text: "change direction" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Message")).toHaveValue(""),
    );
    expect(onQueue).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the text and attachments when sending with the reply fails", async () => {
    const onSteer = vi.fn().mockRejectedValue(new Error("Skill says queue"));
    setup({ replyInFlight: true, onSteer, onQueue: vi.fn() });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "keep me" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Skill says queue"),
    );
    expect(screen.getByLabelText("Message")).toHaveValue("keep me");
  });

  it("queues the text and clears the box only once it is saved", async () => {
    const onQueue = vi.fn().mockResolvedValue(undefined);
    const onSubmit = vi.fn();
    setup({ replyInFlight: true, onQueue, onSubmit });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "queued" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() =>
      expect(onQueue).toHaveBeenCalledWith(
        expect.objectContaining({ text: "queued" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Message")).toHaveValue(""),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("ignores Queue while a save is in progress and disables the button", async () => {
    let resolveQueue!: () => void;
    const pending = new Promise<void>((resolve) => {
      resolveQueue = resolve;
    });
    const onQueue = vi.fn(() => pending);
    setup({ replyInFlight: true, onQueue });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "queued once" } });
    const queueButton = screen.getByRole("button", { name: "Queue" });

    fireEvent.click(queueButton);

    await waitFor(() => expect(onQueue).toHaveBeenCalledTimes(1));
    expect(queueButton).toBeDisabled();
    fireEvent.click(queueButton);
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(onQueue).toHaveBeenCalledTimes(1);

    resolveQueue();
    await waitFor(() => expect(textarea).toHaveValue(""));
  });

  it("keeps the text and attachments when queueing fails", async () => {
    const onQueue = vi.fn().mockRejectedValue(new Error("Server said no"));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        blob: async () => new Blob(["hi"], { type: "text/plain" }),
      }),
    );
    setup({ replyInFlight: true, onQueue });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "keep me" },
    });
    const input = screen.getByLabelText<HTMLInputElement>("Upload files");
    fireEvent.change(input, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() => expect(onQueue).toHaveBeenCalled());
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Server said no"),
    );
    expect(screen.getByLabelText("Message")).toHaveValue("keep me");
    expect(screen.getByText("note.txt")).toBeInTheDocument();
  });
});

describe("the Queue shortcut", () => {
  it("queues during a reply", async () => {
    const onQueue = vi.fn().mockResolvedValue(undefined);
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    setup({ replyInFlight: true, onQueue, onSubmit });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "queued" } });

    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });

    await waitFor(() =>
      expect(onQueue).toHaveBeenCalledWith(
        expect.objectContaining({ text: "queued" }),
      ),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends when nothing is running", async () => {
    const onQueue = vi.fn().mockResolvedValue(undefined);
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    setup({ replyInFlight: false, onQueue, onSubmit });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "sent" } });

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ text: "sent" }),
      ),
    );
    expect(onQueue).not.toHaveBeenCalled();
  });

  it("does nothing while composing IME input", () => {
    const onQueue = vi.fn();
    setup({ replyInFlight: true, onQueue, onSteer: vi.fn() });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "にほんご" } });

    fireEvent.keyDown(textarea, {
      key: "Enter",
      metaKey: true,
      isComposing: true,
    });

    expect(onQueue).not.toHaveBeenCalled();
  });

  it("sends with the reply on a plain Enter during a reply", async () => {
    const onQueue = vi.fn();
    const onSteer = vi.fn().mockResolvedValue(undefined);
    const onSubmit = vi.fn();
    setup({ replyInFlight: true, onQueue, onSteer, onSubmit });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "change direction" } });

    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() =>
      expect(onSteer).toHaveBeenCalledWith(
        expect.objectContaining({ text: "change direction" }),
      ),
    );
    expect(onQueue).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves plain Enter to add a new line on a phone", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const onSubmit = vi.fn();
    setup({ replyInFlight: false, onSubmit });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "line" } });

    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves plain Enter to add a new line on a phone during a reply too", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const onSteer = vi.fn();
    setup({ replyInFlight: true, onSteer, onQueue: vi.fn() });
    const textarea = screen.getByLabelText("Message");
    fireEvent.change(textarea, { target: { value: "line" } });

    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(onSteer).not.toHaveBeenCalled();
  });
});

describe("focus on opening", () => {
  it("focuses the message box with a mouse", () => {
    setup();
    expect(screen.getByLabelText("Message")).toHaveFocus();
  });

  it("leaves the message box unfocused on a touch screen, so the keyboard stays closed", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    setup();
    expect(screen.getByLabelText("Message")).not.toHaveFocus();
  });
});

describe("restoring messages returned by Stop", () => {
  it("puts returned text before the draft and returned attachments back in the box", async () => {
    const onSubmit = vi.fn();
    const view = setup({ onSubmit });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "my draft" },
    });

    view.rerenderWith({
      onSubmit,
      restore: {
        id: 1,
        text: "first\n\nsecond",
        files: [reportPdf],
        sandboxUploads: [{ path: "data.csv", size: 12 }],
      },
    });

    const textarea = screen.getByLabelText("Message");
    expect(textarea).toHaveValue("first\n\nsecond\n\nmy draft");
    expect(screen.getAllByText("report.pdf").length).toBeGreaterThan(0);
    expect(screen.getByText("data.csv")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          text: "first\n\nsecond\n\nmy draft",
          files: [reportPdf],
          sandboxUploads: [{ path: "data.csv", size: 12 }],
        }),
      ),
    );
  });

  it("sends a restored stored file URL as it was given", async () => {
    const storedFile = {
      type: "file" as const,
      url: "https://cdn.example.com/org-1/ws-1/session-1/entry/0-abc.pdf",
      mediaType: "application/pdf",
      filename: "report.pdf",
    };
    const onSubmit = vi.fn();
    setup({
      onSubmit,
      restore: {
        id: 1,
        text: "",
        files: [storedFile],
        sandboxUploads: [],
      },
    });
    expect(screen.getAllByText("report.pdf").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const message = onSubmit.mock.calls[0]?.[0] as PromptInputMessage;
    expect(message.files).toEqual([storedFile]);
  });

  it("does not apply a restored draft again after the composer remounts", async () => {
    function RemountHarness() {
      const [restore, setRestore] = useState<InboxRestore | null>({
        id: 1,
        text: "Returned draft",
        files: [reportPdf],
        sandboxUploads: [{ path: "data.csv", size: 12 }],
      });
      const [shown, setShown] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setShown((value) => !value)}>
            Toggle composer
          </button>
          {shown && (
            <AgentSessionComposer
              onSubmit={vi.fn()}
              replyInFlight={false}
              restore={restore}
              onRestoreApplied={(id) =>
                setRestore((current) => (current?.id === id ? null : current))
              }
              canUploadToSandbox={false}
              commands={[]}
              slashEnabled={false}
              placeholder="Ask anything"
              status="ready"
              disabled={false}
              passthroughFileTypes={[]}
              submit={<button type="submit">Send</button>}
            />
          )}
        </>
      );
    }

    render(<RemountHarness />);

    expect(screen.getByLabelText("Message")).toHaveValue("Returned draft");
    expect(screen.getAllByText("report.pdf").length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.getAllByText("report.pdf").length).toBeGreaterThan(0),
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle composer" }));
    expect(
      screen.queryByRole("combobox", { name: "Message" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Toggle composer" }));

    expect(screen.getByLabelText("Message")).toHaveValue("");
    expect(screen.queryByText("report.pdf")).not.toBeInTheDocument();
    expect(screen.queryByText("data.csv")).not.toBeInTheDocument();
  });
});

describe("sending a message", () => {
  it("keeps the text and attachments when sending fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        blob: async () => new Blob(["hi"], { type: "text/plain" }),
      }),
    );
    const onSubmit = vi.fn().mockRejectedValue(new Error("send failed"));
    setup({ onSubmit });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "keep me" },
    });
    const input = screen.getByLabelText<HTMLInputElement>("Upload files");
    fireEvent.change(input, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("send failed"));
    expect(screen.getByLabelText("Message")).toHaveValue("keep me");
    expect(screen.getByText("note.txt")).toBeInTheDocument();
  });

  it("keeps the text and attachments without an error when a submit is cancelled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        blob: async () => new Blob(["hi"], { type: "text/plain" }),
      }),
    );
    const onSubmit = vi.fn().mockRejectedValue(silentSubmitError());
    setup({ onSubmit });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "keep me" },
    });
    const input = screen.getByLabelText<HTMLInputElement>("Upload files");
    fireEvent.change(input, {
      target: { files: [new File(["hi"], "note.txt", { type: "text/plain" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("keep me");
    expect(screen.getByText("note.txt")).toBeInTheDocument();
  });
});
