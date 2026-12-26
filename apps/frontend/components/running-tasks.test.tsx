import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  authMock,
  stubPendingSave,
  toastError,
  toastMock,
} from "@/test/test-utils";
import { RunningTasks } from "./running-tasks";
import type { RunningTask } from "@/hooks/use-delegated-tasks";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("sonner", () => toastMock);

afterEach(() => {
  vi.unstubAllGlobals();
});

const scope = { orgId: "org1", workspaceId: "ws1" };

const tasks: RunningTask[] = [
  {
    id: "task-1",
    agentName: "Research Bot",
    task: "Find the release date and list every source it appears in",
  },
  { id: "task-2", agentName: "Writer", task: "Draft the release note" },
];

describe("RunningTasks", () => {
  it("is hidden when nothing is running but keeps its live region", () => {
    render(<RunningTasks tasks={[]} scope={scope} canStop />);

    expect(screen.queryByTestId("running-tasks")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("counts the running tasks and lists each one when opened", () => {
    render(<RunningTasks tasks={tasks} scope={scope} canStop={false} />);

    expect(screen.getByText("2 tasks running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));

    expect(screen.getByText("Research Bot")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Find the release date and list every source it appears in",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Writer")).toBeInTheDocument();
    expect(screen.getByText("Draft the release note")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: "Open session" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/org1/workspace/ws1/sessions/task-1",
      "/org1/workspace/ws1/sessions/task-2",
    ]);
  });

  it("uses the singular count for one task", () => {
    render(<RunningTasks tasks={[tasks[0]]} scope={scope} canStop={false} />);

    expect(screen.getByText("1 task running")).toBeInTheDocument();
  });

  it("turns its chevron icon when opened", () => {
    render(<RunningTasks tasks={tasks} scope={scope} canStop={false} />);
    const trigger = screen.getByRole("button", { name: /2 tasks running/ });
    fireEvent.click(trigger);

    expect(trigger).toHaveClass("group");
    expect(screen.getByTestId("running-tasks-chevron")).toHaveClass(
      "group-data-[state=open]:rotate-180",
    );
  });

  it("shows Stop only when the caller allows it", () => {
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop={false} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));
    expect(
      screen.queryByRole("button", { name: "Stop Research Bot" }),
    ).not.toBeInTheDocument();

    rerender(<RunningTasks tasks={tasks} scope={scope} canStop />);
    expect(
      screen.getByRole("button", { name: "Stop Research Bot" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop Writer" }),
    ).toBeInTheDocument();
  });

  it("stops only the task whose Stop was pressed", async () => {
    const { fetchMock } = stubPendingSave({
      message: "Cancellation requested",
    });
    render(<RunningTasks tasks={tasks} scope={scope} canStop />);
    fireEvent.click(screen.getByRole("button", { name: /2 tasks running/ }));

    const stop = screen.getByRole("button", { name: "Stop Research Bot" });
    fireEvent.click(stop);

    expect(stop).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop Writer" })).toBeEnabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/task-1/cancel",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("shows Stop all tasks outside the list trigger when at least two tasks run", () => {
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );
    const trigger = screen.getByRole("button", { name: /2 tasks running/ });
    const stopAll = screen.getByRole("button", { name: "Stop all tasks" });
    expect(trigger.contains(stopAll)).toBe(false);

    rerender(
      <RunningTasks
        tasks={[tasks[0]]}
        scope={scope}
        canStop
        agentSessionId="s1"
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Stop all tasks" }),
    ).not.toBeInTheDocument();
  });

  it("does not show Stop all tasks without a Session to stop them in", () => {
    render(<RunningTasks tasks={tasks} scope={scope} canStop />);

    expect(
      screen.queryByRole("button", { name: "Stop all tasks" }),
    ).not.toBeInTheDocument();
  });

  it("stops all tasks without opening the list and says it is stopping", async () => {
    const { fetchMock, resolve } = stubPendingSave({ stopped: 2 });
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );

    const stopAll = screen.getByRole("button", { name: "Stop all tasks" });
    fireEvent.click(stopAll);

    expect(stopAll).toBeDisabled();
    expect(stopAll).toHaveTextContent("Stopping tasks…");
    expect(screen.getByRole("status")).toHaveTextContent("Stopping tasks.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/s1/tasks/cancel",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });

    resolve();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Stopping tasks…" }),
      ).toBeDisabled(),
    );

    rerender(
      <RunningTasks
        tasks={[tasks[0]]}
        scope={scope}
        canStop
        agentSessionId="s1"
      />,
    );
    rerender(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );
    expect(
      screen.getByRole("button", { name: "Stopping tasks…" }),
    ).toBeDisabled();
  });

  it("keeps stopping until every shown task ends even when the route stopped more", async () => {
    const { fetchMock, resolve } = stubPendingSave({ stopped: 105 });
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop all tasks" }));
    resolve();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("button", { name: "Stopping tasks…" }),
    ).toBeDisabled();

    rerender(
      <RunningTasks
        tasks={[tasks[0]]}
        scope={scope}
        canStop
        agentSessionId="s1"
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Stop all tasks" }),
    ).not.toBeInTheDocument();
    rerender(
      <RunningTasks
        tasks={[
          { id: "task-9", agentName: "Editor", task: "New task" },
          { id: "task-10", agentName: "Writer", task: "Another task" },
        ]}
        scope={scope}
        canStop
        agentSessionId="s1"
      />,
    );
    expect(
      screen.getByRole("button", { name: "Stop all tasks" }),
    ).toBeEnabled();
  });

  it("enables Stop all tasks again when only some tasks were asked to stop", async () => {
    const { resolve } = stubPendingSave({ stopped: 1 });
    render(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop all tasks" }));
    resolve();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Stop all tasks" }),
      ).toBeEnabled(),
    );
  });

  it("enables Stop all tasks again and shows the error when it fails", async () => {
    const { fetchMock, resolve } = stubPendingSave(
      { error: "Could not stop the tasks" },
      500,
    );
    render(
      <RunningTasks tasks={tasks} scope={scope} canStop agentSessionId="s1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop all tasks" }));
    resolve();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Could not stop the tasks"),
    );
    expect(
      screen.getByRole("button", { name: "Stop all tasks" }),
    ).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("announces when a task ends and keeps the announcement after the line hides", () => {
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop />,
    );
    rerender(<RunningTasks tasks={[tasks[0]]} scope={scope} canStop />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "A task ended. 1 task running.",
    );

    rerender(<RunningTasks tasks={[]} scope={scope} canStop />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "A task ended. No tasks are running.",
    );
    expect(screen.queryByTestId("running-tasks")).not.toBeInTheDocument();
  });

  it("announces an ending when one task stops and another starts with the same count", () => {
    const replacement: RunningTask = {
      id: "task-3",
      agentName: "Editor",
      task: "Check the release note",
    };
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop />,
    );
    rerender(
      <RunningTasks tasks={[tasks[0], replacement]} scope={scope} canStop />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "A task ended. 2 tasks are running.",
    );
  });

  it("announces two endings with the same wording again", () => {
    const replacement: RunningTask = {
      id: "task-3",
      agentName: "Editor",
      task: "Check the release note",
    };
    const { rerender } = render(
      <RunningTasks tasks={tasks} scope={scope} canStop />,
    );
    rerender(<RunningTasks tasks={[tasks[0]]} scope={scope} canStop />);
    const firstSpan = within(screen.getByRole("status")).getByText(
      "A task ended. 1 task running.",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "A task ended. 1 task running.",
    );

    rerender(
      <RunningTasks tasks={[tasks[0], replacement]} scope={scope} canStop />,
    );
    rerender(<RunningTasks tasks={[replacement]} scope={scope} canStop />);
    const secondSpan = within(screen.getByRole("status")).getByText(
      "A task ended. 1 task running.",
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "A task ended. 1 task running.",
    );
    expect(secondSpan).not.toBe(firstSpan);
  });

  it("does not announce when switching to another Session", () => {
    const { rerender } = render(
      <RunningTasks
        tasks={tasks}
        scope={scope}
        canStop
        sessionKey="session-1"
      />,
    );
    rerender(
      <RunningTasks
        tasks={[tasks[0]]}
        scope={scope}
        canStop
        sessionKey="session-2"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});
