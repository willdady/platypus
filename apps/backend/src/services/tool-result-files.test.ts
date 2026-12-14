import { describe, it, expect } from "vitest";
import type {
  LanguageModelV4FilePart,
  LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { moveToolResultFiles } from "./tool-result-files.ts";
import { oversizedJpeg, tinyPng } from "./image.test-fixtures.ts";

const PNG = new Uint8Array([1, 2, 3]);

const call = (toolCallId: string, toolName = "fsView") => ({
  type: "tool-call" as const,
  toolCallId,
  toolName,
  input: {},
});

const fileResult = (toolCallId: string, filename: string) => ({
  type: "tool-result" as const,
  toolCallId,
  toolName: "fsView",
  output: {
    type: "content" as const,
    value: [
      { type: "text" as const, text: `\`${filename}\` attached below.` },
      {
        type: "file" as const,
        data: { type: "data" as const, data: PNG },
        mediaType: "image/png",
        filename,
      },
    ],
  },
});

const jsonResult = (toolCallId: string, toolName = "fsList") => ({
  type: "tool-result" as const,
  toolCallId,
  toolName,
  output: { type: "json" as const, value: { entries: [] } },
});

describe("moveToolResultFiles", () => {
  it("returns a prompt without tool-result files unchanged", async () => {
    const prompt: LanguageModelV4Prompt = [
      { role: "user", content: [{ type: "text", text: "hi" }] },
      { role: "assistant", content: [call("c1", "fsList")] },
      { role: "tool", content: [jsonResult("c1")] },
    ];
    expect(await moveToolResultFiles(prompt)).toBe(prompt);
  });

  it("puts a placeholder where the file was and keeps the text parts", async () => {
    const prompt: LanguageModelV4Prompt = [
      { role: "assistant", content: [call("c1")] },
      { role: "tool", content: [fileResult("c1", "chart.png")] },
    ];
    const [, tool] = await moveToolResultFiles(prompt);
    expect(tool).toEqual({
      role: "tool",
      content: [
        {
          ...fileResult("c1", "chart.png"),
          output: {
            type: "content",
            value: [
              { type: "text", text: "`chart.png` attached below." },
              {
                type: "text",
                text: "(file attached in the following user message)",
              },
            ],
          },
        },
      ],
    });
  });

  it("adds one labelled user message after the last tool message of the run", async () => {
    const prompt: LanguageModelV4Prompt = [
      { role: "user", content: [{ type: "text", text: "look" }] },
      {
        role: "assistant",
        content: [call("c1"), call("c2", "fsList"), call("c3")],
      },
      { role: "tool", content: [fileResult("c1", "a.png")] },
      { role: "tool", content: [jsonResult("c2")] },
      { role: "tool", content: [fileResult("c3", "b.png")] },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
    ];
    const moved = await moveToolResultFiles(prompt);
    expect(moved.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
      "tool",
      "user",
      "assistant",
    ]);
    expect(moved[5]).toEqual({
      role: "user",
      content: [
        {
          type: "text",
          text: "File from tool result `fsView` (call 1): `a.png`",
        },
        {
          type: "file",
          data: { type: "data", data: PNG },
          mediaType: "image/png",
          filename: "a.png",
        },
        {
          type: "text",
          text: "File from tool result `fsView` (call 3): `b.png`",
        },
        {
          type: "file",
          data: { type: "data", data: PNG },
          mediaType: "image/png",
          filename: "b.png",
        },
      ],
    });
  });

  it("closes each run of tool messages separately", async () => {
    const prompt: LanguageModelV4Prompt = [
      { role: "assistant", content: [call("c1")] },
      { role: "tool", content: [fileResult("c1", "a.png")] },
      { role: "assistant", content: [call("c2")] },
      { role: "tool", content: [fileResult("c2", "b.png")] },
    ];
    expect((await moveToolResultFiles(prompt)).map((m) => m.role)).toEqual([
      "assistant",
      "tool",
      "user",
      "assistant",
      "tool",
      "user",
    ]);
  });

  it("reduces an oversized image file before moving it into the user message", async () => {
    const large = await oversizedJpeg();
    const prompt: LanguageModelV4Prompt = [
      { role: "assistant", content: [call("c1")] },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "builtin",
            output: {
              type: "content",
              value: [
                {
                  type: "file",
                  data: { type: "data", data: large },
                  mediaType: "image/jpeg",
                  filename: "big.jpg",
                },
              ],
            },
          },
        ],
      },
    ];

    const moved = await moveToolResultFiles(prompt);
    const userMessage = moved.find((m) => m.role === "user");
    expect(userMessage).toBeDefined();
    const filePart = userMessage?.content.find(
      (p) => p.type === "file",
    ) as Extract<
      LanguageModelV4Prompt[number]["content"][number],
      { type: "file" }
    >;
    expect(filePart.mediaType).toMatch(/^image\//);
    expect(filePart.data.type).toBe("data");
    const bytes =
      filePart.data.type === "data"
        ? Buffer.from(filePart.data.data)
        : Buffer.alloc(0);
    expect(bytes.length).toBeLessThan(large.length);
    const sharp = (await import("sharp")).default;
    // why: metadata() resolves on a truncated image; a full decode proves the moved bytes are complete
    await expect(sharp(bytes).toBuffer()).resolves.toBeDefined();
  });

  it("leaves a small image and a non-image file byte-for-byte untouched", async () => {
    const small = await tinyPng();
    const prompt: LanguageModelV4Prompt = [
      { role: "assistant", content: [call("c1")] },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "builtin",
            output: {
              type: "content",
              value: [
                {
                  type: "file",
                  data: { type: "data", data: small },
                  mediaType: "image/png",
                  filename: "small.png",
                },
                {
                  type: "file",
                  data: { type: "data", data: new Uint8Array([9, 8, 7]) },
                  mediaType: "application/pdf",
                  filename: "doc.pdf",
                },
              ],
            },
          },
        ],
      },
    ];

    const moved = await moveToolResultFiles(prompt);
    const userMessage = moved.find((m) => m.role === "user");
    const files = userMessage?.content.filter((p) => p.type === "file");
    expect(files).toHaveLength(2);
    const [img, pdf] = files as Array<{
      data: { type: string; data: Uint8Array };
      mediaType: string;
    }>;
    expect(img.mediaType).toBe("image/png");
    expect(Buffer.from(img.data.data)).toEqual(Buffer.from(small));
    expect(pdf.mediaType).toBe("application/pdf");
    expect(pdf.data.data).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("does not throw when a moved file part lacks a mediaType", async () => {
    const prompt: LanguageModelV4Prompt = [
      { role: "assistant", content: [call("c1")] },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "builtin",
            output: {
              type: "content",
              value: [
                {
                  type: "file",
                  data: { type: "data", data: new Uint8Array([1, 2, 3]) },
                } as unknown as LanguageModelV4FilePart,
              ],
            },
          },
        ],
      },
    ];
    await expect(moveToolResultFiles(prompt)).resolves.toBeDefined();
  });
});
