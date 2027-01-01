import { describe, it, expect, vi } from "vitest";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import type { TriggerRunWithTrigger } from "@platypus/schemas";
import { TriggerRunRow, triggerRunDetailHref } from "./trigger-run-row";
import { StatusIcon, RUN_WARNINGS_LABEL } from "./trigger-run-parts";
import { openDropdownMenu } from "@/test/test-utils";
import type { Serialized } from "@/lib/api-write";

function run(
  over: Partial<Serialized<TriggerRunWithTrigger>> = {},
): Serialized<TriggerRunWithTrigger> {
  return {
    id: "run-1",
    triggerId: "trigger-1",
    triggerName: "Nightly digest",
    status: "success",
    eventType: null,
    eventData: null,
    startedAt: new Date("2026-01-01T09:00:00Z").toISOString(),
    completedAt: new Date("2026-01-01T09:00:10Z").toISOString(),
    errorMessage: null,
    stats: null,
    unloadedToolSets: [],
    failedToolCalls: 0,
    createdAt: new Date("2026-01-01T09:00:00Z").toISOString(),
    ...over,
  };
}

describe("TriggerRunRow", () => {
  it("makes the whole row a link to the run's own page", () => {
    render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);

    const row = screen.getByRole("link");
    expect(row).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/trigger-runs/run-1",
    );
    expect(triggerRunDetailHref("org-1", "ws-1", "run-1")).toBe(
      "/org-1/workspace/ws-1/trigger-runs/run-1",
    );
  });

  it("names the Trigger as plain text, never a link of its own", () => {
    render(
      <TriggerRunRow
        run={run()}
        orgId="org-1"
        workspaceId="ws-1"
        linkToDetail={false}
      />,
    );

    const name = screen.getByText("Nightly digest");
    expect(name).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("offers no page for a suppressed firing, which never ran", () => {
    render(
      <TriggerRunRow
        run={run({ status: "suppressed" })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps no standalone icon actions on the row", () => {
    render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);

    expect(screen.queryByLabelText("View run")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Copy run id")).not.toBeInTheDocument();
  });

  describe("the row's actions menu", () => {
    const menuItems = () =>
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim());

    it("offers Edit trigger then Copy run id in the list", async () => {
      render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);
      await openDropdownMenu();

      expect(menuItems()).toEqual(["Edit trigger", "Copy run id"]);
      expect(
        screen.getByRole("menuitem", { name: "Edit trigger" }),
      ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
    });

    it("is named for the run's Trigger", () => {
      render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);

      expect(
        screen.getByRole("button", { name: "Actions for Nightly digest run" }),
      ).toBeInTheDocument();
    });

    it("offers the same items on a suppressed firing's row", async () => {
      render(
        <TriggerRunRow
          run={run({ status: "suppressed" })}
          orgId="org-1"
          workspaceId="ws-1"
        />,
      );
      await openDropdownMenu();

      expect(menuItems()).toEqual(["Edit trigger", "Copy run id"]);
    });

    it("adds View trigger's runs on the run's own page, with no View session", async () => {
      render(
        <TriggerRunRow
          run={run()}
          orgId="org-1"
          workspaceId="ws-1"
          linkToDetail={false}
        />,
      );
      await openDropdownMenu();

      expect(menuItems()).toEqual([
        "Edit trigger",
        "View trigger's runs",
        "Copy run id",
      ]);
      expect(
        screen.queryByRole("menuitem", { name: "View session" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("menuitem", { name: "View trigger's runs" }),
      ).toHaveAttribute(
        "href",
        "/org-1/workspace/ws-1/trigger-runs?triggerId=trigger-1",
      );
    });

    it.each(["pending", "suppressed"] as const)(
      "offers no View session for a %s run",
      async (status) => {
        render(
          <TriggerRunRow
            run={run({ status })}
            orgId="org-1"
            workspaceId="ws-1"
            linkToDetail={false}
          />,
        );
        await openDropdownMenu();

        expect(menuItems()).not.toContain("View session");
      },
    );

    it("does not open the run when the menu is opened or used", async () => {
      const onRowClick = vi.fn();
      render(
        // why: a wrapper's click stands in for the link's navigation
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div onClick={onRowClick}>
          <TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />
        </div>,
      );
      const trigger = screen.getByRole("button", {
        name: "Actions for Nightly digest run",
      });

      await openDropdownMenu();
      onRowClick.mockClear();
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy run id" }));
      expect(onRowClick).not.toHaveBeenCalled();

      const opening = createEvent.click(trigger);
      fireEvent(trigger, opening);
      expect(opening.defaultPrevented).toBe(true);
    });
  });

  it("shows the status under the Trigger name, before the start time, in the same column", () => {
    render(
      <TriggerRunRow
        run={run({
          startedAt: new Date(Date.now() - 120_000).toISOString(),
          completedAt: new Date(Date.now() - 30_000).toISOString(),
        })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    const name = screen.getByText("Nightly digest");
    const badge = screen.getByText("Success");
    const relative = screen.getByText(/ago$/);
    const column = screen.getByRole("group", {
      name: "Nightly digest run details",
    });
    expect(column).toContainElement(badge);
    expect(column).toContainElement(relative);
    expect(name.compareDocumentPosition(badge)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(badge.compareDocumentPosition(relative)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("labels a cancelled run Cancelled, without an error", () => {
    render(
      <TriggerRunRow
        run={run({ status: "cancelled", errorMessage: null })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });

  it("uses the success badge for a successful run", () => {
    render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);

    expect(screen.getByText("Success")).toHaveClass(
      "bg-success/10",
      "text-success-foreground",
    );
  });

  it("uses a neutral badge and icon for a suppressed firing", () => {
    render(
      <TriggerRunRow
        run={run({ status: "suppressed" })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    const badge = screen.getByText("Suppressed");
    expect(badge).toHaveClass("bg-secondary", "text-secondary-foreground");
    // why: the status icon is decorative, so no accessible query sees it
    // eslint-disable-next-line testing-library/no-node-access
    expect(badge.querySelector("svg")).not.toHaveClass("mr-1", "size-3");

    render(<StatusIcon status="suppressed" />);
    const icon = screen.getByRole("img", { name: "Suppressed" });
    // why: the icon is decorative, so no accessible query sees it
    // eslint-disable-next-line testing-library/no-node-access
    expect(icon.querySelector("svg")).toHaveClass("text-muted-foreground");
  });

  it("formats the elapsed time the way the run's timeline does", () => {
    render(
      <TriggerRunRow
        run={run({
          startedAt: new Date("2026-01-01T09:00:00Z").toISOString(),
          completedAt: new Date("2026-01-01T09:01:30Z").toISOString(),
        })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    expect(screen.getByText("Duration: 1m 30s")).toBeInTheDocument();
  });

  describe("tools the run went without (#1184)", () => {
    it("names each Tool set that loaded no tools, and why, on a successful run", () => {
      render(
        <TriggerRunRow
          run={run({
            unloadedToolSets: [
              { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
              { toolSetId: "gone", name: null, reason: "not_found" },
            ],
          })}
          orgId="org-1"
          workspaceId="ws-1"
        />,
      );

      expect(screen.getByText("Success")).toBeInTheDocument();
      expect(
        screen.getByText("'Jira' loaded no tools: unreachable"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("'gone' loaded no tools: not found"),
      ).toBeInTheDocument();
    });

    it("counts the tool calls that failed", () => {
      render(
        <TriggerRunRow
          run={run({ failedToolCalls: 2 })}
          orgId="org-1"
          workspaceId="ws-1"
        />,
      );

      expect(screen.getByText("2 tool calls failed")).toBeInTheDocument();
    });

    it("says one failed tool call in the singular", () => {
      render(
        <TriggerRunRow
          run={run({ failedToolCalls: 1 })}
          orgId="org-1"
          workspaceId="ws-1"
        />,
      );

      expect(screen.getByText("1 tool call failed")).toBeInTheDocument();
    });

    it("shows no warning for a clean run", () => {
      render(<TriggerRunRow run={run()} orgId="org-1" workspaceId="ws-1" />);

      expect(
        screen.queryByLabelText(RUN_WARNINGS_LABEL),
      ).not.toBeInTheDocument();
    });
  });
});

describe("TriggerRunRow fallback marker", () => {
  it("says which models a switched run fell between, beside the status", () => {
    const stats = {
      steps: 2,
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
      fallback: {
        from: { providerId: "p1", model: "gpt-5" },
        to: { providerId: "p2", model: "claude-sonnet-4-5" },
      },
    };

    render(
      <TriggerRunRow run={run({ stats })} orgId="org-1" workspaceId="ws-1" />,
    );

    expect(
      screen.getByText(
        "Fell back from gpt-5 to claude-sonnet-4-5 after the primary Provider failed.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Success")).toBeInTheDocument();
  });

  it("shows no fallback notice on a run that never switched", () => {
    render(
      <TriggerRunRow
        run={run({
          stats: { steps: 1, toolCalls: [], inputTokens: 1, outputTokens: 1 },
        })}
        orgId="org-1"
        workspaceId="ws-1"
      />,
    );

    expect(screen.queryByText(/Fell back from/)).not.toBeInTheDocument();
  });
});
