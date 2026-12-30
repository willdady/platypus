import { describe, expect, it } from "vitest";
import type { PlatypusUIMessage } from "@platypus/schemas";
import {
  draftFromReturnedEntries,
  inboxEntrySummary,
  inboxPartsFromMessage,
  isMacPlatform,
  partsForInboxEdit,
  queueShortcutLabel,
  type InboxEntryView,
} from "./agent-session-inbox";
import { reportPdf } from "@/test/agent-session-test-fixtures";

function entry(id: string, parts: PlatypusUIMessage["parts"]): InboxEntryView {
  return {
    id,
    agentSessionId: "session-1",
    position: 1,
    kind: "user",
    delivery: "queue",
    parts,
    state: "waiting",
    taskAgentSessionId: null,
    taskOutcome: null,
    taskTurnId: null,
    taskRequests: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("inboxEntrySummary", () => {
  it("shows the text when there is one", () => {
    expect(inboxEntrySummary([{ type: "text", text: "  one\n  two  " }])).toBe(
      "one two",
    );
  });

  it("shows file names when there is no text", () => {
    expect(
      inboxEntrySummary([
        reportPdf,
        {
          type: "data-sandbox-upload",
          data: { path: "data.csv", size: 12 },
        },
      ] as PlatypusUIMessage["parts"]),
    ).toBe("report.pdf, data.csv");
  });

  it("shows file names rather than the synthetic attachments-only text", () => {
    expect(
      inboxEntrySummary([
        reportPdf,
        { type: "text", text: "Sent with attachments" },
      ] as PlatypusUIMessage["parts"]),
    ).toBe("report.pdf");
  });
});

describe("inboxPartsFromMessage", () => {
  it("sends files, Sandbox uploads and the text", () => {
    expect(
      inboxPartsFromMessage({ text: "Hello", files: [reportPdf] }, [
        { path: "data.csv", size: 12 },
      ]),
    ).toEqual([
      reportPdf,
      {
        type: "data-sandbox-upload",
        data: { path: "data.csv", size: 12 },
      },
      { type: "text", text: "Hello" },
    ]);
  });

  it("omits the text part when the message has only attachments", () => {
    expect(inboxPartsFromMessage({ text: "", files: [reportPdf] }, [])).toEqual(
      [reportPdf],
    );
  });
});

describe("draftFromReturnedEntries", () => {
  it("leaves out the text sent in place of a message with only files", () => {
    const file = {
      type: "file" as const,
      mediaType: "application/pdf",
      url: "data:,",
    };
    expect(
      draftFromReturnedEntries([
        { parts: [file, { type: "text", text: "Sent with attachments" }] },
      ]),
    ).toEqual({ text: "", files: [file], sandboxUploads: [] });
  });

  it("joins the texts with a blank line in order and collects attachments", () => {
    const draft = draftFromReturnedEntries([
      entry("one", [{ type: "text", text: "first" }, reportPdf]),
      entry("two", [
        { type: "text", text: "second" },
        {
          type: "data-sandbox-upload",
          data: { path: "data.csv", size: 12 },
        },
      ]),
    ]);

    expect(draft).toEqual({
      text: "first\n\nsecond",
      files: [reportPdf],
      sandboxUploads: [{ path: "data.csv", size: 12 }],
    });
  });
});

describe("partsForInboxEdit", () => {
  it("keeps attachments and replaces the text", () => {
    const storedFile = {
      type: "file" as const,
      url: "data:application/pdf;base64,AA==",
      mediaType: "application/pdf",
      filename: "report.pdf",
    };
    const servedFile = {
      type: "file" as const,
      url: "https://cdn.example.com/org-1/ws-1/session-1/entry/0-abc.pdf",
      mediaType: "application/pdf",
      filename: "report.pdf",
    };
    const parts = partsForInboxEdit(
      [storedFile, servedFile, { type: "text", text: "old" }],
      "new",
    );

    expect(parts).toEqual([
      storedFile,
      servedFile,
      { type: "text", text: "new" },
    ]);
  });

  it("keeps line breaks in the new text", () => {
    const parts = partsForInboxEdit(
      [{ type: "text", text: "old" }],
      "first line\nsecond line",
    );

    expect(parts).toEqual([{ type: "text", text: "first line\nsecond line" }]);
  });
});

describe("queueShortcutLabel", () => {
  it("shows ⌘+Enter on a Mac and Ctrl+Enter elsewhere", () => {
    const platform = vi
      .spyOn(window.navigator, "platform", "get")
      .mockReturnValue("MacIntel");
    expect(isMacPlatform()).toBe(true);
    expect(queueShortcutLabel()).toBe("⌘+Enter");

    platform.mockReturnValue("Win32");
    expect(isMacPlatform()).toBe(false);
    expect(queueShortcutLabel()).toBe("Ctrl+Enter");

    platform.mockReturnValue("iPhone");
    expect(isMacPlatform()).toBe(false);
    expect(queueShortcutLabel()).toBe("Ctrl+Enter");
  });
});
