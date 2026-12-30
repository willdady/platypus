export const ARTIFACT_AGENT_SESSION_DEFAULT_WIDTH = 896;
export const ARTIFACT_AGENT_SESSION_MIN_WIDTH = 360;
export const ARTIFACT_PANEL_MIN_WIDTH = 400;

// why: key string stays so saved widths survive the rename
export const ARTIFACT_AGENT_SESSION_WIDTH_KEY =
  "platypus:chat:artifact-panel-width";

export type ArtifactPanelSplit = {
  agentSessionPercent: number;
  panelPercent: number;
  agentSessionMinPercent: number;
  panelMinPercent: number;
};

export const ARTIFACT_SPLIT_MIN_ROW_WIDTH =
  ARTIFACT_AGENT_SESSION_MIN_WIDTH + ARTIFACT_PANEL_MIN_WIDTH;

export function rowFitsSplit(rowWidth: number): boolean {
  return rowWidth >= ARTIFACT_SPLIT_MIN_ROW_WIDTH;
}

export function defaultAgentSessionWidth(rowWidth: number): number {
  if (rowWidth <= 0) return 0;
  return agentSessionWidthWithin(
    rowWidth,
    Math.min(
      ARTIFACT_AGENT_SESSION_DEFAULT_WIDTH,
      rowWidth - ARTIFACT_PANEL_MIN_WIDTH,
    ),
  );
}

export function artifactPanelSplit(
  rowWidth: number,
  agentSessionWidth?: number,
): ArtifactPanelSplit {
  if (rowWidth <= 0) {
    return {
      agentSessionPercent: 0,
      panelPercent: 0,
      agentSessionMinPercent: 0,
      panelMinPercent: 0,
    };
  }
  const width = agentSessionWidthWithin(
    rowWidth,
    agentSessionWidth ?? defaultAgentSessionWidth(rowWidth),
  );
  const panelWidth = rowWidth - width;
  const agentSessionPercent = percentOf(width, rowWidth);
  return {
    agentSessionPercent,
    panelPercent: Math.round((100 - agentSessionPercent) * 100) / 100,
    agentSessionMinPercent: percentOf(
      Math.min(ARTIFACT_AGENT_SESSION_MIN_WIDTH, width),
      rowWidth,
    ),
    panelMinPercent: percentOf(
      Math.min(ARTIFACT_PANEL_MIN_WIDTH, panelWidth),
      rowWidth,
    ),
  };
}

function agentSessionWidthWithin(rowWidth: number, preferred: number): number {
  const agentSessionMin = Math.min(ARTIFACT_AGENT_SESSION_MIN_WIDTH, rowWidth);
  const panelMin = Math.min(
    ARTIFACT_PANEL_MIN_WIDTH,
    Math.max(0, rowWidth - agentSessionMin),
  );
  const agentSessionMax = Math.max(agentSessionMin, rowWidth - panelMin);
  return Math.min(agentSessionMax, Math.max(agentSessionMin, preferred));
}

function percentOf(pixels: number, rowWidth: number): number {
  return Math.round((pixels / rowWidth) * 10000) / 100;
}

export function agentSessionWidthFromPercent(
  percent: number,
  rowWidth: number,
): number {
  return (percent / 100) * rowWidth;
}

export function agentSessionColumnClass(panelOpen: boolean): string {
  // why: below lg the panel floats over the Session, which must not reflow
  return panelOpen ? "w-full max-lg:max-w-4xl" : "w-full xl:w-4/5 max-w-4xl";
}

export function readStoredAgentSessionWidth(): number | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const stored = localStorage.getItem(ARTIFACT_AGENT_SESSION_WIDTH_KEY);
    if (stored === null) return null;
    const width = Number(stored);
    return Number.isFinite(width) && width > 0 ? width : null;
  } catch {
    return null;
  }
}

export function storeAgentSessionWidth(width: number): void {
  try {
    localStorage.setItem(
      ARTIFACT_AGENT_SESSION_WIDTH_KEY,
      String(Math.round(width)),
    );
  } catch {}
}

export function clearStoredAgentSessionWidth(): void {
  try {
    localStorage.removeItem(ARTIFACT_AGENT_SESSION_WIDTH_KEY);
  } catch {}
}
