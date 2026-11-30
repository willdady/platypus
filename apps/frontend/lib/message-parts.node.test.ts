import { describe, it, expect } from "vitest";
import {
  attachmentKind,
  isImageAttachment,
  messageAttachments,
  messageText,
} from "./message-parts";

describe("isImageAttachment", () => {
  it("is true for an image media type with a URL", () => {
    expect(
      isImageAttachment({ mediaType: "image/png", url: "https://x/a.png" }),
    ).toBe(true);
  });

  it("is false for an image media type with no URL", () => {
    expect(isImageAttachment({ mediaType: "image/png", url: "" })).toBe(false);
  });

  it("is false for a non-image media type with a URL", () => {
    expect(
      isImageAttachment({
        mediaType: "application/pdf",
        url: "https://x/a.pdf",
      }),
    ).toBe(false);
  });
});

describe("attachmentKind", () => {
  const mediaTypeCases = [
    ["application/pdf", "document"],
    ["text/csv", "spreadsheet"],
    ["application/json", "code"],
    ["application/zip", "archive"],
    ["audio/mpeg", "audio"],
    ["video/mp4", "video"],
    ["image/png", "image"],
    ["application/octet-stream", "other"],
  ] as const;

  it.each(mediaTypeCases)("classifies %s as %s", (mediaType, expected) => {
    expect(attachmentKind({ mediaType, filename: "upload.bin" })).toBe(
      expected,
    );
  });

  const extensionCases = [
    ["pdf", "document"],
    ["txt", "document"],
    ["md", "document"],
    ["rtf", "document"],
    ["doc", "document"],
    ["docx", "document"],
    ["odt", "document"],
    ["csv", "spreadsheet"],
    ["tsv", "spreadsheet"],
    ["xls", "spreadsheet"],
    ["xlsx", "spreadsheet"],
    ["ods", "spreadsheet"],
    ["json", "code"],
    ["xml", "code"],
    ["yaml", "code"],
    ["yml", "code"],
    ["js", "code"],
    ["ts", "code"],
    ["py", "code"],
    ["sql", "code"],
    ["html", "code"],
    ["css", "code"],
    ["sh", "code"],
    ["zip", "archive"],
    ["tar", "archive"],
    ["gz", "archive"],
    ["7z", "archive"],
    ["rar", "archive"],
    ["mp3", "audio"],
    ["mp4", "video"],
    ["png", "image"],
  ] as const;

  it.each(extensionCases)(
    "classifies a .%s filename as %s without a media type",
    (extension, expected) => {
      expect(
        attachmentKind({ mediaType: "", filename: `upload.${extension}` }),
      ).toBe(expected);
    },
  );

  it("prefers a known media type over a conflicting extension", () => {
    expect(
      attachmentKind({ mediaType: "application/pdf", filename: "data.csv" }),
    ).toBe("document");
    expect(
      attachmentKind({ mediaType: "text/csv", filename: "report.pdf" }),
    ).toBe("spreadsheet");
  });

  it("uses an uppercase extension when the media type is unknown", () => {
    expect(
      attachmentKind({
        mediaType: "application/octet-stream",
        filename: "REPORT.PDF",
      }),
    ).toBe("document");
  });

  it("falls back to other for an unknown media type and extension", () => {
    expect(
      attachmentKind({
        mediaType: "application/octet-stream",
        filename: "upload.unknown",
      }),
    ).toBe("other");
  });

  it.each(["constructor", "__proto__", "toString"])(
    "treats inherited object key %s as unknown",
    (key) => {
      expect(
        attachmentKind({
          mediaType: "application/octet-stream",
          filename: `upload.${key}`,
        }),
      ).toBe("other");
      expect(attachmentKind({ mediaType: key, filename: "upload.bin" })).toBe(
        "other",
      );
    },
  );
});

const pdf = {
  type: "file" as const,
  url: "https://x/a.pdf",
  mediaType: "application/pdf",
  filename: "a.pdf",
};

const png = {
  type: "file" as const,
  url: "https://x/a.png",
  mediaType: "image/png",
  filename: "a.png",
};

describe("messageText", () => {
  it("joins every text part in order", () => {
    expect(
      messageText([
        { type: "text", text: "First. " },
        pdf,
        { type: "text", text: "Second." },
      ]),
    ).toBe("First. Second.");
  });

  it("is empty for a message with no text and for no parts at all", () => {
    expect(messageText([pdf])).toBe("");
    expect(messageText(undefined)).toBe("");
  });
});

describe("messageAttachments", () => {
  it("keeps every file part, images included, in order", () => {
    expect(
      messageAttachments([png, { type: "text", text: "Look" }, pdf]),
    ).toEqual([png, pdf]);
  });

  it("is empty for a message with no files and for no parts at all", () => {
    expect(messageAttachments([{ type: "text", text: "Look" }])).toEqual([]);
    expect(messageAttachments(undefined)).toEqual([]);
  });
});
