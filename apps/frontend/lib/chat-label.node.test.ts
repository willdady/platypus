import { describe, expect, it } from "vitest";
import { formatDate } from "./format-date";
import { chatLabel } from "./chat-label";

const CREATED_AT = new Date("2026-03-03T21:00:00.000Z");

describe("chatLabel", () => {
  it("formats the date in the viewer's time zone and locale", () => {
    const chat = {
      label: "2026-03-03 · First line",
      createdAt: CREATED_AT.toISOString(),
    };

    const sydney = chatLabel(chat, "en-AU", {
      timeZone: "Australia/Sydney",
    });
    const utc = chatLabel(chat, "en-AU", { timeZone: "UTC" });

    expect(sydney).toBe(
      `${formatDate(CREATED_AT, "en-AU", { timeZone: "Australia/Sydney" })} · First line`,
    );
    expect(utc).toBe(
      `${formatDate(CREATED_AT, "en-AU", { timeZone: "UTC" })} · First line`,
    );
    expect(sydney).not.toBe(utc);
  });

  it("keeps a Trigger run's label, name and UTC time unchanged", () => {
    expect(
      chatLabel(
        {
          label: "Nightly digest · 2026-03-03 21:00 UTC",
          createdAt: CREATED_AT,
        },
        "en-AU",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Nightly digest · 2026-03-03 21:00 UTC");
  });

  it("leaves an unparseable date's label alone", () => {
    expect(
      chatLabel({ label: "2026-03-03 · First line", createdAt: "not a date" }),
    ).toBe("2026-03-03 · First line");
  });
});
