import { describe, expect, it } from "vitest";
import { resetMockDb, seedDb } from "../test-utils.ts";
import {
  CHAT_LABEL_PREVIEW_MAX_LENGTH,
  chatLabelFromMessages,
  chatLabelFromParts,
  loadChatLabels,
  triggerChatLabel,
} from "./chat-label.ts";

const createdAt = new Date("2026-03-04T12:34:56.000Z");

describe("chat labels", () => {
  it("uses the date and the first line of the first user message", () => {
    const label = chatLabelFromMessages({
      createdAt,
      messages: [
        { role: "assistant", parts: [{ type: "text", text: "Welcome" }] },
        {
          role: "user",
          parts: [{ type: "text", text: "  First line\nSecond" }],
        },
        { role: "user", parts: [{ type: "text", text: "Later" }] },
      ],
    });
    expect(label).toBe("2026-03-04 · First line");
  });

  it("cuts a long first line to a sensible length", () => {
    const long = "word ".repeat(100);
    const label = chatLabelFromParts({
      createdAt,
      parts: [{ type: "text", text: long }],
    });
    expect(label).toBe(
      `2026-03-04 · ${long
        .trim()
        .slice(0, CHAT_LABEL_PREVIEW_MAX_LENGTH - 1)
        .trimEnd()}…`,
    );
  });

  it("uses the first file's name when the message has no text", () => {
    expect(
      chatLabelFromParts({
        createdAt,
        parts: [
          { type: "text", text: " \n " },
          { type: "file", filename: "report.pdf" },
          { type: "file", filename: "other.png" },
        ],
      }),
    ).toBe("2026-03-04 · report.pdf");
  });

  it("stays readable for a Chat with neither text nor files", () => {
    expect(chatLabelFromParts({ createdAt, parts: [] })).toBe(
      "2026-03-04 · New chat",
    );
    expect(chatLabelFromMessages({ createdAt, messages: [] })).toBe(
      "2026-03-04 · New chat",
    );
  });

  it("names a Trigger run's Chat after its Trigger and start time", () => {
    expect(
      triggerChatLabel({
        triggerName: "Nightly digest",
        startedAt: new Date("2026-08-30T12:30:00.000Z"),
      }),
    ).toBe("Nightly digest · 2026-08-30 12:30 UTC");
  });

  it("loads a page's labels from the Active path, skipping deleted messages", async () => {
    resetMockDb();
    seedDb({
      chat: [
        {
          id: "chat-1",
          activeLeafId: "reply-new",
          createdAt,
        },
      ],
      chat_message: [
        {
          chatId: "chat-1",
          id: "old-user",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Deleted first try" }],
          deletedAt: new Date(),
        },
        {
          chatId: "chat-1",
          id: "new-user",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Edited first message\nmore" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "reply-new",
          parentId: "new-user",
          role: "assistant",
          parts: [{ type: "text", text: "Reply" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadChatLabels([
      { id: "chat-1", activeLeafId: "reply-new", createdAt },
    ]);
    expect(labels.get("chat-1")).toBe("2026-03-04 · Edited first message");
  });
});
