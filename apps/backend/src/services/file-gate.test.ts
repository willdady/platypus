import { describe, it, expect } from "vitest";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";
import {
  FileValidationError,
  messagesHaveFileParts,
  assertFilePartsSupported,
  normalizeFileParts,
} from "./file-gate.ts";
import { MAX_EXTRACTION_INPUT_BYTES } from "./file-extraction.ts";
import {
  buildTestDocx,
  buildTestPdf,
} from "./file-extraction.test-fixtures.ts";
import { oversizedAnimatedGif } from "./image.test-fixtures.ts";

const textDataUrl = (text: string, mediaType = "application/octet-stream") =>
  `data:${mediaType};base64,${Buffer.from(text, "utf8").toString("base64")}`;

const bytesDataUrl = (buffer: Buffer, mediaType: string) =>
  `data:${mediaType};base64,${buffer.toString("base64")}`;

const binaryDataUrl = (bytes: number[], mediaType = "application/zip") =>
  `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;

const PDF_TYPE = "application/pdf";
const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const msg = (parts: unknown[]): PlatypusUIMessage =>
  ({ id: "m1", role: "user", parts }) as unknown as PlatypusUIMessage;

const cap = { maxExtractedTextChars: DEFAULT_MAX_EXTRACTED_TEXT_CHARS };

describe("messagesHaveFileParts", () => {
  it("detects a file part anywhere in the list", () => {
    expect(
      messagesHaveFileParts([
        msg([{ type: "text", text: "hi" }]),
        msg([{ type: "file", mediaType: "image/png", url: "data:..." }]),
      ]),
    ).toBe(true);
  });

  it("is false when there are no file parts", () => {
    expect(messagesHaveFileParts([msg([{ type: "text", text: "hi" }])])).toBe(
      false,
    );
  });
});

describe("assertFilePartsSupported", () => {
  const passthroughTypes = ["image/*"];

  const gateError = async (
    messages: PlatypusUIMessage[],
  ): Promise<FileValidationError | null> => {
    try {
      await assertFilePartsSupported(messages, passthroughTypes);
      return null;
    } catch (e) {
      return e as FileValidationError;
    }
  };

  it("passes when every file is native or text-like", async () => {
    expect(
      await gateError([
        msg([{ type: "file", mediaType: "image/png", filename: "a.png" }]),
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.md",
          },
        ]),
      ]),
    ).toBeNull();
  });

  it("lets a document in history through without re-fetching its bytes", async () => {
    expect(
      await gateError([
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "report.pdf",
            url: "storage://abc",
          },
          { type: "file", mediaType: DOCX_TYPE, filename: "spec.docx" },
        ]),
      ]),
    ).toBeNull();
  });

  it("lets a freshly uploaded, text-based document through", async () => {
    expect(
      await gateError([
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "report.pdf",
            url: bytesDataUrl(buildTestPdf(["Readable"]), PDF_TYPE),
          },
          {
            type: "file",
            mediaType: DOCX_TYPE,
            filename: "spec.docx",
            url: bytesDataUrl(buildTestDocx(["Readable"]), DOCX_TYPE),
          },
        ]),
      ]),
    ).toBeNull();
  });

  it("does not reject an over-cap text file — the cap cuts it later", async () => {
    expect(
      await gateError([
        msg([
          {
            type: "file",
            mediaType: "text/plain",
            filename: "big.txt",
            url: textDataUrl("x".repeat(DEFAULT_MAX_EXTRACTED_TEXT_CHARS + 1)),
          },
        ]),
      ]),
    ).toBeNull();
  });

  it("rejects a freshly uploaded scanned PDF before it can be persisted", async () => {
    const error = await gateError([
      msg([
        {
          type: "file",
          mediaType: PDF_TYPE,
          filename: "scan.pdf",
          url: bytesDataUrl(buildTestPdf([]), PDF_TYPE),
        },
      ]),
    ]);
    expect(error).toBeInstanceOf(FileValidationError);
    expect(error!.files).toEqual(["scan.pdf"]);
    expect(error!.rejections[0].reason).toBe("unextractable");
    expect(error!.message).toContain("scan.pdf");
    expect(error!.message).toContain("scanned or image-only");
  });

  it("rejects a freshly uploaded document that is too large to extract", async () => {
    const error = await gateError([
      msg([
        {
          type: "file",
          mediaType: PDF_TYPE,
          filename: "huge.pdf",
          url: bytesDataUrl(
            Buffer.alloc(MAX_EXTRACTION_INPUT_BYTES + 1),
            PDF_TYPE,
          ),
        },
      ]),
    ]);
    expect(error!.rejections[0].reason).toBe("too-large");
    expect(error!.message).toContain("too large");
  });

  it("throws FileValidationError naming an unsupported binary file", async () => {
    const error = await gateError([
      msg([
        {
          type: "file",
          mediaType: "application/zip",
          filename: "bundle.zip",
        },
      ]),
    ]);
    expect(error).toBeInstanceOf(FileValidationError);
    expect(error!.files).toEqual(["bundle.zip"]);
    expect(error!.message).toContain("bundle.zip");
  });

  it("collects every offending file across the history", async () => {
    const error = await gateError([
      msg([{ type: "file", mediaType: "application/zip", filename: "a.zip" }]),
      msg([{ type: "text", text: "hello" }]),
      msg([
        {
          type: "file",
          mediaType: "application/vnd.ms-powerpoint",
          filename: "b.pptx",
        },
      ]),
    ]);
    expect(error!.files).toEqual(["a.zip", "b.pptx"]);
  });

  it("groups mixed rejection reasons into one message", async () => {
    const error = await gateError([
      msg([
        { type: "file", mediaType: "application/zip", filename: "a.zip" },
        {
          type: "file",
          mediaType: PDF_TYPE,
          filename: "scan.pdf",
          url: bytesDataUrl(buildTestPdf([]), PDF_TYPE),
        },
      ]),
    ]);
    expect(error!.files).toEqual(["a.zip", "scan.pdf"]);
    expect(error!.message).toContain("a.zip");
    expect(error!.message).toContain("scan.pdf");
  });

  it("rejects an oversized animated image before the turn persists", async () => {
    const error = await gateError([
      msg([
        {
          type: "file",
          mediaType: "image/gif",
          filename: "loop.gif",
          url: bytesDataUrl(await oversizedAnimatedGif(), "image/gif"),
        },
      ]),
    ]);
    expect(error).toBeInstanceOf(FileValidationError);
    expect(error!.files).toEqual(["loop.gif"]);
    expect(error!.message).toMatch(/animated/i);
  });
});

describe("normalizeFileParts", () => {
  const passthroughTypes = ["image/*"];
  const nativePdfPassthrough = ["image/*", PDF_TYPE];

  it("leaves natively-supported files untouched", async () => {
    const input = [
      msg([
        { type: "file", mediaType: "image/png", filename: "a.png", url: "u" },
      ]),
    ];
    const { messages: out } = await normalizeFileParts(
      input,
      passthroughTypes,
      cap,
    );
    expect(out[0].parts[0]).toEqual(input[0].parts[0]);
  });

  it("inlines a text-like file as an annotated text part", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.md",
            url: textDataUrl("# Hello\nbody"),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("notes.md");
    expect(part.text).toContain("# Hello");
  });

  it("fences an inlined file so its own backticks can't break out", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "readme.md",
            url: textDataUrl("intro\n```js\ncode()\n```\nend"),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text).toContain("````\nintro");
    expect(part.text.trimEnd().endsWith("````")).toBe(true);
  });

  it("inlines a text file at the cap unchanged, with no notice", async () => {
    const content = "abcde";
    const expected = `[file: notes.txt]\n\n\`\`\`\n${content}\n\`\`\``;
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl(content),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: expected.length },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text).toBe(expected);
  });

  it("never exceeds a tiny maxExtractedTextChars budget", async () => {
    const { messages: out, cappedFileParts } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl("abcdefghij"),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: 5 },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(5);
    expect(cappedFileParts).toEqual([
      { label: "notes.txt", includedChars: 0, totalChars: 10 },
    ]);
  });

  it("truncates an over-cap inlined text file and says so", async () => {
    const budget = 100;
    const content = "abcdefghij".repeat(20);
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl(content),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(budget);
    expect(part.text).toMatch(
      /\[file: notes\.txt\]\n\n```\n[a-j]+\n```\n\n\[file truncated: first \d+ of 200 characters\]/,
    );
  });

  it("never splits a surrogate pair when cutting inlined text", async () => {
    const budget = 100;
    const { messages: probe } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl("a".repeat(200)),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const kept = Number(
      /first (\d+) of/.exec((probe[0].parts[0] as { text: string }).text)?.[1],
    );
    expect(kept).toBeGreaterThan(2);

    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl(
              `${"a".repeat(kept - 1)}😀${"c".repeat(200 - kept - 1)}`,
            ),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(budget);
    expect(part.text).not.toContain("\uD83D");
    expect(part.text).toContain(
      `[file truncated: first ${kept - 1} of 200 characters]`,
    );
  });

  it("fences based on the text actually included after the cut", async () => {
    const budget = 100;
    const { messages: probe } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl("a".repeat(200)),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const kept = Number(
      /first (\d+) of/.exec((probe[0].parts[0] as { text: string }).text)?.[1],
    );

    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl(
              `${"a".repeat(kept)}\`\`\`${"b".repeat(200 - kept - 3)}`,
            ),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(budget);
    expect(part.text).toBe(
      `[file: notes.txt]\n\n\`\`\`\n${"a".repeat(kept)}\n\`\`\`\n\n[file truncated: first ${kept} of 200 characters]`,
    );
  });

  it("lengthens the fence for a backtick run inside the included text", async () => {
    const budget = 100;
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.txt",
            url: textDataUrl(`a\`\`\`${"b".repeat(196)}`),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(budget);
    expect(part.text).toContain("````\na```b");
    expect(part.text).toMatch(
      /\n````\n\n\[file truncated: first \d+ of 200 characters\]$/,
    );
  });

  it("extracts a non-native PDF into an annotated text part", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "report.pdf",
            url: bytesDataUrl(buildTestPdf(["Revenue is up"]), PDF_TYPE),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("[extracted text from report.pdf]");
    expect(part.text).toContain("Revenue is up");
  });

  it("extracts a non-native DOCX into an annotated text part", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: DOCX_TYPE,
            filename: "spec.docx",
            url: bytesDataUrl(buildTestDocx(["Design goals"]), DOCX_TYPE),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text).toContain("[extracted text from spec.docx]");
    expect(part.text).toContain("Design goals");
  });

  it("keeps the native path intact: a PDF the model accepts is not extracted", async () => {
    const input = [
      msg([
        {
          type: "file",
          mediaType: PDF_TYPE,
          filename: "report.pdf",
          url: bytesDataUrl(buildTestPdf(["Revenue is up"]), PDF_TYPE),
        },
      ]),
    ];
    const { messages: out } = await normalizeFileParts(
      input,
      nativePdfPassthrough,
      cap,
    );
    expect(out[0].parts[0]).toEqual(input[0].parts[0]);
  });

  it("truncates an over-cap extraction and says so", async () => {
    const line = "lorem ipsum dolor sit amet";
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "long.pdf",
            url: bytesDataUrl(
              buildTestPdf(Array.from({ length: 30 }, () => line)),
              PDF_TYPE,
            ),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: 120 },
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text.length).toBeLessThanOrEqual(120);
    expect(part.text).toContain("[extracted text from long.pdf]");
    expect(part.text).toMatch(
      /\[extracted text truncated: first \d+ of \d+ characters\]/,
    );
  });

  it("keeps a 50,000-backtick file and a mixed backtick/tilde file within maxExtractedTextChars", async () => {
    const budget = 50_000;
    const { messages: ticksOut } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "text/plain",
            filename: "ticks.txt",
            url: textDataUrl("`".repeat(budget)),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const ticksPart = ticksOut[0].parts[0] as { text: string };
    expect(ticksPart.text.length).toBeLessThanOrEqual(budget);
    expect(ticksPart.text).toContain("~~~");

    const { messages: mixedOut } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "text/plain",
            filename: "mixed.txt",
            url: textDataUrl(`${"`".repeat(25_000)}${"~".repeat(25_000)}`),
          },
        ]),
      ],
      passthroughTypes,
      { maxExtractedTextChars: budget },
    );
    const mixedPart = mixedOut[0].parts[0] as { text: string };
    expect(mixedPart.text.length).toBeLessThanOrEqual(budget);
    expect(mixedPart.text).toContain("[file truncated: first ");
  });

  it("announces a document with no extractable text rather than failing the turn", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "scan.pdf",
            url: bytesDataUrl(buildTestPdf([]), PDF_TYPE),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("scan.pdf");
    expect(part.text).toContain("no readable text");
  });

  it("announces an over-sized document instead of parsing it", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "huge.pdf",
            url: bytesDataUrl(
              Buffer.alloc(MAX_EXTRACTION_INPUT_BYTES + 1),
              PDF_TYPE,
            ),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text).toContain("too large");
    expect(part.text).toContain("huge.pdf");
  });

  it("replaces a slipped-through binary with a placeholder rather than throwing", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/zip",
            filename: "bundle.zip",
            url: binaryDataUrl([0, 1, 2, 3]),
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("bundle.zip");
    expect(part.text).toContain("unsupported");
  });

  it("announces a text-like file that never got inlined (storage:// survivor) as unavailable", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "application/octet-stream",
            filename: "notes.md",
            url: "storage://abc123",
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("notes.md");
    expect(part.text).toContain("unavailable");
  });

  it("announces a document that never got inlined as unavailable", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "report.pdf",
            url: "storage://abc123",
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.text).toContain("report.pdf");
    expect(part.text).toContain("unavailable");
  });

  it("announces a native file with an un-inlined storage:// URL as unavailable instead of forwarding it raw", async () => {
    const { messages: out } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "image/png",
            filename: "a.png",
            url: "storage://abc123",
          },
        ]),
      ],
      passthroughTypes,
      cap,
    );
    const part = out[0].parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("a.png");
    expect(part.text).toContain("unavailable");
  });

  it("leaves a native file with an external http(s) URL untouched (the model may fetch it)", async () => {
    const input = [
      msg([
        {
          type: "file",
          mediaType: "image/png",
          filename: "a.png",
          url: "https://example.com/a.png",
        },
      ]),
    ];
    const { messages: out } = await normalizeFileParts(
      input,
      passthroughTypes,
      cap,
    );
    expect(out[0].parts[0]).toEqual(input[0].parts[0]);
  });
});

