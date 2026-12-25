import { describe, it, expect, beforeEach } from "vitest";
import { mockDb, renderSql, resetMockDb } from "../test-utils.ts";
import { desc } from "drizzle-orm";
import { memoryDailySummary as memoryDailySummaryTable } from "../db/schema.ts";

import {
  retrieveRecentSummaries,
  formatSummariesForSystemPrompt,
  summaryCutoffForReference,
  resolveMemoryPin,
  MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS,
  MEMORY_SUMMARY_WINDOW_DAYS,
  type MemorySummary,
} from "./memory-retrieval.ts";

const makeSummary = (
  overrides: Partial<MemorySummary> = {},
): MemorySummary => ({
  summaryDate: "2026-04-29",
  summary: "User likes coffee.",
  ...overrides,
});

describe("retrieveRecentSummaries", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("reads only this user's summaries in this workspace, inside the window, newest first", async () => {
    const rows = [makeSummary()];
    mockDb.orderBy.mockResolvedValueOnce(rows);

    const result = await retrieveRecentSummaries(
      "u1",
      "ws-1",
      new Date("2026-05-03T12:00:00Z"),
    );

    expect(result).toBe(rows);
    expect(mockDb.select).toHaveBeenCalledWith({
      summaryDate: memoryDailySummaryTable.summaryDate,
      summary: memoryDailySummaryTable.summary,
    });
    expect(mockDb.from).toHaveBeenCalledWith(memoryDailySummaryTable);
    expect(renderSql(mockDb.where.mock.calls[0][0])).toEqual({
      sql:
        `("memory_daily_summary"."user_id" = $1 and ` +
        `"memory_daily_summary"."workspace_id" = $2 and ` +
        `"memory_daily_summary"."summary_date" >= $3)`,
      params: ["u1", "ws-1", "2026-05-01"],
    });
    expect(mockDb.orderBy).toHaveBeenCalledWith(
      desc(memoryDailySummaryTable.summaryDate),
    );
  });
});

describe("summaryCutoffForReference", () => {
  it("anchors the cutoff to the reference date, spanning the window back", () => {
    const ref = new Date("2026-05-03T12:00:00Z");
    expect(summaryCutoffForReference(ref, 2)).toBe("2026-05-01");
  });

  it("counts a forward reference crossing (the midnight drift that used to roll every Session)", () => {
    const ref = new Date("2026-05-03T23:59:59Z");
    const nextDay = new Date("2026-05-04T00:00:00Z");
    expect(summaryCutoffForReference(ref, 2)).toBe("2026-05-01");
    expect(summaryCutoffForReference(nextDay, 2)).toBe("2026-05-02");
  });

  it("spans MEMORY_SUMMARY_WINDOW_DAYS back for the window the code actually ships", () => {
    const ref = new Date("2026-05-03T12:00:00Z");
    expect(summaryCutoffForReference(ref, MEMORY_SUMMARY_WINDOW_DAYS)).toBe(
      "2026-05-01",
    );
  });
});

describe("resolveMemoryPin", () => {
  const now = new Date("2026-05-03T12:00:00Z");
  const minutesAgo = (minutes: number) =>
    new Date(now.getTime() - minutes * 60 * 1000);

  it("re-pins when there is no existing snapshot (new Session / pre-feature row)", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: null,
        lastTurnAt: now,
        runHeartbeatAt: now,
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("re-pins when there is no recorded previous turn to measure idleness", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt: null,
        runHeartbeatAt: now,
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("keeps the snapshot while the gap since the previous turn is within the horizon", () => {
    const lastTurnAt = new Date(
      now.getTime() - MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS + 1,
    );
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, block: "block" });
  });

  it("treats a pinned empty block as a valid pin, not an absent one", () => {
    const lastTurnAt = minutesAgo(1);
    expect(
      resolveMemoryPin({
        existingSnapshot: "",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, block: "" });
  });

  it("keeps the snapshot at exactly the horizon boundary", () => {
    const lastTurnAt = new Date(
      now.getTime() - MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS,
    );
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, block: "block" });
  });

  it("re-pins once the idle gap exceeds the horizon — by which point the cached prefix is provably gone", () => {
    const lastTurnAt = new Date(
      now.getTime() - MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS - 1,
    );
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("measures the idle gap from the last heartbeat, not the turn's start, so a long turn keeps its pin", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt: minutesAgo(66),
        runHeartbeatAt: minutesAgo(27),
        now,
      }),
    ).toEqual({ reuse: true, block: "block" });
  });

  it("re-pins once both the turn's start and its last heartbeat are past the horizon", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt: minutesAgo(66),
        runHeartbeatAt: minutesAgo(64),
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("keeps the pin when the heartbeat is the older of the two", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "block",
        lastTurnAt: minutesAgo(27),
        runHeartbeatAt: minutesAgo(66),
        now,
      }),
    ).toEqual({ reuse: true, block: "block" });
  });
});

describe("formatSummariesForSystemPrompt", () => {
  it("returns an empty string when there are no summaries", () => {
    expect(formatSummariesForSystemPrompt([])).toBe("");
  });

  it("returns an empty string when all summaries have blank content", () => {
    const summaries = [
      makeSummary({ summary: "" }),
      makeSummary({ summary: "   " }),
    ];
    expect(formatSummariesForSystemPrompt(summaries)).toBe("");
  });

  it("formats summaries with date headings", () => {
    const summaries = [
      makeSummary({ summaryDate: "2026-04-29", summary: "Likes coffee." }),
      makeSummary({ summaryDate: "2026-04-28", summary: "Has a cat." }),
    ];

    const out = formatSummariesForSystemPrompt(summaries);

    expect(out).toBe(
      [
        "Recent memory summaries from previous conversations:",
        "",
        "### 2026-04-29",
        "Likes coffee.",
        "",
        "### 2026-04-28",
        "Has a cat.",
      ].join("\n"),
    );
  });

  it("filters out blank summaries while keeping populated ones", () => {
    const summaries = [
      makeSummary({ summaryDate: "2026-04-29", summary: "" }),
      makeSummary({ summaryDate: "2026-04-28", summary: "Has a cat." }),
    ];

    const out = formatSummariesForSystemPrompt(summaries);

    expect(out).not.toContain("2026-04-29");
    expect(out).toContain("### 2026-04-28");
  });

  it("caps all pinned summaries together and reports the cut", () => {
    const out = formatSummariesForSystemPrompt(
      [
        makeSummary({ summary: "first memory".repeat(6) }),
        makeSummary({ summary: "SECOND_MEMORY" }),
      ],
      92,
    );

    expect(out.length).toBeLessThanOrEqual(92);
    expect(out).toMatch(/^\x60\x60\x60\n/);
    expect(out).toMatch(/\[truncated: Memory summaries; kept \d+ of /);
    expect(out).not.toContain("SECOND_MEMORY");
  });
});
