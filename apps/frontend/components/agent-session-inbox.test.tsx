import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { AgentSessionInbox } from "./agent-session-inbox";
import type { InboxEntryView } from "@/lib/agent-session-inbox";
import { reportPdf } from "@/test/agent-session-test-fixtures";

function entry(
  id: string,
  parts: PlatypusUIMessage["parts"],
  over: Partial<InboxEntryView> = {},
): InboxEntryView {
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
    ...over,
  };
}

describe("AgentSessionInbox", () => {
  it("lists each waiting message in order with the start of its text", () => {
    render(
      <AgentSessionInbox
        entries={[
          entry("one", [{ type: "text", text: "First queued message" }]),
          entry("two", [reportPdf]),
        ]}
        canEdit
        onSave={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("First queued message");
    expect(rows[1]).toHaveTextContent("report.pdf");
    expect(
      within(rows[0]).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole("button", { name: "Remove" }),
    ).toBeInTheDocument();
  });

  it("shows the list without Edit or Remove to someone who cannot edit", () => {
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Waiting" }])]}
        canEdit={false}
        onSave={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
  });

  it("edits in the row and saves the new text", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Old" }])]}
        canEdit
        onSave={onSave}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Edit message" });
    expect(input).toHaveValue("Old");

    fireEvent.change(input, { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: "one" }),
        "New",
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Edit message" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("saves a message with line breaks unchanged", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const multiline = "First line\nSecond line\n\nFourth line";
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: multiline }])]}
        canEdit
        onSave={onSave}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Edit message" });
    expect(input).toHaveValue(multiline);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: "one" }),
        multiline,
      ),
    );
  });

  it("saves with Cmd or Ctrl+Enter and leaves plain Enter to add a line break", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Old" }])]}
        canEdit
        onSave={onSave}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Edit message" });
    fireEvent.change(input, { target: { value: "Line one\nLine two" } });

    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter", metaKey: true });

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: "one" }),
        "Line one\nLine two",
      ),
    );
  });

  it("keeps the row open when the save fails", async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Old" }])]}
        canEdit
        onSave={onSave}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
      target: { value: "Draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue(
      "Draft",
    );
  });

  it("cancels an edit from the keyboard without stopping the reply", () => {
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Old" }])]}
        canEdit
        onSave={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Edit message" });
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    fireEvent(input, event);

    expect(event.defaultPrevented).toBe(true);
    expect(
      screen.queryByRole("textbox", { name: "Edit message" }),
    ).not.toBeInTheDocument();
  });

  it("removes an entry from the button", async () => {
    const onRemove = vi.fn().mockResolvedValue(true);
    render(
      <AgentSessionInbox
        entries={[entry("one", [{ type: "text", text: "Waiting" }])]}
        canEdit
        onSave={vi.fn()}
        onRemove={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(onRemove).toHaveBeenCalledWith(
        expect.objectContaining({ id: "one" }),
      ),
    );
  });
});
