import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import {
  ContextMeter,
  ContextMeterEntrance,
  ContextWindowHint,
} from "./context-meter";

describe("ContextMeterEntrance", () => {
  const entrance = () => screen.queryByTestId("context-meter-entrance");
  const ANIMATES = /max-md:animate-/;

  it("shows a meter present on the first render without animating it", () => {
    render(<ContextMeterEntrance>meter</ContextMeterEntrance>);

    expect(entrance()).toHaveTextContent("meter");
    expect(entrance()).toHaveClass("shrink-0", "-mb-3", "sm:mb-0");
    expect(entrance()?.className).not.toMatch(ANIMATES);
  });

  it("animates a meter that becomes available without restarting on rerender", () => {
    const view = render(<ContextMeterEntrance>{null}</ContextMeterEntrance>);
    expect(entrance()).not.toBeInTheDocument();

    view.rerender(<ContextMeterEntrance>meter</ContextMeterEntrance>);
    const arrived = entrance();
    expect(arrived?.className).toMatch(ANIMATES);

    view.rerender(<ContextMeterEntrance>updated meter</ContextMeterEntrance>);
    expect(entrance()).toBe(arrived);
    expect(entrance()?.className).toMatch(ANIMATES);
  });
});

describe("ContextWindowHint", () => {
  it("explains the fallback text budget and points at Provider settings", () => {
    render(
      <ContextWindowHint href="/org1/workspace/ws1/settings/providers/p1" />,
    );

    expect(screen.getByText(/No Context window set/)).toBeInTheDocument();
    expect(
      screen.getByText(/Long Sessions use a text budget/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Provider settings/ }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings/providers/p1");
  });
});

describe("ContextMeter", () => {
  it("renders nothing when no Context window is declared", () => {
    render(<ContextMeter occupancy={42_000} />);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("renders nothing when occupancy is unknown", () => {
    for (const occupancy of [undefined, null]) {
      render(<ContextMeter occupancy={occupancy} contextWindow={128_000} />);
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    }
  });

  it("shows the percentage and both token figures", () => {
    render(<ContextMeter occupancy={42_000} contextWindow={128_000} />);

    expect(screen.getByText(/42K/)).toBeInTheDocument();
    expect(screen.getByText(/128K/)).toBeInTheDocument();
    expect(screen.getByText(/33%/)).toBeInTheDocument();
    // why: a progressbar's value is aria-valuenow, which toHaveValue can't read
    // eslint-disable-next-line jest-dom/prefer-to-have-value
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "33",
    );
  });

  it("clamps the bar and the percentage but not the figures when occupancy exceeds the window", () => {
    render(<ContextMeter occupancy={150_000} contextWindow={128_000} />);

    // eslint-disable-next-line jest-dom/prefer-to-have-value
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    expect(screen.getByText(/100%/)).toBeInTheDocument();
    expect(screen.queryByText(/117%/)).not.toBeInTheDocument();
    expect(screen.getByText(/150K/)).toBeInTheDocument();
    expect(screen.getByText(/128K/)).toBeInTheDocument();
  });

  // why: unit choice is formatTokens' business, and it is tested there
  it("writes both figures in units", () => {
    render(<ContextMeter occupancy={1_100} contextWindow={2_000_000} />);

    expect(screen.getByText(/1\.1K\/2M/)).toBeInTheDocument();
    expect(screen.queryByText(/1,100/)).not.toBeInTheDocument();
  });

  it("rounds a nearly-empty window to a percentage rather than hiding", () => {
    render(<ContextMeter occupancy={12} contextWindow={128_000} />);

    expect(screen.getByText(/0%/)).toBeInTheDocument();
    expect(screen.getByText(/12/)).toBeInTheDocument();
  });
});
