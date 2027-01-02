/* eslint-disable testing-library/no-container, testing-library/no-node-access -- the tests assert that no image element exists, whatever its role */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "https://app.example.com",
}));

import { Markdown } from "./markdown";
import { MessageResponse } from "./ai-elements/message";
import { Reasoning, ReasoningContent } from "./ai-elements/reasoning";

const REMOTE = "https://elsewhere.test/p.png?d=secret";

const renderers: [string, (content: string) => ReactNode][] = [
  ["a reply", (content) => <MessageResponse>{content}</MessageResponse>],
  [
    "reasoning",
    (content) => (
      <Reasoning isStreaming>
        <ReasoningContent>{content}</ReasoningContent>
      </Reasoning>
    ),
  ],
  ["a card, comment or Notification", (c) => <Markdown>{c}</Markdown>],
];

describe.each(renderers)("images in %s", (_name, show) => {
  it("does not load a remote image, and links to it instead", () => {
    const { container } = render(show(`![Chart](${REMOTE})`));

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Image blocked: Chart")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: REMOTE })).toHaveAttribute(
      "href",
      REMOTE,
    );
  });

  it("does not load a remote image written as HTML", () => {
    const { container } = render(
      show(
        `<picture><source srcset="${REMOTE}"><img src="/files/a.png" srcset="${REMOTE}"></picture>\n\n<img src="${REMOTE}">`,
      ),
    );

    expect(container.querySelector("source, [srcset]")).toBeNull();
    for (const image of container.querySelectorAll("img")) {
      expect(image.src).toBe("https://app.example.com/files/a.png");
    }
  });

  it("loads an image from Platypus's own file storage", () => {
    const { container } = render(show("![Chart](/files/org/ws/a.png)"));

    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://app.example.com/files/org/ws/a.png",
    );
  });
});

describe("a blocked image", () => {
  it("asks before opening its address", () => {
    render(<Markdown>{`![Chart](${REMOTE})`}</Markdown>);

    fireEvent.click(screen.getByRole("link", { name: REMOTE }));

    expect(
      screen.getByRole("dialog", { name: "Open external link?" }),
    ).toHaveTextContent(REMOTE);
  });

  it("shows nothing for an image that is still streaming in", () => {
    const { container } = render(
      <MessageResponse>
        {"Here: ![Chart](https://elsewhere.test/p"}
      </MessageResponse>,
    );

    expect(container).not.toHaveTextContent("Image blocked");
    expect(container.querySelector("img")).toBeNull();
  });
});
