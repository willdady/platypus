import type { MermaidConfig } from "@streamdown/mermaid";

// why: Mermaid parses hex only, so these copy the app/globals.css tokens as rendered
const INK = "#070a0b";

// why: green, then the chart tokens; the last seven are lighter steps, for diagrams with more parts
const CATEGORIES = [
  "#00c7a9",
  "#00a0f0",
  "#ff5c75",
  "#fa7c20",
  "#8a9fff",
  "#8fe3d2",
  "#9ad6fb",
  "#ffb3bd",
  "#fdc79f",
  "#c5cfff",
  "#e3c04b",
  "#a9b4b8",
];

function numbered(prefix: string, values: string[], from = 0) {
  return Object.fromEntries(
    values.map((value, i) => [`${prefix}${i + from}`, value]),
  );
}

function platypusTheme(colors: {
  dark: boolean;
  background: string;
  text: string;
  box: string;
  panel: string;
  panelBorder: string;
  green: string;
  onGreen: string;
  note: string;
  active: string;
  critical: string;
}): MermaidConfig {
  const { background, text, box, panel, panelBorder, green, note } = colors;
  const inks = CATEGORIES.map(() => INK);
  return {
    theme: "base",
    // why: no variable of their own — a timeline's axis, and a journey's labels on category colours
    themeCSS: `
      .lineWrapper line { stroke: ${text} !important; }
      .journey-section .label, .task .label { color: ${INK}; }
    `,
    themeVariables: {
      darkMode: colors.dark,
      background,
      primaryColor: box,
      primaryTextColor: text,
      primaryBorderColor: green,
      secondaryColor: panel,
      secondaryTextColor: text,
      secondaryBorderColor: panelBorder,
      tertiaryColor: panel,
      tertiaryTextColor: text,
      tertiaryBorderColor: panelBorder,
      textColor: text,
      lineColor: green,
      arrowheadColor: green,
      edgeLabelBackground: background,
      relationLabelBackground: background,
      noteBkgColor: note,
      noteTextColor: text,
      noteBorderColor: green,

      signalColor: green,
      signalTextColor: text,
      sequenceNumberColor: colors.onGreen,
      activationBkgColor: note,
      activationBorderColor: green,

      rowOdd: box,
      rowEven: panel,

      sectionBkgColor: panel,
      sectionBkgColor2: panel,
      altSectionBkgColor: background,
      gridColor: panelBorder,
      taskBkgColor: note,
      taskBorderColor: green,
      activeTaskBkgColor: colors.active,
      activeTaskBorderColor: green,
      doneTaskBkgColor: panelBorder,
      doneTaskBorderColor: panelBorder,
      critBkgColor: colors.critical,
      critBorderColor: CATEGORIES[2],
      todayLineColor: CATEGORIES[2],
      taskTextClickableColor: green,

      ...numbered("cScale", CATEGORIES),
      ...numbered("cScaleLabel", inks),
      ...numbered(
        "cScaleInv",
        CATEGORIES.map(() => text),
      ),
      ...numbered("pie", CATEGORIES, 1),
      pieSectionTextColor: INK,
      pieStrokeColor: background,
      pieOuterStrokeColor: background,
      pieOpacity: "1",
      ...numbered("git", CATEGORIES.slice(0, 8)),
      ...numbered("gitInv", inks.slice(0, 8)),
      ...numbered("gitBranchLabel", inks.slice(0, 8)),
      ...numbered("fillType", CATEGORIES.slice(0, 8)),
      // why: Mermaid replaces this object whole, so a partial one loses the rest
      xyChart: {
        backgroundColor: background,
        titleColor: text,
        dataLabelColor: text,
        legendTextColor: text,
        xAxisTitleColor: text,
        xAxisLabelColor: text,
        xAxisTickColor: text,
        xAxisLineColor: text,
        yAxisTitleColor: text,
        yAxisLabelColor: text,
        yAxisTickColor: text,
        yAxisLineColor: text,
        plotColorPalette: CATEGORIES.join(","),
      },
      quadrantPointFill: green,
      archEdgeColor: green,
      archEdgeArrowColor: green,
      archGroupBorderColor: panelBorder,
    },
  };
}

export const lightMermaidTheme = platypusTheme({
  dark: false,
  background: "#ffffff",
  text: INK,
  box: "#f8f8f8",
  panel: "#f1f3f3",
  panelBorder: "#cdd4d4",
  green: "#008465",
  onGreen: "#ffffff",
  note: "#e1f8f2",
  active: "#00c7a9",
  critical: "#ff5c75",
});

const DARK_BACKGROUND = "#141617";
const DARK_TEXT = "#fafafa";

// why: a downloaded diagram has no page behind it to supply these
export const DARK_ROOT_STYLE = `background-color:${DARK_BACKGROUND};color:${DARK_TEXT}`;

export const darkMermaidTheme = platypusTheme({
  dark: true,
  background: DARK_BACKGROUND,
  text: DARK_TEXT,
  box: "#202223",
  panel: "#1a1c1d",
  panelBorder: "#4a4f51",
  green: "#00c7a9",
  onGreen: INK,
  note: "#143a34",
  active: "#0a7264",
  critical: "#b02a45",
});

// why: a stock theme keeps its own box colours, so our text colours could vanish on them
export function namesStockTheme(source: string): boolean {
  return /\btheme["']?\s*:\s*["']?(default|dark|forest|neutral)\b/.test(source);
}
