import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TaskResultData } from "@platypus/schemas";
import { authMock } from "@/test/test-utils";
import { TaskResult } from "./task-result";

vi.mock("@/components/auth-provider", () => authMock);

afterEach(() => vi.unstubAllGlobals());

const scope = { orgId: "org1", workspaceId: "ws1" };

function result(overrides: Partial<TaskResultData> = {}): TaskResultData {
  return {
    agentSessionId: "delegated-1",
    agentName: "Research Bot",
    outcome: "succeeded",
    text: "The release date is **March 12**.",
    ...overrides,
  };
}

describe("TaskResult", () => {
  it("is a collapsed block naming the Agent, the outcome and the Session", () => {
    render(<TaskResult data={result()} scope={scope} />);

    expect(screen.getByText("Result from Research Bot")).toBeInTheDocument();
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/delegated-1",
    );
    expect(screen.queryByText("March 12")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Result from Research Bot/ }),
    );
    expect(screen.getByText("March 12")).toBeInTheDocument();
  });

  it.each([
    ["failed", "Failed"],
    ["stopped", "Stopped"],
  ] as const)("names a %s task by how it ended", (outcome, label) => {
    render(<TaskResult data={result({ outcome })} scope={scope} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("lists what was asked and not done", () => {
    render(
      <TaskResult
        data={result({
          outcome: "stopped",
          requests: [
            { toolCallId: "c1", text: "Find hotels" },
            { toolCallId: "c2", text: "Melbourne instead", notDone: true },
          ],
        })}
        scope={scope}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Result from Research Bot/ }),
    );
    expect(screen.getByRole("listitem")).toHaveTextContent("Melbourne instead");
    expect(screen.queryByText("Find hotels")).not.toBeInTheDocument();
  });

  it("turns its chevron icon when expanded", () => {
    render(<TaskResult data={result()} scope={scope} />);
    const trigger = screen.getByRole("button", {
      name: /Result from Research Bot/,
    });
    fireEvent.click(trigger);

    expect(trigger).toHaveClass("group");
    expect(screen.getByTestId("task-result-chevron")).toHaveClass(
      "group-data-[state=open]:rotate-180",
    );
  });

  it("renders Markdown when expanded", () => {
    render(
      <TaskResult
        data={result({ text: "## Findings\n\nThe date is **March 12**." })}
        scope={scope}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Result from Research Bot/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Findings" }),
    ).toBeInTheDocument();
  });

  it("has no Edit or Delete actions of its own", () => {
    render(<TaskResult data={result()} scope={scope} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Result from Research Bot/ }),
    );

    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
  });
});
