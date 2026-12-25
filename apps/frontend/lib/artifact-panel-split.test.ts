import { describe, it, expect, beforeEach } from "vitest";
import {
  ARTIFACT_AGENT_SESSION_WIDTH_KEY,
  artifactPanelSplit,
  agentSessionColumnClass,
  agentSessionWidthFromPercent,
  clearStoredAgentSessionWidth,
  defaultAgentSessionWidth,
  readStoredAgentSessionWidth,
  rowFitsSplit,
  storeAgentSessionWidth,
} from "./artifact-panel-split";

describe("defaultAgentSessionWidth", () => {
  it("holds the AgentSession at its reading width on a wide row", () => {
    expect(defaultAgentSessionWidth(1440)).toBe(896);
    expect(defaultAgentSessionWidth(2560)).toBe(896);
  });

  it("leaves the panel its minimum when the row is narrower", () => {
    expect(defaultAgentSessionWidth(1024)).toBe(624);
  });

  it("never takes the AgentSession below its own minimum", () => {
    expect(defaultAgentSessionWidth(760)).toBe(360);
    expect(defaultAgentSessionWidth(700)).toBe(360);
  });

  it("has no width without a row to measure", () => {
    expect(defaultAgentSessionWidth(0)).toBe(0);
  });
});

describe("artifactPanelSplit", () => {
  it("converts the default split against the measured row", () => {
    expect(artifactPanelSplit(1440)).toEqual({
      agentSessionPercent: 62.22,
      panelPercent: 37.78,
      agentSessionMinPercent: 25,
      panelMinPercent: 27.78,
    });
  });

  it("always adds up to a whole row, minimums included", () => {
    for (const available of [100, 360, 600, 700, 760, 1024, 1440, 2560]) {
      const split = artifactPanelSplit(available);
      expect(split.agentSessionPercent + split.panelPercent).toBe(100);
      expect(
        split.agentSessionMinPercent + split.panelMinPercent,
      ).toBeLessThanOrEqual(100);
    }
  });

  it("clamps a remembered width to the minimums", () => {
    expect(artifactPanelSplit(1440, 200).agentSessionPercent).toBe(25);
    expect(artifactPanelSplit(1440, 2000).agentSessionPercent).toBe(72.22);
  });

  it("keeps the AgentSession at its minimum on a row too narrow for both", () => {
    const split = artifactPanelSplit(700, 500);
    expect(split.agentSessionPercent).toBe(51.43);
    expect(split.panelPercent).toBe(48.57);
    expect(split.agentSessionMinPercent).toBe(51.43);
    expect(split.panelMinPercent).toBe(48.57);
  });
});

describe("the remembered AgentSession width", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips the width it was given", () => {
    storeAgentSessionWidth(612.6);
    expect(readStoredAgentSessionWidth()).toBe(613);
    expect(localStorage.getItem(ARTIFACT_AGENT_SESSION_WIDTH_KEY)).toBe("613");
  });

  it("reads nothing from missing or unreadable storage", () => {
    expect(readStoredAgentSessionWidth()).toBeNull();
    localStorage.setItem(ARTIFACT_AGENT_SESSION_WIDTH_KEY, "wide");
    expect(readStoredAgentSessionWidth()).toBeNull();
    localStorage.setItem(ARTIFACT_AGENT_SESSION_WIDTH_KEY, "-20");
    expect(readStoredAgentSessionWidth()).toBeNull();
  });

  it("forgets the width when cleared", () => {
    storeAgentSessionWidth(700);
    clearStoredAgentSessionWidth();
    expect(readStoredAgentSessionWidth()).toBeNull();
  });
});

describe("rowFitsSplit", () => {
  it("needs room for both minimums", () => {
    expect(rowFitsSplit(759)).toBe(false);
    expect(rowFitsSplit(760)).toBe(true);
    expect(rowFitsSplit(1440)).toBe(true);
  });
});

describe("agentSessionWidthFromPercent", () => {
  it("turns a dragged split back into the AgentSession's pixels", () => {
    expect(agentSessionWidthFromPercent(50, 1440)).toBe(720);
    expect(agentSessionWidthFromPercent(62.22, 1136)).toBeCloseTo(706.82, 2);
  });
});

describe("agentSessionColumnClass", () => {
  it("keeps the centred reading measure while the panel is closed", () => {
    expect(agentSessionColumnClass(false)).toBe("w-full xl:w-4/5 max-w-4xl");
  });

  it("fills the column while the panel is open", () => {
    expect(agentSessionColumnClass(true)).toBe("w-full");
  });
});
