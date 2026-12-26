import { describe, expect, it, vi } from "vitest";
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
    search: false,
    state: "waiting",
    taskAgentSessionId: null,
    taskOutcome: null,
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
  it("keeps attachments and replaces the text", async () => {
    const storedFile = {
      type: "file" as const,
      url: "data:application/pdf;base64,AA==",
      mediaType: "application/pdf",
      filename: "report.pdf",
    };
    const externalFile = {
      type: "file" as const,
      url: "https://files.example.com/report.pdf",
      mediaType: "application/pdf",
      filename: "report.pdf",
    };
    const parts = await partsForInboxEdit(
      [storedFile, externalFile, { type: "text", text: "old" }],
      "new",
    );

    expect(parts).toEqual([
      storedFile,
      externalFile,
      { type: "text", text: "new" },
    ]);
  });

  it("fetches a stored file back as a data URL before saving an edit", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(["hello"], { type: "text/plain" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const parts = await partsForInboxEdit(
      [
        {
          type: "file",
          url: "https://backend/files/note.txt",
          mediaType: "text/plain",
          filename: "note.txt",
        },
      ],
      "new",
    );

    expect(fetchMock).toHaveBeenCalledWith("https://backend/files/note.txt", {
      credentials: "include",
    });
    const file = parts[0];
    expect(file).toMatchObject({ type: "file", filename: "note.txt" });
    const url = file?.type === "file" ? file.url : "";
    expect(url.startsWith("data:text/plain")).toBe(true);
    expect(parts[1]).toEqual({ type: "text", text: "new" });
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
