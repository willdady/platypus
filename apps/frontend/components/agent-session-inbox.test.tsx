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
import { openRowMenu } from "@/test/list-test-harness";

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
    state: "waiting",
    taskAgentSessionId: null,
    taskOutcome: null,
    taskTurnId: null,
    taskRequests: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function renderInbox(
  entries: InboxEntryView[],
  over: Partial<React.ComponentProps<typeof AgentSessionInbox>> = {},
) {
  return render(
    <AgentSessionInbox
      entries={entries}
      canEdit
      onSave={vi.fn()}
      onChangeDelivery={vi.fn().mockResolvedValue(true)}
      onRemove={vi.fn()}
      {...over}
    />,
  );
}

describe("AgentSessionInbox", () => {
  it("lists each waiting message in order with the start of its text and kind", () => {
    renderInbox([
      entry("one", [{ type: "text", text: "First steering message" }], {
        delivery: "steer",
      }),
      entry("two", [reportPdf]),
    ]);

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("First steering message");
    expect(rows[0]).toHaveTextContent("Waiting for the next step");
    expect(rows[1]).toHaveTextContent("report.pdf");
    expect(rows[1]).toHaveTextContent("Queued");
    expect(
      within(rows[0]).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole("button", { name: "Remove" }),
    ).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole("button", {
        name: "Actions for First steering message",
      }),
    ).toBeInTheDocument();
  });

  it("shows the list without Edit, Remove or the row menu to someone who cannot edit", () => {
    renderInbox([entry("one", [{ type: "text", text: "Waiting" }])], {
      canEdit: false,
    });

    expect(screen.getByText("Waiting")).toBeInTheDocument();
    for (const name of ["Edit", "Remove"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole("button", { name: /Actions for/ }),
    ).not.toBeInTheDocument();
  });

  it("offers the menu actions and switches steering to queue and back", async () => {
    const onChangeDelivery = vi.fn().mockResolvedValue(true);
    renderInbox(
      [
        entry("steer-one", [{ type: "text", text: "Steer me" }], {
          delivery: "steer",
        }),
        entry("queue-one", [{ type: "text", text: "Queue me" }], {
          delivery: "queue",
        }),
      ],
      { onChangeDelivery },
    );

    await openRowMenu("Steer me");
    expect(
      screen.queryByRole("menuitem", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Remove" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Queue" }));
    await waitFor(() =>
      expect(onChangeDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ id: "steer-one" }),
        "queue",
      ),
    );

    await openRowMenu("Queue me");
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Send with next step" }),
    );
    await waitFor(() =>
      expect(onChangeDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ id: "queue-one" }),
        "steer",
      ),
    );
  });

  it("edits in the row and saves the new text", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    renderInbox([entry("one", [{ type: "text", text: "Old" }])], { onSave });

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
    renderInbox([entry("one", [{ type: "text", text: multiline }])], {
      onSave,
    });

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
    renderInbox([entry("one", [{ type: "text", text: "Old" }])], { onSave });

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
    renderInbox([entry("one", [{ type: "text", text: "Old" }])], { onSave });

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

  it("cancels an edit from the keyboard without stopping the reply", async () => {
    renderInbox([entry("one", [{ type: "text", text: "Old" }])]);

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

  it("removes an entry from the row", async () => {
    const onRemove = vi.fn().mockResolvedValue(true);
    renderInbox([entry("one", [{ type: "text", text: "Waiting" }])], {
      onRemove,
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(onRemove).toHaveBeenCalledWith(
        expect.objectContaining({ id: "one" }),
      ),
    );
  });

  it("shows a parent Agent's waiting message read-only, named as its own", () => {
    renderInbox(
      [
        entry("one", [{ type: "text", text: "Melbourne instead" }], {
          delivery: "steer",
        }),
      ],
      { canEdit: false, from: "Planner" },
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Melbourne insteadFrom Planner. Waiting for the next step",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
