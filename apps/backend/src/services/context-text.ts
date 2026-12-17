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

export const fitBoundedPrefix = (
  text: string,
  maxChars: number,
  render: (kept: string) => string,
): string => {
  let low = 0;
  let high = Math.min(text.length, maxChars);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (render(sliceWhole(text, mid)).length <= maxChars) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return sliceWhole(text, low);
};

const cappedData =
  /^(`{3,}|~{3,})\n([\s\S]*)\n\1\n\n\[truncated: ([^\]\n]{1,64}); kept \d{1,15} of (\d{1,15}) characters\]$/;

export const capContextText = (
  value: string,
  maxChars: number,
  label: string,
  options?: { forceFence?: boolean },
): string => {
  if (maxChars <= 0) return "";
  if (!options?.forceFence && value.length <= maxChars) return value;
  const parsed = cappedData.exec(value);
  const previous =
    parsed?.[1] &&
    parsed[2] !== undefined &&
    parsed[1].length <= parsed[2].length + 3
      ? parsed
      : null;
  const text = previous?.[2] ?? value;
  const originalLength = previous?.[4] ?? text.length;
  if (options?.forceFence && !previous) {
    const fenced = fenceContextData(text);
    if (fenced.length <= maxChars) return fenced;
  }
  const formatCapped = (kept: string): string =>
    `${fenceContextData(kept)}\n\n[truncated: ${label}; kept ${kept.length} of ${originalLength} characters]`;

  if (formatCapped("").length > maxChars) {
    return sliceWhole(
      `[truncated: ${label}; kept 0 of ${originalLength} characters]`,
      maxChars,
    );
  }

  return formatCapped(fitBoundedPrefix(text, maxChars, formatCapped));
};

export const fallbackContextBudgetChars = (textBudgetChars: number): number =>
  textBudgetChars * 4;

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
