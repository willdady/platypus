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
      agent_session: [
        {
          id: "chat-1",
          activeLeafId: "reply-new",
          createdAt,
        },
      ],
      agent_session_message: [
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
    expect(labels.get("chat-1")).toEqual({
      labelText: "Edited first message",
      label: "2026-03-04 · Edited first message",
    });
  });

  it("follows the live Alternative of the first message on the Active path", async () => {
    resetMockDb();
    const labelRows = {
      agent_session_message: [
        {
          chatId: "chat-1",
          id: "old-first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Original first line" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "old-reply",
          parentId: "old-first",
          role: "assistant",
          parts: [{ type: "text", text: "Old reply" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "new-first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Edited first line" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "new-reply",
          parentId: "new-first",
          role: "assistant",
          parts: [{ type: "text", text: "New reply" }],
          deletedAt: null,
        },
      ],
    };

    seedDb({
      agent_session: [{ id: "chat-1", activeLeafId: "new-reply", createdAt }],
      ...labelRows,
    });
    const edited = await loadChatLabels([
      { id: "chat-1", activeLeafId: "new-reply", createdAt },
    ]);
    expect(edited.get("chat-1")).toEqual({
      labelText: "Edited first line",
      label: "2026-03-04 · Edited first line",
    });

    resetMockDb();
    seedDb({
      agent_session: [{ id: "chat-1", activeLeafId: "old-reply", createdAt }],
      ...labelRows,
    });
    const original = await loadChatLabels([
      { id: "chat-1", activeLeafId: "old-reply", createdAt },
    ]);
    expect(original.get("chat-1")).toEqual({
      labelText: "Original first line",
      label: "2026-03-04 · Original first line",
    });
  });

  it("uses the next User message when the first message on the Active path is deleted", async () => {
    resetMockDb();
    seedDb({
      agent_session: [{ id: "chat-1", activeLeafId: "reply-2", createdAt }],
      agent_session_message: [
        {
          chatId: "chat-1",
          id: "first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Deleted first line" }],
          deletedAt: new Date(),
        },
        {
          chatId: "chat-1",
          id: "reply-1",
          parentId: "first",
          role: "assistant",
          parts: [{ type: "text", text: "Reply one" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "second",
          parentId: "reply-1",
          role: "user",
          parts: [{ type: "text", text: "Second question" }],
          deletedAt: null,
        },
        {
          chatId: "chat-1",
          id: "reply-2",
          parentId: "second",
          role: "assistant",
          parts: [{ type: "text", text: "Reply two" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadChatLabels([
      { id: "chat-1", activeLeafId: "reply-2", createdAt },
    ]);
    expect(labels.get("chat-1")).toEqual({
      labelText: "Second question",
      label: "2026-03-04 · Second question",
    });
  });
});
