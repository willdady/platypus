import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ThemeProvider, useTheme } from "next-themes";
import { installClipboardFallback } from "@/lib/clipboard";
import { MessageAction, MessageAttachment, MessageResponse } from "./message";

// why: jsdom has no SVG layout, so Mermaid itself cannot draw here
vi.mock("@streamdown/mermaid", () => ({
  mermaid: {
    getMermaid: (config: {
      theme: string;
      themeVariables?: { primaryBorderColor: string };
    }) => ({
      render: () =>
        Promise.resolve({
          svg: `<svg><text>${config.themeVariables?.primaryBorderColor ?? config.theme}</text></svg>`,
        }),
    }),
  },
}));

afterEach(() => {
  localStorage.clear();
  Reflect.deleteProperty(window, "isSecureContext");
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
});

describe("MessageAttachment", () => {
  it("shows the filename and a short type label without a tooltip", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "quarterly-report.pdf",
          mediaType: "application/pdf",
          url: "https://example.com/quarterly-report.pdf",
        }}
      />,
    );

    const filename = screen.getByText("quarterly-report.pdf");
    expect(filename).toBeVisible();
    expect(filename).not.toHaveAttribute("title");
    expect(screen.getByText("PDF")).toBeVisible();
    expect(screen.queryByText("application/pdf")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("labels a long media type by its family instead of its raw value", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "contract.docx",
          mediaType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          url: "https://example.com/contract.docx",
        }}
      />,
    );

    expect(screen.getByText("DOCX")).toBeVisible();
  });

  it("labels a PDF that arrived without an extension as PDF", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "scan",
          mediaType: "application/pdf",
          url: "https://example.com/scan",
        }}
      />,
    );

    expect(screen.getByText("PDF")).toBeVisible();
  });

  it("falls back to the family label when the extension is unknown", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "upload.bin",
          mediaType: "application/octet-stream",
          url: "https://example.com/upload.bin",
        }}
      />,
    );

    expect(screen.getByText("File")).toBeVisible();
  });

  it("omits secondary text when the media type is empty", () => {
    render(
      <MessageAttachment
        data-testid="attachment"
        data={{
          type: "file",
          filename: "notes.txt",
          mediaType: "",
          url: "",
        }}
      />,
    );

    expect(screen.getByTestId("attachment")).toHaveTextContent(/^notes.txt$/);
  });

  it("uses the generic fallback for an inherited extension key", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "upload.constructor",
          mediaType: "application/octet-stream",
          url: "https://example.com/upload.constructor",
        }}
      />,
    );

    expect(screen.getByText("upload.constructor")).toBeVisible();
    expect(screen.getByText("File")).toBeVisible();
  });

  it("keeps the label in step with the media type when the extension disagrees", () => {
    render(
      <MessageAttachment
        data={{
          type: "file",
          filename: "data.csv",
          mediaType: "application/pdf",
          url: "https://example.com/data.csv",
        }}
      />,
    );

    expect(screen.getByText("Document")).toBeVisible();
    expect(screen.queryByText("CSV")).not.toBeInTheDocument();
  });

  it.each(["__proto__", "toString"])(
    "keeps the label a string for the inherited key %s",
    (key) => {
      render(
        <MessageAttachment
          data={{
            type: "file",
            filename: `upload.${key}`,
            mediaType: "application/octet-stream",
            url: `https://example.com/upload.${key}`,
          }}
        />,
      );

      expect(screen.getByText("File")).toBeVisible();
    },
  );
});

describe("MessageAction", () => {
  it("shows its label as a tooltip by default", () => {
    render(
      <MessageAction label="Copy">
        <span aria-hidden="true" />
      </MessageAction>,
    );
    const button = screen.getByRole("button", { name: "Copy" });
    const matches = button.matches.bind(button);
    vi.spyOn(button, "matches").mockImplementation((selector) =>
      selector === ":focus-visible" ? true : matches(selector),
    );

    fireEvent.focus(button);

    expect(screen.getByRole("tooltip")).toHaveTextContent("Copy");
  });
});

describe("MessageResponse code-block copy over plain HTTP", () => {
  it("copies through the clipboard fallback", async () => {
    Object.defineProperty(window, "isSecureContext", {
      value: false,
      configurable: true,
    });
    let copied = "";
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => {
        copied = screen.getByRole<HTMLTextAreaElement>("textbox").value;
        return true;
      }),
      configurable: true,
    });
    installClipboardFallback();

    render(<MessageResponse>{"```js\nconst a = 1;\n```"}</MessageResponse>);
    fireEvent.click(await screen.findByRole("button", { name: "Copy Code" }));

    await waitFor(() => expect(copied.trim()).toBe("const a = 1;"));
  });
});

describe("MessageResponse diagrams", () => {
  function stubIntersectionObserver() {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          this.callback(
            [{ isIntersecting: true, target } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        takeRecords() {
          return [];
        }
        unobserve() {}
        disconnect() {}
      },
    );
  }

  function ThemeButtons() {
    const { setTheme } = useTheme();
    return (
      <>
        <button type="button" onClick={() => setTheme("dark")}>
          Dark
        </button>
        <button type="button" onClick={() => setTheme("light")}>
          Light
        </button>
      </>
    );
  }

  it("draws in the app's theme and redraws when it changes", async () => {
    stubIntersectionObserver();
    localStorage.setItem("theme", "dark");
    render(
      <ThemeProvider attribute="class">
        <ThemeButtons />
        <MessageResponse>{"```mermaid\ngraph TD; A-->B;\n```"}</MessageResponse>
      </ThemeProvider>,
    );
    expect(await screen.findByText("#00c7a9")).toBeInTheDocument();
    expect(screen.getByRole("img")).toContainHTML("background-color:#141617");

    fireEvent.click(screen.getByRole("button", { name: "Light" }));
    expect(await screen.findByText("#008465")).toBeInTheDocument();
    expect(screen.getByRole("img")).not.toContainHTML("background-color");

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(await screen.findByText("#00c7a9")).toBeInTheDocument();
  });

  it("leaves a diagram that names a stock theme in that theme's colours", async () => {
    stubIntersectionObserver();
    render(
      <MessageResponse>
        {"```mermaid\n%%{init: {'theme':'forest'}}%%\ngraph TD; A-->B;\n```"}
      </MessageResponse>,
    );
    expect(await screen.findByText("default")).toBeInTheDocument();
  });

  it("zooms a diagram by how far the wheel moves", async () => {
    stubIntersectionObserver();
    render(
      <MessageResponse>{"```mermaid\ngraph TD; A-->B;\n```"}</MessageResponse>,
    );
    const diagram = await screen.findByRole("img");
    const zoom = () =>
      Number(
        /scale\((.+)\)/.exec(
          screen.getByRole("application").style.transform,
        )?.[1],
      );
    expect(zoom()).toBe(1);

    for (let i = 0; i < 10; i++) fireEvent.wheel(diagram, { deltaY: -10 });
    expect(zoom()).toBeCloseTo(1.162, 2);

    fireEvent.wheel(diagram, { deltaY: 100 });
    expect(zoom()).toBeCloseTo(1, 2);

    fireEvent.wheel(diagram, { deltaY: -10, ctrlKey: true });
    expect(zoom()).toBeCloseTo(1.105, 2);
  });
});
