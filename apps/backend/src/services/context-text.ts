import { sliceWhole } from "@platypus/schemas";

const MAX_PREFERRED_BACKTICK_FENCE = 16;

export const fenceContextData = (
  text: string,
  preferBackticks = false,
): string => {
  let backticks = 2;
  let tildes = 2;
  for (const match of text.matchAll(/`+|~+/g)) {
    const run = match[0];
    if (run[0] === "`") backticks = Math.max(backticks, run.length);
    else tildes = Math.max(tildes, run.length);
  }
  const useBackticks =
    (preferBackticks && backticks < MAX_PREFERRED_BACKTICK_FENCE) ||
    backticks <= tildes;
  const fence = useBackticks
    ? "`".repeat(backticks + 1)
    : "~".repeat(tildes + 1);
  return `${fence}\n${text}\n${fence}`;
};

export const maxFittingCount = (
  max: number,
  fits: (count: number) => boolean,
): number => {
  let low = 0;
  let high = Math.max(0, max);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
};

export const fitBoundedPrefix = (
  text: string,
  maxChars: number,
  render: (kept: string) => string,
): string => {
  const count = maxFittingCount(
    Math.min(text.length, maxChars),
    (mid) => render(sliceWhole(text, mid)).length <= maxChars,
  );
  return sliceWhole(text, count);
};

export type CappedContextText = {
  text: string;
  rawText: string;
  keptChars: number;
  originalChars: number;
  truncated: boolean;
};

export const capContextTextResult = (
  value: string | CappedContextText,
  maxChars: number,
  label: string,
  options?: { forceFence?: boolean },
): CappedContextText => {
  const source =
    typeof value === "string"
      ? {
          text: value,
          rawText: value,
          keptChars: value.length,
          originalChars: value.length,
          truncated: false,
        }
      : value;
  const { rawText, originalChars, truncated } = source;
  if (maxChars <= 0) {
    return {
      text: "",
      rawText: "",
      keptChars: 0,
      originalChars,
      truncated: originalChars > 0,
    };
  }
  if (!options?.forceFence && source.text.length <= maxChars) {
    return source;
  }
  if (options?.forceFence && !truncated) {
    const fenced = fenceContextData(rawText);
    if (fenced.length <= maxChars) {
      return {
        text: fenced,
        rawText,
        keptChars: rawText.length,
        originalChars,
        truncated: false,
      };
    }
  }
  const formatCapped = (kept: string): string =>
    `${fenceContextData(kept)}\n\n[truncated: ${label}; kept ${kept.length} of ${originalChars} characters]`;

  if (formatCapped("").length > maxChars) {
    return {
      text: sliceWhole(
        `[truncated: ${label}; kept 0 of ${originalChars} characters]`,
        maxChars,
      ),
      rawText: "",
      keptChars: 0,
      originalChars,
      truncated: true,
    };
  }

  const kept = fitBoundedPrefix(rawText, maxChars, formatCapped);
  return {
    text: formatCapped(kept),
    rawText: kept,
    keptChars: kept.length,
    originalChars,
    truncated: true,
  };
};

export const capContextText = (
  value: string | CappedContextText,
  maxChars: number,
  label: string,
  options?: { forceFence?: boolean },
): string => capContextTextResult(value, maxChars, label, options).text;

// why: allow roughly four full-budget contributions before clearing or summarising when no Context window is declared (ADR-0018 / ADR-0041)
const FALLBACK_CONTEXT_BUDGET_MULTIPLIER = 4;

export const fallbackContextBudgetChars = (textBudgetChars: number): number =>
  textBudgetChars * FALLBACK_CONTEXT_BUDGET_MULTIPLIER;

export const contextTextSize = (value: unknown): number => {
  const json: string | undefined = JSON.stringify(
    value,
    (_key, part: unknown) => {
      if (typeof part !== "object" || part === null || !("type" in part))
        return part;
      if (
        part.type === "file" &&
        "data" in part &&
        part.data &&
        typeof part.data === "object" &&
        "type" in part.data &&
        part.data.type === "text"
      )
        return part;
      if (
        part.type === "file" ||
        part.type === "image" ||
        part.type === "file-data"
      ) {
        return { type: part.type };
      }
      return part;
    },
  );
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for undefined, functions, or symbols, though typed string
  return json === undefined ? 0 : json.length;
};
