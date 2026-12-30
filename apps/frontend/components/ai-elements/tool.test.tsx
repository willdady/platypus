import { describe, it, expect } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import {
  ArrowRightLeftIcon,
  ClockIcon,
  FingerprintIcon,
  GlobeIcon,
  BotIcon,
  BrainIcon,
} from "lucide-react";
import {
  getToolIcon,
  humanizeToolType,
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "./tool";

describe("humanizeToolType", () => {
  it.each([
    ["tool-getBoardState", "Get board state"],
    ["tool-web_search", "Web search"],
    ["tool-read_url", "Read url"],
    ["tool-fsRead", "Fs read"],
    ["tool-github__create_issue", "Github create issue"],
    ["web_search", "Web search"],
  ])("renders %s as %s", (type, expected) => {
    expect(humanizeToolType(type)).toBe(expected);
  });

  it("gives both past Session tools readable names and the Brain icon", () => {
    expect(humanizeToolType("tool-searchPastSessions")).toBe(
      "Search past sessions",
    );
    expect(humanizeToolType("tool-readPastSession")).toBe("Read past session");
    expect(getToolIcon("tool-searchPastSessions")).toBe(BrainIcon);
    expect(getToolIcon("tool-readPastSession")).toBe(BrainIcon);
  });

  it("gives both User fact tools readable names and the Brain icon", () => {
    expect(humanizeToolType("tool-rememberFact")).toBe("Remember fact");
    expect(humanizeToolType("tool-forgetFact")).toBe("Forget fact");
    expect(getToolIcon("tool-rememberFact")).toBe(BrainIcon);
    expect(getToolIcon("tool-forgetFact")).toBe(BrainIcon);
  });

  it("gives both delegated task tools readable names and the Bot icon", () => {
    expect(humanizeToolType("tool-listDelegatedTasks")).toBe(
      "List delegated tasks",
    );
    expect(humanizeToolType("tool-readDelegatedTask")).toBe(
      "Read delegated task",
    );
    expect(getToolIcon("tool-listDelegatedTasks")).toBe(BotIcon);
    expect(getToolIcon("tool-readDelegatedTask")).toBe(BotIcon);
  });

  it("gives Google's native web search the same Globe icon as web search", () => {
    expect(getToolIcon("tool-google_search")).toBe(GlobeIcon);
  });

  it.each([
    ["tool-getCurrentTime", ClockIcon],
    ["tool-convertTimezone", ClockIcon],
    ["tool-generateUuid", FingerprintIcon],
    ["tool-generateNanoId", FingerprintIcon],
    ["tool-convertTemperature", ArrowRightLeftIcon],
    ["tool-convertDistance", ArrowRightLeftIcon],
    ["tool-convertWeight", ArrowRightLeftIcon],
    ["tool-convertVolume", ArrowRightLeftIcon],
  ])(
    "keeps rendering a removed Tool set's stored %s call with its icon",
    (type, icon) => {
      expect(getToolIcon(type)).toBe(icon);
    },
  );
});

describe("Tool disclosure", () => {
  const renderTool = (
    props: Partial<ComponentProps<typeof ToolHeader>> = {},
    children: ReactNode = <div>Body</div>,
  ) =>
    render(
      <Tool data-testid="tool-row">
        <ToolHeader type="tool-getCard" state="output-available" {...props} />
        <ToolContent>{children}</ToolContent>
      </Tool>,
    );

  it("is collapsed until clicked, then opens", () => {
    renderTool();
    const trigger = screen.getByRole("button", { name: /Get card/ });

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Body")).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Body")).toBeInTheDocument();
  });

  it("stays collapsed when the call moves from running to completed", () => {
    const { rerender } = render(
      <Tool>
        <ToolHeader type="tool-getCard" state="input-available" />
        <ToolContent>Body</ToolContent>
      </Tool>,
    );
    rerender(
      <Tool>
        <ToolHeader type="tool-getCard" state="output-available" />
        <ToolContent>Body</ToolContent>
      </Tool>,
    );

    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it.each([
    ["input-streaming", "Pending"],
    ["input-available", "Running"],
    ["output-available", "Completed"],
    ["output-error", "Error"],
    ["approval-requested", "Approval requested"],
    ["approval-responded", "Approval responded"],
    ["output-denied", "Denied"],
  ] as const)("labels state %s as %s", (state, label) => {
    renderTool({ state });
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("draws no border around the row", () => {
    renderTool();
    expect(screen.getByTestId("tool-row").className).not.toMatch(/\bborder\b/);
  });

  it("truncates a long name and keeps the full name on the element", () => {
    const name = "cloudflare_agent_sandbox__execute_javascript_in_worker";
    renderTool({ title: name });

    const label = screen.getByText(name);
    expect(label).toHaveClass("truncate");
    expect(label).toHaveAttribute("title", name);
    expect(screen.getByRole("button")).toHaveClass("min-w-0");
  });

  it("keeps a nested disclosure's chevron independent of its parent", () => {
    renderTool(
      { title: "Outer" },
      <Tool>
        <ToolHeader
          title="Inner"
          type="tool-getCard"
          state="output-available"
        />
        <ToolContent>Inner body</ToolContent>
      </Tool>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Outer/ }));

    const outer = screen.getByRole("button", { name: /Outer/ });
    const inner = screen.getByRole("button", { name: /Inner/ });
    const outerChevron = within(outer).getByTestId("tool-chevron");
    const innerChevron = within(inner).getByTestId("tool-chevron");
    expect(inner).toHaveAttribute("aria-expanded", "false");
    expect(outerChevron).toHaveClass("rotate-180");
    expect(innerChevron).not.toHaveClass("rotate-180");

    fireEvent.click(inner);

    expect(inner).toHaveAttribute("aria-expanded", "true");
    expect(within(inner).getByTestId("tool-chevron")).toHaveClass("rotate-180");
    expect(screen.getByText("Inner body")).toBeInTheDocument();
  });
});

describe("Tool parameter and result panels", () => {
  const longUrl = `https://example.com/${"x".repeat(400)}`;

  it("pretty-prints the input as scrollable JSON", () => {
    render(<ToolInput input={{ url: longUrl }} />);
    const panel = screen.getByRole("group", { name: "Parameters" });
    const pre = within(panel).getByText(/"url"/);

    expect(pre).toHaveTextContent(`"url": "${longUrl}"`);
    expect(pre).toHaveClass("overflow-auto");
    expect(panel).not.toHaveClass("overflow-hidden");
  });

  it("pretty-prints an object result as scrollable JSON", () => {
    render(<ToolOutput output={{ url: longUrl }} errorText={undefined} />);
    const panel = screen.getByRole("group", { name: "Result" });
    const pre = within(panel).getByText(/"url"/);

    expect(pre).toHaveTextContent(`"url": "${longUrl}"`);
    expect(pre).toHaveClass("overflow-auto");
  });

  it("draws Parameters and Result in the same colour", () => {
    render(
      <Tool defaultOpen>
        <ToolHeader type="tool-getCard" state="output-available" />
        <ToolContent>
          <ToolInput input={{ id: "card-1" }} />
          <ToolOutput output={{ id: "card-1" }} errorText={undefined} />
        </ToolContent>
      </Tool>,
    );

    const parameters = within(
      screen.getByRole("group", { name: "Parameters" }),
    ).getByText(/"id"/);
    const result = within(
      screen.getByRole("group", { name: "Result" }),
    ).getByText(/"id"/);

    expect(parameters).toHaveClass("text-foreground");
    expect(result).toHaveClass("text-foreground");
  });

  it("pads the error result like Parameters and Result", () => {
    render(<ToolOutput output={undefined} errorText="Tool failed" />);

    expect(screen.getByText("Tool failed")).toHaveClass("p-4");
  });
});
