import { describe, it, expect } from "vitest";
import {
  MEMORY_BLOCK_PREAMBLE,
  MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS,
  parseMemorySnapshot,
  renderMemorySnapshot,
  resolveMemoryPin,
  serializeMemorySnapshot,
  type MemorySnapshot,
} from "./memory-retrieval.ts";

const makeSnapshot = (
  overrides: Partial<MemorySnapshot> = {},
): MemorySnapshot => ({
  facts: [{ id: "fact-1", text: "Likes coffee." }],
  recaps: [
    {
      agentSessionId: "session-2",
      date: "2026-04-29",
      text: "Planned the Lisbon trip.",
    },
    {
      agentSessionId: "session-1",
      date: "2026-04-28",
      text: "Talked about invoices.",
    },
  ],
  ...overrides,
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
        existingSnapshot: "snapshot",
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
        existingSnapshot: "snapshot",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, snapshot: "snapshot" });
  });

  it("treats a pinned empty snapshot as a valid pin, not an absent one", () => {
    const lastTurnAt = minutesAgo(1);
    expect(
      resolveMemoryPin({
        existingSnapshot: "",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, snapshot: "" });
  });

  it("keeps the snapshot at exactly the horizon boundary", () => {
    const lastTurnAt = new Date(
      now.getTime() - MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS,
    );
    expect(
      resolveMemoryPin({
        existingSnapshot: "snapshot",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: true, snapshot: "snapshot" });
  });

  it("re-pins once the idle gap exceeds the horizon — by which point the cached prefix is provably gone", () => {
    const lastTurnAt = new Date(
      now.getTime() - MEMORY_SNAPSHOT_RE_PIN_HORIZON_MS - 1,
    );
    expect(
      resolveMemoryPin({
        existingSnapshot: "snapshot",
        lastTurnAt,
        runHeartbeatAt: lastTurnAt,
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("measures the idle gap from the last heartbeat, not the turn's start, so a long turn keeps its pin", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "snapshot",
        lastTurnAt: minutesAgo(66),
        runHeartbeatAt: minutesAgo(27),
        now,
      }),
    ).toEqual({ reuse: true, snapshot: "snapshot" });
  });

  it("re-pins once both the turn's start and its last heartbeat are past the horizon", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "snapshot",
        lastTurnAt: minutesAgo(66),
        runHeartbeatAt: minutesAgo(64),
        now,
      }),
    ).toEqual({ reuse: false });
  });

  it("keeps the pin when the heartbeat is the older of the two", () => {
    expect(
      resolveMemoryPin({
        existingSnapshot: "snapshot",
        lastTurnAt: minutesAgo(27),
        runHeartbeatAt: minutesAgo(66),
        now,
      }),
    ).toEqual({ reuse: true, snapshot: "snapshot" });
  });
});

describe("snapshot serialization", () => {
  it("round-trips facts and recaps through JSON", () => {
    const snapshot = makeSnapshot();
    expect(parseMemorySnapshot(serializeMemorySnapshot(snapshot))).toEqual(
      snapshot,
    );
  });

  it.each([
    null,
    undefined,
    "",
    "not json",
    "{}",
    '{"facts":[],"recaps":[{}]}',
  ])("treats %s as no snapshot", (raw) => {
    expect(parseMemorySnapshot(raw)).toBeNull();
  });
});

