type DateInput = Date | string | number;

export type DateFormatOptions = { timeZone?: string };

// why: Intl, not a formatting dependency — the viewer's own locale is the point
export function formatDate(
  value: DateInput,
  locale?: string,
  options?: DateFormatOptions,
): string {
  return new Date(value).toLocaleDateString(locale, {
    dateStyle: "medium",
    ...options,
  });
}

export function formatDateTime(
  value: DateInput,
  locale?: string,
  options?: DateFormatOptions,
): string {
  return new Date(value).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    ...options,
  });
}
