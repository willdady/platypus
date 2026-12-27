import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useRef, useState } from "react";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { Composer } from "./composer";
import {
  PromptInputSpeechButton,
  type PromptInputMessage,
} from "./ai-elements/prompt-input";
import { toast } from "sonner";
import {
  installSpeechRecognition,
  uninstallSpeechRecognition,
  setSecureContext,
} from "@/test/agent-session-test-fixtures";

vi.mock("sonner", () => ({
  toast: { error: vi.fn() },
}));

let recognition: ReturnType<typeof installSpeechRecognition>;

function renderComposer({
  canUploadToSandbox = false,
  onSubmit = vi.fn<(message: PromptInputMessage) => void>(),
  placeholder = "Ask anything",
}: {
  canUploadToSandbox?: boolean;
  onSubmit?: (message: PromptInputMessage) => void;
  placeholder?: string;
} = {}) {
  const Harness = () => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [value, setValue] = useState("");

    return (
      <Composer
        onSubmit={onSubmit}
        canUploadToSandbox={canUploadToSandbox}
        passthroughFileTypes={[]}
        textarea={{
          ref: textareaRef,
          value,
          onChange: (e) => setValue(e.target.value),
          placeholder,
        }}
        onTranscriptionChange={vi.fn()}
        submit={<button type="submit">Send</button>}
      />
    );
  };

  render(<Harness />);

  return {
    textarea: screen.getByRole("textbox", { name: "Message" }),
    mic: screen.getByRole("button", { name: "Microphone" }),
  };
}

beforeEach(() => {
  setSecureContext(true);
  recognition = installSpeechRecognition();
});

afterEach(uninstallSpeechRecognition);

describe("Composer textarea name", () => {
  it("is named Message whatever the placeholder says", () => {
    renderComposer({ placeholder: "Run in progress..." });

    expect(
      screen.getByRole("textbox", { name: "Message" }),
    ).toBeInTheDocument();
  });
});

describe("Composer Agent picker", () => {
  it("offers no Agent picker", () => {
    renderComposer();

    expect(
      screen.queryByRole("button", { name: "Select Agent" }),
    ).not.toBeInTheDocument();
  });
});

describe("Composer dictation", () => {
  it("starts recognition when the mic is clicked", () => {
    const { mic } = renderComposer();

    fireEvent.click(mic);

    expect(recognition()?.start).toHaveBeenCalled();
  });

  it("stops recognition when the mic is clicked again", () => {
    const { mic } = renderComposer();

    fireEvent.click(mic);
    fireEvent.click(mic);

    expect(recognition()?.stop).toHaveBeenCalled();
  });

  it("exposes its listening state with aria-pressed", () => {
    const { mic } = renderComposer();
    expect(mic).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(mic);
    expect(mic).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(mic);
    expect(mic).toHaveAttribute("aria-pressed", "false");
  });

  it("still runs an onClick supplied by a wrapping trigger", () => {
    const onClick = vi.fn();
    render(
      <PromptInputSpeechButton aria-label="Microphone" onClick={onClick} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Microphone" }));

    expect(onClick).toHaveBeenCalled();
    expect(recognition()?.start).toHaveBeenCalled();
  });
});

describe("Composer dictation failures", () => {
  it("says why voice input cannot run outside a secure context", () => {
    // why: a LAN http origin has the API on window, but no browser grants a mic
    setSecureContext(false);

    const { mic } = renderComposer();
    fireEvent.click(mic);

    expect(recognition()).toBeNull();
    expect(toast.error).toHaveBeenCalledWith(
      "Voice input needs a secure connection. Open this page over HTTPS or on localhost.",
    );
  });

  it("tells the user when the microphone is blocked", () => {
    const { mic } = renderComposer();
    fireEvent.click(mic);

    act(() => recognition()?.onerror?.({ error: "not-allowed" }));

    expect(toast.error).toHaveBeenCalledWith(
      "Microphone access is blocked. Allow the microphone for this site in your browser settings.",
    );
  });

  it("says nothing when the microphone simply heard nothing", () => {
    const { mic } = renderComposer();
    fireEvent.click(mic);

    act(() => recognition()?.onerror?.({ error: "no-speech" }));

    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the mic pressable where dictation is unavailable, so it can explain", () => {
    Reflect.deleteProperty(window, "SpeechRecognition");

    const { mic } = renderComposer();

    // why: a disabled button takes no pointer events, so its tooltip can't explain
    expect(mic).toBeEnabled();

    fireEvent.click(mic);

    expect(toast.error).toHaveBeenCalledWith(
      "Voice input isn't supported in this browser.",
    );
  });
});

describe("Composer Sandbox uploads", () => {
  const openMenu = () => {
    const plus = screen.getByRole("button", { name: "Add attachments" });
    fireEvent.keyDown(plus, { key: "Enter" });
  };

  const pickForSandbox = (file: File) =>
    fireEvent.change(screen.getByLabelText("Upload files to Sandbox"), {
      target: { files: [file] },
    });

  const csv = () => new File(["a,b"], "data.csv", { type: "text/csv" });

  it("offers Upload to Sandbox when the Session can upload", () => {
    renderComposer({ canUploadToSandbox: true });
    openMenu();

    expect(
      screen.getByRole("menuitem", { name: /Upload to Sandbox/ }),
    ).toBeInTheDocument();
  });

  it("hides Upload to Sandbox when it cannot", () => {
    renderComposer();
    openMenu();

    expect(
      screen.getByRole("menuitem", { name: /Add photos or files/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /Upload to Sandbox/ }),
    ).not.toBeInTheDocument();
  });

  it("shows a picked file as a Sandbox chip with no preview", () => {
    renderComposer({ canUploadToSandbox: true });

    pickForSandbox(new File(["x"], "photo.png", { type: "image/png" }));

    expect(screen.getByText("photo.png")).toBeInTheDocument();
    expect(screen.getByText("Sandbox")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("refuses a file over the transfer bound when it is picked", () => {
    renderComposer({ canUploadToSandbox: true });
    const big = csv();
    Object.defineProperty(big, "size", { value: 25 * 1024 * 1024 + 1 });

    pickForSandbox(big);

    expect(toast.error).toHaveBeenCalled();
    expect(screen.queryByText("data.csv")).not.toBeInTheDocument();
  });

  it("keeps the typed text when the Send fails", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("upload failed"));
    const { textarea } = renderComposer({ canUploadToSandbox: true, onSubmit });

    fireEvent.change(textarea, { target: { value: "Summarise it" } });
    pickForSandbox(csv());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("upload failed"),
    );
    expect(textarea).toHaveValue("Summarise it");
    expect(screen.getByText("data.csv")).toBeInTheDocument();
  });

  it("submits the Sandbox files beside the File parts", async () => {
    const onSubmit = vi.fn();
    renderComposer({ canUploadToSandbox: true, onSubmit });
    const file = csv();

    pickForSandbox(file);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      files: [],
      sandboxFiles: [file],
    });
  });
});
