import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

const attachments = vi.hoisted(() => ({
  files: [] as {
    id: string;
    type: "file";
    filename?: string;
    mediaType?: string;
    url: string;
  }[],
}));

vi.mock("./ai-elements/prompt-input", () => ({
  usePromptInputAttachments: () => attachments,
}));

import { FileCompatibilityWarning } from "./file-compatibility-warning";

const passthroughFileTypes = ["image/*"];

function attachment(filename: string, mediaType: string) {
  return {
    id: filename,
    type: "file" as const,
    filename,
    mediaType,
    url: `blob:${filename}`,
  };
}

function stubFileText(content: string) {
  const bytes = new TextEncoder().encode(content);
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const fetch = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => {
      settle();
      return bytes.buffer;
    },
  }));
  vi.stubGlobal("fetch", fetch);
  return { fetch, settled };
}

afterEach(() => {
  attachments.files = [];
});

describe("FileCompatibilityWarning", () => {
  it("insets the extract card and renders each filename separately", () => {
    attachments.files = [
      attachment("report.pdf", "application/pdf"),
      attachment(
        "spec.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ];

    const { container } = render(
      <FileCompatibilityWarning passthroughFileTypes={passthroughFileTypes} />,
    );

    expect(container.firstElementChild?.className).toMatch(/\bpx-3\b/);

    for (const name of ["report.pdf", "spec.docx"]) {
      const filename = screen.getByText(name);
      expect(filename.tagName).toBe("SPAN");
      expect(filename).toHaveClass("font-medium", "text-foreground");
    }

    expect(screen.queryByText("report.pdf, spec.docx")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "they will be sent as extracted text",
    );
  });

  it("renders each filename separately in the reject card too", () => {
    attachments.files = [
      attachment("bundle.zip", "application/zip"),
      attachment("installer.exe", "application/x-msdownload"),
    ];

    render(
      <FileCompatibilityWarning passthroughFileTypes={passthroughFileTypes} />,
    );

    for (const name of ["bundle.zip", "installer.exe"]) {
      expect(screen.getByText(name)).toHaveClass(
        "font-medium",
        "text-foreground",
      );
    }

    expect(
      screen.queryByText("bundle.zip, installer.exe"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "can't read bundle.zip, installer.exe",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Remove them");
  });

  it("keeps the sentence singular for one extracted file", () => {
    attachments.files = [attachment("report.pdf", "application/pdf")];

    render(
      <FileCompatibilityWarning passthroughFileTypes={passthroughFileTypes} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "it will be sent as extracted text",
    );
  });
});

describe("FileCompatibilityWarning Sandbox hints", () => {
  it("points a can't-read file at Upload to Sandbox when it is offered", () => {
    attachments.files = [attachment("bundle.zip", "application/zip")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        canUploadToSandbox
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Upload to Sandbox");
  });

  it("leaves a can't-read file's card unchanged when Upload to Sandbox is not offered", () => {
    attachments.files = [attachment("bundle.zip", "application/zip")];

    render(
      <FileCompatibilityWarning passthroughFileTypes={passthroughFileTypes} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "The selected model can't read bundle.zip. Remove it or use an Agent whose model accepts it. This is a capability limit, not a security filter.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "Upload to Sandbox",
    );
  });

  it("points an extracted file at Upload to Sandbox when it is offered", () => {
    attachments.files = [attachment("report.pdf", "application/pdf")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        canUploadToSandbox
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Upload to Sandbox");
  });

  it("leaves an extracted file's card unchanged when Upload to Sandbox is not offered", () => {
    attachments.files = [attachment("report.pdf", "application/pdf")];

    render(
      <FileCompatibilityWarning passthroughFileTypes={passthroughFileTypes} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "The selected model can't read report.pdf natively, so it will be sent as extracted text — tables, layout and images are lost.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "Upload to Sandbox",
    );
  });
});

describe("FileCompatibilityWarning over the File-text cap", () => {
  it("names the file and both counts when an inlined text file is over the cap", async () => {
    stubFileText("a".repeat(120_000));
    attachments.files = [attachment("data.csv", "text/csv")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
      />,
    );

    const card = await screen.findByRole("status");
    expect(card).toHaveTextContent("data.csv");
    expect(card).toHaveTextContent("120,000");
    expect(card).toHaveTextContent("50,000");
  });

  it("says nothing for a text file at or under the cap", async () => {
    const { fetch, settled } = stubFileText("a".repeat(50_000));
    attachments.files = [attachment("data.csv", "text/csv")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
      />,
    );

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {
      await settled;
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("re-evaluates the file against a newly selected model's cap", async () => {
    const { settled } = stubFileText("a".repeat(60_000));
    attachments.files = [attachment("data.csv", "text/csv")];

    const { rerender } = render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={80_000}
      />,
    );

    await act(async () => {
      await settled;
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent("60,000");
  });

  it("never counts a PDF or DOCX", async () => {
    const { fetch } = stubFileText("a".repeat(120_000));
    attachments.files = [
      attachment("report.pdf", "application/pdf"),
      attachment(
        "spec.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "extracted text",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("characters");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("points the over-cap card at Upload to Sandbox when it is offered", async () => {
    stubFileText("a".repeat(120_000));
    attachments.files = [attachment("data.csv", "text/csv")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
        canUploadToSandbox
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Upload to Sandbox",
    );
  });

  it("shows the over-cap card without the hint when Upload to Sandbox is not offered", async () => {
    stubFileText("a".repeat(120_000));
    attachments.files = [attachment("data.csv", "text/csv")];

    render(
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={50_000}
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "data.csv is 120,000 characters; the first 50,000 will be sent.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "Upload to Sandbox",
    );
  });
});