describe("capped-file reporting", () => {
  const textFile = (filename: string, content: string) =>
    msg([
      {
        type: "file",
        mediaType: "text/plain",
        filename,
        url: textDataUrl(content),
      },
    ]);

  it("reports an over-cap inlined text file with the counts the model was given", async () => {
    const { messages, cappedFileParts } = await normalizeFileParts(
      [textFile("notes.txt", "abcdefghij".repeat(20))],
      ["image/*"],
      { maxExtractedTextChars: 100 },
    );
    const part = messages[0].parts[0] as { text: string };
    const notice = /first (\d+) of (\d+) characters/.exec(part.text);
    expect(notice).not.toBeNull();
    expect(part.text.length).toBeLessThanOrEqual(100);
    expect(cappedFileParts).toEqual([
      {
        label: "notes.txt",
        includedChars: Number(notice![1]),
        totalChars: 200,
      },
    ]);
    expect(cappedFileParts[0].includedChars).toBeGreaterThan(0);
    expect(cappedFileParts[0].includedChars).toBeLessThanOrEqual(100);
  });

  it("reports an over-cap extraction with the counts its notice carries", async () => {
    const line = "lorem ipsum dolor sit amet";
    const { messages, cappedFileParts } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "long.pdf",
            url: bytesDataUrl(
              buildTestPdf(Array.from({ length: 30 }, () => line)),
              PDF_TYPE,
            ),
          },
        ]),
      ],
      ["image/*"],
      { maxExtractedTextChars: 120 },
    );

    const part = messages[0].parts[0] as { text: string };
    const notice = /first (\d+) of (\d+) characters/.exec(part.text);
    expect(notice).not.toBeNull();
    expect(cappedFileParts).toEqual([
      {
        label: "long.pdf",
        includedChars: Number(notice![1]),
        totalChars: Number(notice![2]),
      },
    ]);
    expect(cappedFileParts[0].includedChars).toBeGreaterThan(0);
    expect(cappedFileParts[0].includedChars).toBeLessThanOrEqual(120);
    expect(part.text.length).toBeLessThanOrEqual(120);
  });

  it("lists every cut file on the turn, in the order they were sent", async () => {
    const { cappedFileParts } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "image/png",
            filename: "diagram.png",
            url: "https://example.com/diagram.png",
          },
          {
            type: "file",
            mediaType: "text/plain",
            filename: "a.txt",
            url: textDataUrl("abcdef".repeat(30)),
          },
        ]),
        msg([
          {
            type: "file",
            mediaType: "text/plain",
            filename: "b.txt",
            url: textDataUrl("ghijkl".repeat(30)),
          },
        ]),
      ],
      ["image/*"],
      { maxExtractedTextChars: 100 },
    );

    expect(cappedFileParts.map((c) => c.label)).toEqual(["a.txt", "b.txt"]);
    expect(cappedFileParts[0].totalChars).toBe(180);
    expect(cappedFileParts[0].includedChars).toBeGreaterThan(0);
    expect(cappedFileParts[1].totalChars).toBe(180);
    expect(cappedFileParts[1].includedChars).toBeGreaterThan(0);
  });

  it("reports nothing for a file at the cap, a natively ingested file or an image", async () => {
    const exact = "[file: exact.txt]\n\n```\nabcd\n```";
    const { cappedFileParts } = await normalizeFileParts(
      [
        msg([
          {
            type: "file",
            mediaType: "text/plain",
            filename: "exact.txt",
            url: textDataUrl("abcd"),
          },
          {
            type: "file",
            mediaType: "image/png",
            filename: "a.png",
            url: "data:image/png;base64,AAAA",
          },
          {
            type: "file",
            mediaType: PDF_TYPE,
            filename: "report.pdf",
            url: bytesDataUrl(buildTestPdf(["Revenue is up"]), PDF_TYPE),
          },
        ]),
      ],
      ["image/*", PDF_TYPE],
      { maxExtractedTextChars: exact.length },
    );

    expect(cappedFileParts).toEqual([]);
  });
});

describe("FileValidationError", () => {
  it("names an animated image it will not flatten", () => {
    const error = new FileValidationError([
      { file: "loop.gif", reason: "animated" },
    ]);
    expect(error.message).toContain("loop.gif");
    expect(error.message).toMatch(/animated/i);
  });
});
