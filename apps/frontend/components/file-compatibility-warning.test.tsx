import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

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
