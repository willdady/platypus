import { describe, expect, it } from "vitest";
import { resetMockDb, seedDb } from "../test-utils.ts";
import {
  AGENT_SESSION_LABEL_PREVIEW_MAX_LENGTH,
  agentSessionLabelForLoaded,
  agentSessionLabelFromMessages,
  agentSessionLabelFromParts,
  loadAgentSessionLabels,
  triggerAgentSessionLabel,
} from "./agent-session-label.ts";

const createdAt = new Date("2026-03-04T12:34:56.000Z");

describe("session labels", () => {
  it("uses the date and the first line of the first user message", () => {
    const label = agentSessionLabelFromMessages({
      createdAt,
      lastTurnAt: null,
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
    const label = agentSessionLabelFromParts({
      createdAt,
      lastTurnAt: null,
      parts: [{ type: "text", text: long }],
    });
    expect(label).toBe(
      `2026-03-04 · ${long
        .trim()
        .slice(0, AGENT_SESSION_LABEL_PREVIEW_MAX_LENGTH - 1)
        .trimEnd()}…`,
    );
  });

  it("uses the first file's name when the message has no text", () => {
    expect(
      agentSessionLabelFromParts({
        createdAt,
        lastTurnAt: null,
        parts: [
          { type: "text", text: " \n " },
          { type: "file", filename: "report.pdf" },
          { type: "file", filename: "other.png" },
        ],
      }),
    ).toBe("2026-03-04 · report.pdf");
  });

  it("ignores the synthetic attachments-only text and labels by the file", () => {
    expect(
      agentSessionLabelFromParts({
        createdAt,
        lastTurnAt: null,
        parts: [
          { type: "text", text: "Sent with attachments" },
          { type: "file", filename: "report.pdf" },
        ],
      }),
    ).toBe("2026-03-04 · report.pdf");
  });

  it("labels a Sandbox-only message by its upload path, not New session", () => {
    expect(
      agentSessionLabelFromParts({
        createdAt,
        lastTurnAt: null,
        parts: [
          { type: "text", text: "Sent with attachments" },
          {
            type: "data-sandbox-upload",
            data: { path: "data.csv", size: 12 },
          },
        ],
      }),
    ).toBe("2026-03-04 · data.csv");
  });

  it("stays readable for a Session with neither text nor files", () => {
    expect(
      agentSessionLabelFromParts({ createdAt, lastTurnAt: null, parts: [] }),
    ).toBe("2026-03-04 · New session");
    expect(
      agentSessionLabelFromMessages({
        createdAt,
        lastTurnAt: null,
        messages: [],
      }),
    ).toBe("2026-03-04 · New session");
  });

  it("names a Trigger run's Session after its Trigger and start time", () => {
    expect(
      triggerAgentSessionLabel({
        triggerName: "Nightly digest",
        startedAt: new Date("2026-08-30T12:30:00.000Z"),
      }),
    ).toBe("Nightly digest · 2026-08-30 12:30 UTC");
  });

  it("uses the date of the last Turn when it is another day", () => {
    const lastTurnAt = new Date("2026-03-07T08:00:00.000Z");
    expect(
      agentSessionLabelFromParts({
        createdAt,
        lastTurnAt,
        parts: [{ type: "text", text: "First line" }],
      }),
    ).toBe("2026-03-07 · First line");
    expect(
      agentSessionLabelFromMessages({
        createdAt,
        lastTurnAt,
        messages: [
          { role: "user", parts: [{ type: "text", text: "First line" }] },
        ],
      }),
    ).toBe("2026-03-07 · First line");
  });

  it("uses the creation date when there has been no Turn", () => {
    expect(
      agentSessionLabelFromParts({
        createdAt,
        lastTurnAt: null,
        parts: [{ type: "text", text: "First line" }],
      }),
    ).toBe("2026-03-04 · First line");
    expect(
      agentSessionLabelFromMessages({
        createdAt,
        lastTurnAt: null,
        messages: [
          { role: "user", parts: [{ type: "text", text: "First line" }] },
        ],
      }),
    ).toBe("2026-03-04 · First line");
  });

  it("keeps a Trigger run's label on the run's start time", async () => {
    resetMockDb();
    const labels = await loadAgentSessionLabels([
      {
        id: "run-1",
        activeLeafId: null,
        title: null,
        createdAt: new Date("2026-03-04T12:00:00.000Z"),
        lastTurnAt: new Date("2026-09-10T12:00:00.000Z"),
        triggerLabel: {
          triggerName: "Nightly digest",
          startedAt: new Date("2026-08-30T12:30:00.000Z"),
        },
      },
    ]);
    expect(labels.get("run-1")).toEqual({
      label: "Nightly digest · 2026-08-30 12:30 UTC",
    });
  });

  it("loads a page's labels using the last Turn date", async () => {
    resetMockDb();
    seedDb({
      agent_session: [
        {
          id: "chat-1",
          activeLeafId: "u1",
          createdAt,
          lastTurnAt: new Date("2026-03-08T09:00:00.000Z"),
        },
      ],
      agent_session_message: [
        {
          agentSessionId: "chat-1",
          id: "u1",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Edited first message" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "u1",
        title: null,
        createdAt,
        lastTurnAt: new Date("2026-03-08T09:00:00.000Z"),
      },
    ]);
    expect(labels.get("chat-1")).toEqual({
      labelText: "Edited first message",
      label: "2026-03-08 · Edited first message",
    });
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
          agentSessionId: "chat-1",
          id: "old-user",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Deleted first try" }],
          deletedAt: new Date(),
        },
        {
          agentSessionId: "chat-1",
          id: "new-user",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Edited first message\nmore" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
          id: "reply-new",
          parentId: "new-user",
          role: "assistant",
          parts: [{ type: "text", text: "Reply" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "reply-new",
        title: null,
        createdAt,
        lastTurnAt: null,
      },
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
          agentSessionId: "chat-1",
          id: "old-first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Original first line" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
          id: "old-reply",
          parentId: "old-first",
          role: "assistant",
          parts: [{ type: "text", text: "Old reply" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
          id: "new-first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Edited first line" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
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
    const edited = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "new-reply",
        title: null,
        createdAt,
        lastTurnAt: null,
      },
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
    const original = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "old-reply",
        title: null,
        createdAt,
        lastTurnAt: null,
      },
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
          agentSessionId: "chat-1",
          id: "first",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "Deleted first line" }],
          deletedAt: new Date(),
        },
        {
          agentSessionId: "chat-1",
          id: "reply-1",
          parentId: "first",
          role: "assistant",
          parts: [{ type: "text", text: "Reply one" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
          id: "second",
          parentId: "reply-1",
          role: "user",
          parts: [{ type: "text", text: "Second question" }],
          deletedAt: null,
        },
        {
          agentSessionId: "chat-1",
          id: "reply-2",
          parentId: "second",
          role: "assistant",
          parts: [{ type: "text", text: "Reply two" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "reply-2",
        title: null,
        createdAt,
        lastTurnAt: null,
      },
    ]);
    expect(labels.get("chat-1")).toEqual({
      labelText: "Second question",
      label: "2026-03-04 · Second question",
    });
  });
  it("uses a stored title instead of the first message, keeping the date", async () => {
    resetMockDb();
    seedDb({
      agent_session: [
        {
          id: "chat-1",
          activeLeafId: "u1",
          title: "Release notes",
          createdAt,
        },
      ],
      agent_session_message: [
        {
          agentSessionId: "chat-1",
          id: "u1",
          parentId: null,
          role: "user",
          parts: [{ type: "text", text: "First line" }],
          deletedAt: null,
        },
      ],
    });

    const labels = await loadAgentSessionLabels([
      {
        id: "chat-1",
        activeLeafId: "u1",
        title: "Release notes",
        createdAt,
        lastTurnAt: new Date("2026-03-08T09:00:00.000Z"),
      },
    ]);
    expect(labels.get("chat-1")).toEqual({
      labelText: "Release notes",
      label: "2026-03-08 · Release notes",
    });
  });

  it("uses a stored title for a loaded Session without reading its messages", async () => {
    const label = await agentSessionLabelForLoaded({
      agentSession: {
        triggerRunId: null,
        title: "Release notes",
        createdAt,
        lastTurnAt: new Date("2026-03-08T09:00:00.000Z"),
      },
      messages: [
        { role: "user", parts: [{ type: "text", text: "First line" }] },
      ],
    });
    expect(label).toEqual({
      labelText: "Release notes",
      label: "2026-03-08 · Release notes",
    });
  });

  it("never takes the label from a steering message", () => {
    const label = agentSessionLabelFromMessages({
      createdAt,
      lastTurnAt: null,
      messages: [
        {
          role: "assistant",
          parts: [
            { type: "text", text: "Reply" },
            {
              type: "steering-message",
              id: "entry-1",
              parts: [{ type: "text", text: "steered words" }],
            },
          ],
        },
      ],
    });
    expect(label).toBe("2026-03-04 · New session");
  });
});
