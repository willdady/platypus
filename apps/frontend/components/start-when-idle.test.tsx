import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StartWhenIdle } from "./start-when-idle";

const onClick = vi.fn();
const ui = (
  <StartWhenIdle>
    <button type="button" onClick={onClick}>
      Copy
    </button>
  </StartWhenIdle>
);

function serverHtml() {
  // why: the component tells the server from the browser by whether window exists
  vi.stubGlobal("window", undefined);
  try {
    return renderToString(ui);
  } finally {
    vi.unstubAllGlobals();
  }
}

let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  onClick.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("StartWhenIdle", () => {
  it("leaves the server's HTML in place, then brings it to life", () => {
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = serverHtml();
    const sent = screen.getByRole("button", { name: "Copy" });
    const onRecoverableError = vi.fn();

    act(() => {
      root = hydrateRoot(container, ui, { onRecoverableError });
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBe(sent);
    fireEvent.click(sent);
    expect(onClick).not.toHaveBeenCalled();

    act(() => void vi.runAllTimers());
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("is live at once in a view the browser rendered itself", () => {
    render(ui);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(onClick).toHaveBeenCalledOnce();
  });
});
