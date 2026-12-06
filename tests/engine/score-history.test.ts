import { describe, expect, test } from "bun:test";
import {
  summarizeScoreTrend,
  scoreDeltas,
  scoreStreak,
  sparkline,
  sortSnapshotsAsc,
  directionBand,
  DIRECTION_BAND_PTS,
  type ScoreSnapshot,
} from "../../src/lib/engine/score-history";

function snap(partial: Partial<ScoreSnapshot> & Pick<ScoreSnapshot, "dateKey">): ScoreSnapshot {
  return {
    ticker: "RELIANCE",
    iiScore: 70,
    qualityScore: null,
    compounderScore: null,
    verdict: null,
    ...partial,
  };
}

describe("summarizeScoreTrend — the headline trend", () => {
  test("no snapshots → UNKNOWN with the honest why", () => {
    const r = summarizeScoreTrend([]);
    expect(r.direction).toBe("UNKNOWN");
    expect(r.deltaIi).toBeNull();
    expect(r.why).toContain("No score snapshots");
  });
  test("a single snapshot → UNKNOWN (a trend needs two dated points)", () => {
    const r = summarizeScoreTrend([snap({ dateKey: "2026-03-29", iiScore: 70 })]);
    expect(r.direction).toBe("UNKNOWN");
    expect(r.why).toContain("one snapshot");
  });
  test("Δ ≥ +3 → UP", () => {
    const r = summarizeScoreTrend([
      snap({ dateKey: "2026-03-28", iiScore: 70 }),
      snap({ dateKey: "2026-03-29", iiScore: 73 }),
      snap({ dateKey: "2026-03-30", iiScore: 75 }),
    ]);
    expect(r.direction).toBe("UP");
    expect(r.deltaIi).toBe(5);
    expect(r.why).toContain("70 → 75");
    expect(r.why).toContain("2026-03-28");
    expect(r.why).toContain("2026-03-30");
  });
  test("Δ ≤ −3 → DOWN", () => {
    const r = summarizeScoreTrend([
      snap({ dateKey: "2026-03-29", iiScore: 75 }),
      snap({ dateKey: "2026-03-30", iiScore: 70 }),
    ]);
    expect(r.direction).toBe("DOWN");
    expect(r.deltaIi).toBe(-5);
  });
  test("|Δ| < 3 → FLAT (we measured no meaningful change)", () => {
    const r = summarizeScoreTrend([
      snap({ dateKey: "2026-03-29", iiScore: 70 }),
      snap({ dateKey: "2026-03-30", iiScore: 72 }),
    ]);
    expect(r.direction).toBe("FLAT");
    expect(r.deltaIi).toBe(2);
  });
  test("missing II at either end → UNKNOWN (never guessed)", () => {
    const r = summarizeScoreTrend([
      snap({ dateKey: "2026-03-29", iiScore: null }),
      snap({ dateKey: "2026-03-30", iiScore: 70 }),
    ]);
    expect(r.direction).toBe("UNKNOWN");
    expect(r.deltaIi).toBeNull();
    expect(r.why).toContain("missing");
  });
  test("input order is irrelevant (sorted internally)", () => {
    const r = summarizeScoreTrend([
      snap({ dateKey: "2026-03-30", iiScore: 75 }),
      snap({ dateKey: "2026-03-28", iiScore: 70 }),
      snap({ dateKey: "2026-03-29", iiScore: 73 }),
    ]);
    expect(r.direction).toBe("UP");
  });
});

describe("directionBand — shared threshold logic", () => {
  test("exact band boundaries", () => {
    expect(directionBand(DIRECTION_BAND_PTS)).toBe("UP");
    expect(directionBand(DIRECTION_BAND_PTS - 0.01)).toBe("FLAT");
    expect(directionBand(-DIRECTION_BAND_PTS)).toBe("DOWN");
    expect(directionBand(0)).toBe("FLAT");
  });
});

