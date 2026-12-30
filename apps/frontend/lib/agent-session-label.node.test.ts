import { describe, expect, it } from "vitest";
import { formatDate } from "./format-date";
import {
  agentSessionLabel,
  groupAgentSessionsByDate,
} from "./agent-session-label";

const CREATED_AT = new Date("2026-03-03T21:00:00.000Z");

describe("agentSessionLabel", () => {
  it("formats the date in the viewer's time zone and locale", () => {
    const agentSession = {
      labelText: "First line",
      createdAt: CREATED_AT.toISOString(),
    };

    const sydney = agentSessionLabel(agentSession, "en-AU", {
      timeZone: "Australia/Sydney",
    });
    const utc = agentSessionLabel(agentSession, "en-AU", { timeZone: "UTC" });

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
      agentSessionLabel(
        {
          label: "Nightly digest · 2026-03-03 21:00 UTC",
          createdAt: CREATED_AT,
        },
        "en-AU",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Nightly digest · 2026-03-03 21:00 UTC");
  });

  it("formats a Trigger run row from its Trigger name and last-active date", () => {
    expect(
      agentSessionLabel(
        {
          triggerName: "Nightly digest",
          createdAt: CREATED_AT,
          lastActiveAt: "2026-04-05T12:00:00.000Z",
        },
        "en-AU",
        { timeZone: "UTC" },
      ),
    ).toBe(
      `${formatDate(new Date("2026-04-05T12:00:00.000Z"), "en-AU", { timeZone: "UTC" })} · Nightly digest`,
    );
  });

  it("prefers the last-active date to the creation date", () => {
    const lastActiveAt = new Date("2026-04-05T12:00:00.000Z");
    expect(
      agentSessionLabel(
        {
          labelText: "photo.png",
          createdAt: CREATED_AT.toISOString(),
          lastActiveAt: lastActiveAt.toISOString(),
        },
        "en-AU",
        { timeZone: "UTC" },
      ),
    ).toBe(
      `${formatDate(lastActiveAt, "en-AU", { timeZone: "UTC" })} · photo.png`,
    );
  });

  it("returns just the text when the date is unparseable", () => {
    expect(
      agentSessionLabel({ labelText: "First line", createdAt: "not a date" }),
    ).toBe("First line");
  });
});

describe("groupAgentSessionsByDate", () => {
  it("groups by last-active day in the viewer's time zone, keeping order", () => {
    const a = { createdAt: CREATED_AT, lastActiveAt: "2026-03-04T01:00:00Z" };
    const b = { createdAt: CREATED_AT };
    const c = { createdAt: "2026-03-03T01:00:00Z", lastActiveAt: null };
    const grouped = (timeZone: string) => [
      ...groupAgentSessionsByDate([a, b, c], "en-AU", { timeZone }).values(),
    ];

    expect(grouped("UTC")).toEqual([[a], [b, c]]);
    expect(grouped("Australia/Sydney")).toEqual([[a, b], [c]]);
  });
});
