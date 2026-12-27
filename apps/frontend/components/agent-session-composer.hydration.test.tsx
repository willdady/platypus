import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { AgentSessionComposer } from "./agent-session-composer";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

it("keeps text typed in the server's HTML before React starts", () => {
  const ui = (
    <AgentSessionComposer
      onSubmit={vi.fn()}
      replyInFlight={false}
      canUploadToSandbox={false}
      commands={[]}
      slashEnabled={false}
      placeholder="Ask anything"
      status="ready"
      disabled={false}
      passthroughFileTypes={[]}
      submit={<button type="submit">Send</button>}
    />
  );
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(ui);
  screen.getByLabelText<HTMLTextAreaElement>("Message").value = "early text";

  act(() => {
    root = hydrateRoot(container, ui);
  });
  expect(screen.getByLabelText("Message")).toHaveValue("early text");

  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "early text and more" },
  });
  expect(screen.getByLabelText("Message")).toHaveValue("early text and more");
});