describe("scoreDeltas — per-score first→last deltas", () => {
  test("all three scores delta'd independently, null-honest", () => {
    const d = scoreDeltas([
      snap({ dateKey: "2026-03-28", iiScore: 60, qualityScore: 55, compounderScore: 50 }),
      snap({ dateKey: "2026-03-30", iiScore: 66, qualityScore: 55, compounderScore: null }),
    ]);
    expect(d.ii).toBe(6);
    expect(d.quality).toBe(0);
    expect(d.compounder).toBeNull();
  });
  test("fewer than 2 snapshots → all null", () => {
    expect(scoreDeltas([snap({ dateKey: "2026-03-30" })])).toEqual({ ii: null, quality: null, compounder: null });
  });
});

describe("scoreStreak — consecutive-day movement", () => {
  test("3 improving days → IMPROVING streak of 3", () => {
    const s = scoreStreak(
      [
        snap({ dateKey: "2026-03-27", iiScore: 60 }),
        snap({ dateKey: "2026-03-28", iiScore: 62 }),
        snap({ dateKey: "2026-03-29", iiScore: 64 }),
        snap({ dateKey: "2026-03-30", iiScore: 66 }),
      ],
      "iiScore",
    );
    expect(s.direction).toBe("IMPROVING");
    expect(s.days).toBe(3);
  });
  test("a flat day breaks the streak", () => {

    const s = scoreStreak(
      [
        snap({ dateKey: "2026-03-28", iiScore: 62 }),
        snap({ dateKey: "2026-03-29", iiScore: 64 }),
        snap({ dateKey: "2026-03-30", iiScore: 64 }),
      ],
      "iiScore",
    );
    expect(s.direction).toBe("NONE");
    expect(s.days).toBe(0);

    const s2 = scoreStreak(
      [
        snap({ dateKey: "2026-03-28", iiScore: 62 }),
        snap({ dateKey: "2026-03-29", iiScore: 62 }),
        snap({ dateKey: "2026-03-30", iiScore: 66 }),
      ],
      "iiScore",
    );
    expect(s2.direction).toBe("IMPROVING");
    expect(s2.days).toBe(1);
  });
  test("worsening streak counts too", () => {
    const s = scoreStreak(
      [
        snap({ dateKey: "2026-03-28", iiScore: 70 }),
        snap({ dateKey: "2026-03-29", iiScore: 68 }),
        snap({ dateKey: "2026-03-30", iiScore: 65 }),
      ],
      "iiScore",
    );
    expect(s.direction).toBe("WORSENING");
    expect(s.days).toBe(2);
  });
  test("missing values break the streak honestly", () => {
    const s = scoreStreak(
      [
        snap({ dateKey: "2026-03-29", iiScore: null }),
        snap({ dateKey: "2026-03-30", iiScore: 65 }),
      ],
      "iiScore",
    );
    expect(s.direction).toBe("NONE");
    expect(s.days).toBe(0);
  });
});

describe("sparkline / sortSnapshotsAsc — the view series", () => {
  test("sparkline is date-ascending with null-honest values", () => {
    const sp = sparkline(
      [
        snap({ dateKey: "2026-03-30", iiScore: 75 }),
        snap({ dateKey: "2026-03-28", iiScore: 70 }),
        snap({ dateKey: "2026-03-29", iiScore: null }),
      ],
      "iiScore",
    );
    expect(sp.map((p) => p.dateKey)).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
    expect(sp[1].value).toBeNull();
  });
  test("sortSnapshotsAsc copies (input not mutated)", () => {
    const input = [
      snap({ dateKey: "2026-03-30" }),
      snap({ dateKey: "2026-03-28" }),
    ];
    const sorted = sortSnapshotsAsc(input);
    expect(sorted[0].dateKey).toBe("2026-03-28");
    expect(input[0].dateKey).toBe("2026-03-30");
  });
});