describe("renderMemorySnapshot", () => {
  it("returns an empty string when there are no facts and no recaps", () => {
    expect(renderMemorySnapshot({ facts: [], recaps: [] })).toBe("");
  });

  it("ignores blank facts and recaps", () => {
    expect(
      renderMemorySnapshot({
        facts: [{ id: "f", text: "   " }],
        recaps: [{ agentSessionId: "s", date: "2026-04-29", text: "" }],
      }),
    ).toBe("");
  });

  it("renders the preamble, facts and recaps in order", () => {
    const out = renderMemorySnapshot(makeSnapshot());
    expect(out).toBe(
      [
        MEMORY_BLOCK_PREAMBLE,
        "",
        "User facts:",
        "- [fact-1] Likes coffee.",
        "",
        "Recaps of your recent Sessions with the user:",
        "",
        "### 2026-04-29 (session-2)",
        "Planned the Lisbon trip.",
        "",
        "### 2026-04-28 (session-1)",
        "Talked about invoices.",
      ].join("\n"),
    );
  });

  it("omits the facts heading when there are no facts", () => {
    const out = renderMemorySnapshot({
      facts: [],
      recaps: makeSnapshot().recaps,
    });
    expect(out).not.toContain("User facts:");
    expect(out).toContain("Recaps of your recent Sessions with the user:");
  });

  it("omits the recaps heading when there are no recaps", () => {
    const out = renderMemorySnapshot({
      facts: makeSnapshot().facts,
      recaps: [],
    });
    expect(out).toContain("User facts:");
    expect(out).not.toContain("Recaps of your recent Sessions with the user:");
  });

  it("returns the same bytes for the same snapshot and budget", () => {
    const snapshot = makeSnapshot();
    expect(renderMemorySnapshot(snapshot, 5000)).toBe(
      renderMemorySnapshot(snapshot, 5000),
    );
  });

  it("keeps facts and the newest recaps that fit, dropping older recaps whole", () => {
    const snapshot = makeSnapshot({
      recaps: [
        { agentSessionId: "newest", date: "2026-04-29", text: "NEWEST_RECAP" },
        { agentSessionId: "older", date: "2026-04-28", text: "OLDER_RECAP" },
        { agentSessionId: "oldest", date: "2026-04-27", text: "OLDEST_RECAP" },
      ],
    });
    const keptTwo = renderMemorySnapshot({
      ...snapshot,
      recaps: snapshot.recaps.slice(0, 2),
    });
    const budget = keptTwo.length + "\n\nLeft out: 0 facts and 1 recap.".length;

    const out = renderMemorySnapshot(snapshot, budget);
    expect(out.length).toBeLessThanOrEqual(budget);
    expect(out).toContain("NEWEST_RECAP");
    expect(out).toContain("OLDER_RECAP");
    expect(out).not.toContain("OLDEST_RECAP");
    expect(out).toContain("Left out: 0 facts and 1 recap.");
  });

  it("adds facts before recaps and stops at the first item that does not fit", () => {
    const snapshot: MemorySnapshot = {
      facts: [
        { id: "f1", text: "FIRST_FACT" },
        { id: "f2", text: "SECOND_FACT" },
        { id: "f3", text: "THIRD_FACT" },
      ],
      recaps: [
        { agentSessionId: "s1", date: "2026-04-29", text: "ONLY_RECAP" },
      ],
    };
    const twoFacts = renderMemorySnapshot({
      facts: snapshot.facts.slice(0, 2),
      recaps: [],
    });
    const budget = twoFacts.length + "\n\nLeft out: 1 fact and 1 recap.".length;

    const out = renderMemorySnapshot(snapshot, budget);
    expect(out.length).toBeLessThanOrEqual(budget);
    expect(out).toContain("FIRST_FACT");
    expect(out).toContain("SECOND_FACT");
    expect(out).not.toContain("THIRD_FACT");
    expect(out).not.toContain("ONLY_RECAP");
    expect(out).toContain("Left out: 1 fact and 1 recap.");
  });

  it("never cuts a fact or a recap in half", () => {
    const fact = "F".repeat(120);
    const recap = "R".repeat(120);
    const snapshot: MemorySnapshot = {
      facts: [{ id: "f1", text: fact }],
      recaps: [{ agentSessionId: "s1", date: "2026-04-29", text: recap }],
    };
    for (const maxChars of [10, 80, 150, 220, 300]) {
      const out = renderMemorySnapshot(snapshot, maxChars);
      expect(out.length).toBeLessThanOrEqual(maxChars);
      if (out.includes("F")) {
        expect(out).toContain(fact);
      } else {
        expect(out).not.toContain("FFF");
      }
      if (out.includes("R")) {
        expect(out).toContain(recap);
      } else {
        expect(out).not.toContain("RRR");
      }
    }
  });

  it("returns nothing when the budget is too small for the block", () => {
    expect(renderMemorySnapshot(makeSnapshot(), 5)).toBe("");
  });
});
