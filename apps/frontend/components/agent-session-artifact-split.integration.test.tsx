import { describe, it, expect, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";

import { AgentSessionArtifactSplit } from "./agent-session-artifact-split";
import {
  captureRowResize,
  layOutRow,
  stubWideViewport,
} from "@/test/panel-split-harness";

beforeEach(() => {
  // why: a real 300ms slide on a loaded CI runner outlasts findBy's 1s timeout
  stubWideViewport(true, true);
  layOutRow(1440);
});

describe("the split's divider", () => {
  it("renders a focusable separator carrying its position", async () => {
    render(
      <AgentSessionArtifactSplit
        panel={<div>Artifact</div>}
        fullScreen={false}
        onClose={() => {}}
      >
        <div>Session</div>
      </AgentSessionArtifactSplit>,
    );

    // why: the divider mounts once the panel has slid open
    const divider = await screen.findByRole("separator");
    expect(divider).toHaveAttribute("aria-orientation", "vertical");
    expect(divider).toHaveAttribute("tabindex", "0");
    expect(divider).toHaveAttribute("aria-valuenow");
    expect(divider).toHaveAttribute("aria-valuemin");
    expect(divider).toHaveAttribute("aria-valuemax");
    expect(divider).toHaveAttribute("aria-label", "Resize the panel");

    divider.focus();
    expect(divider).toHaveFocus();
  });

  it("moves with the arrow keys and resets on a double-click", async () => {
    render(
      <AgentSessionArtifactSplit
        panel={<div>Artifact</div>}
        fullScreen={false}
        onClose={() => {}}
      >
        <div>Session</div>
      </AgentSessionArtifactSplit>,
    );

    // why: the divider mounts once the panel has slid open
    const divider = await screen.findByRole("separator");
    const defaultPosition = divider.getAttribute("aria-valuenow") ?? "";

    divider.focus();
    fireEvent.keyDown(divider, { key: "ArrowLeft" });

    // why: a separator carries aria-valuenow, not a form value
    // eslint-disable-next-line jest-dom/prefer-to-have-value
    expect(divider).not.toHaveAttribute("aria-valuenow", defaultPosition);

    fireEvent.doubleClick(divider);

    // eslint-disable-next-line jest-dom/prefer-to-have-value
    expect(divider).toHaveAttribute("aria-valuenow", defaultPosition);
  });
});

describe("the Session's place in the row", () => {
  function Draft() {
    const [draft, setDraft] = useState(0);
    return (
      <button type="button" onClick={() => setDraft((value) => value + 1)}>
        Draft {draft}
      </button>
    );
  }

  it("keeps the Session's state when the panel opens and closes", () => {
    const agentSession = <Draft />;
    const { rerender } = render(
      <AgentSessionArtifactSplit
        panel={null}
        fullScreen={false}
        onClose={() => {}}
      >
        {agentSession}
      </AgentSessionArtifactSplit>,
    );

    const draft = screen.getByRole("button", { name: "Draft 0" });
    fireEvent.click(draft);
    expect(draft).toHaveTextContent("Draft 1");

    rerender(
      <AgentSessionArtifactSplit
        panel={<div>Artifact</div>}
        fullScreen={false}
        onClose={() => {}}
      >
        {agentSession}
      </AgentSessionArtifactSplit>,
    );

    expect(screen.getByRole("button", { name: "Draft 1" })).toBe(draft);

    rerender(
      <AgentSessionArtifactSplit
        panel={null}
        fullScreen={false}
        onClose={() => {}}
      >
        {agentSession}
      </AgentSessionArtifactSplit>,
    );

    expect(screen.getByRole("button", { name: "Draft 1" })).toBe(draft);
  });
});

function flexGrow(id: string) {
  return parseFloat(screen.getByTestId(id).style.flexGrow);
}

function rowPercent(id: string) {
  const total = flexGrow("agent-session") + flexGrow("artifact");
  return (flexGrow(id) / total) * 100;
}

describe("the row's sizes", () => {
  async function settle() {
    await act(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  }

  it("gives the whole row back to the Session when the panel closes", async () => {
    const { rerender } = render(
      <AgentSessionArtifactSplit
        panel={<div>Artifact</div>}
        fullScreen={false}
        onClose={() => {}}
      >
        <div>Session</div>
      </AgentSessionArtifactSplit>,
    );

    expect(rowPercent("agent-session")).toBeCloseTo(62.22, 1);
    expect(rowPercent("artifact")).toBeCloseTo(37.78, 1);

    rerender(
      <AgentSessionArtifactSplit
        panel={null}
        fullScreen={false}
        onClose={() => {}}
      >
        <div>Session</div>
      </AgentSessionArtifactSplit>,
    );

    // why: the split's old minimum must not clamp the closed panel back open
    await waitFor(() =>
      expect(rowPercent("agent-session")).toBeCloseTo(100, 1),
    );
    await settle();
    expect(rowPercent("agent-session")).toBeCloseTo(100, 1);
    expect(rowPercent("artifact")).toBeCloseTo(0, 1);
  });
});

describe("the panel on a phone", () => {
  function PhoneSplit() {
    const [open, setOpen] = useState(true);
    return (
      <AgentSessionArtifactSplit
        panel={open ? <div>Artifact</div> : null}
        fullScreen={false}
        onClose={() => setOpen(false)}
      >
        <div>Session</div>
      </AgentSessionArtifactSplit>
    );
  }

  it("floats over a full-width Session and closes on Escape", async () => {
    stubWideViewport(false);
    layOutRow(390);
    render(<PhoneSplit />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Artifact");
    expect(rowPercent("agent-session")).toBeCloseTo(100, 1);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Session")).toBeInTheDocument();
  });

  it("moves an open panel into the tray when the row gets too narrow", () => {
    const resizeRow = captureRowResize();
    render(<PhoneSplit />);
    expect(screen.getByRole("complementary")).toHaveTextContent("Artifact");

    layOutRow(700);
    act(() => resizeRow());

    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Artifact");
  });
});
