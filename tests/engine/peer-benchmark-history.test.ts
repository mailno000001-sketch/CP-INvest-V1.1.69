import { describe, expect, test } from "bun:test";
import {
  isoWeekKey,
  weeksBetween,
  driftSummary,
  DRIFT_FLAT_BAND,
  type SnapshotInput,
} from "../../src/lib/engine/peer-benchmark-history";

const metrics = (p: Record<string, number>): string => JSON.stringify(Object.entries(p).map(([k, v]) => ({ k, p: v })));

describe("isoWeekKey — ISO 8601 week labels", () => {
  test("known dates", () => {
    expect(isoWeekKey(new Date("2026-01-01T00:00:00Z"))).toBe("2026-W01");
    expect(isoWeekKey(new Date("2025-12-29T00:00:00Z"))).toBe("2026-W01");
    expect(isoWeekKey(new Date("2025-12-28T00:00:00Z"))).toBe("2025-W52");
    expect(isoWeekKey(new Date("2024-12-30T00:00:00Z"))).toBe("2025-W01");
  });

  test("pads the week number to two digits", () => {
    expect(isoWeekKey(new Date("2026-01-05T00:00:00Z"))).toBe("2026-W02");
  });
});

describe("weeksBetween — calendar-true ISO week distance", () => {
  test("same and adjacent weeks", () => {
    expect(weeksBetween("2026-W01", "2026-W01")).toBe(0);
    expect(weeksBetween("2026-W01", "2026-W02")).toBe(1);
    expect(weeksBetween("2026-W02", "2026-W01")).toBe(-1);
  });

  test("YEAR BOUNDARY — week numbers restart, the naive subtraction would lie", () => {
    expect(weeksBetween("2025-W52", "2026-W01")).toBe(1);
    expect(weeksBetween("2025-W51", "2026-W01")).toBe(2);
    expect(weeksBetween("2024-W52", "2025-W01")).toBe(1);
  });

  test("garbage keys → NaN", () => {
    expect(Number.isNaN(weeksBetween("nope", "2026-W01"))).toBe(true);
    expect(Number.isNaN(weeksBetween("2026-W01", "nope"))).toBe(true);
  });
});

describe("driftSummary — every honest state", () => {
  test("empty history → weeksStored 0 + the honest no-snapshot note", () => {
    const s = driftSummary([]);
    expect(s.weeksStored).toBe(0);
    expect(s.latestOverall).toBeNull();
    expect(s.direction).toBeNull();
    expect(s.delta4w).toBeNull();
    expect(s.sparkline).toEqual([]);
    expect(s.summary).toMatch(/No weekly snapshots stored yet/i);
  });

  test("single week → percentile shown, deltas null, drift-later note", () => {
    const s = driftSummary([{ weekKey: "2026-W10", overallPercentile: 64, metricsJson: metrics({ roce: 70 }) }]);
    expect(s.weeksStored).toBe(1);
    expect(s.latestOverall).toBe(64);
    expect(s.delta4w).toBeNull();
    expect(s.delta12w).toBeNull();
    expect(s.direction).toBeNull();
    expect(s.perMetric).toEqual([{ key: "roce", latest: 70, delta4w: null, delta12w: null }]);
    expect(s.sparkline).toEqual([{ weekKey: "2026-W10", overall: 64 }]);
    expect(s.summary).toMatch(/drift appears after 12 weeks/i);
  });

  test("4w delta: latest vs the OLDEST snapshot ≥4 weeks older (missed weeks never fabricate)", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W01", overallPercentile: 50, metricsJson: "{}" },
      { weekKey: "2026-W03", overallPercentile: 55, metricsJson: "{}" },
      { weekKey: "2026-W06", overallPercentile: 62, metricsJson: "{}" },
    ];
    const s = driftSummary(rows);

    expect(s.delta4w).toBe(62 - 50);
    expect(s.delta12w).toBeNull();
  });

  test("12w direction: IMPROVING beyond the flat band", () => {
    const rows: SnapshotInput[] = [];
    for (let w = 1; w <= 13; w++) {
      rows.push({ weekKey: `2026-W${String(w).padStart(2, "0")}`, overallPercentile: 40 + w, metricsJson: "{}" });
    }
    const s = driftSummary(rows);
    expect(s.latestOverall).toBe(53);

    expect(s.delta12w).toBe(53 - 41);
    expect(s.delta12w!).toBeGreaterThan(DRIFT_FLAT_BAND);
    expect(s.direction).toBe("IMPROVING");
    expect(s.summary).toMatch(/rising vs 12 weeks ago/i);
  });

  test("12w direction: DECLINING beyond the flat band", () => {
    const rows: SnapshotInput[] = [];
    for (let w = 1; w <= 14; w++) {
      rows.push({ weekKey: `2026-W${String(w).padStart(2, "0")}`, overallPercentile: 90 - w, metricsJson: "{}" });
    }
    const s = driftSummary(rows);
    expect(s.latestOverall).toBe(76);
    expect(s.delta12w).toBe(76 - (90 - 2));
    expect(s.direction).toBe("DECLINING");
    expect(s.summary).toMatch(/falling vs 12 weeks ago/i);
  });

  test("12w direction: FLAT inside the ±5 band", () => {
    const rows: SnapshotInput[] = [];
    for (let w = 1; w <= 13; w++) {
      rows.push({ weekKey: `2026-W${String(w).padStart(2, "0")}`, overallPercentile: 50 + (w % 2 === 0 ? 2 : -2), metricsJson: "{}" });
    }
    const s = driftSummary(rows);
    expect(Math.abs(s.delta12w!)).toBeLessThanOrEqual(DRIFT_FLAT_BAND);
    expect(s.direction).toBe("FLAT");
  });

  test("null overall on the latest week → honest gap note, direction null", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W01", overallPercentile: 55, metricsJson: "{}" },
      { weekKey: "2026-W14", overallPercentile: null, metricsJson: "{}" },
    ];
    const s = driftSummary(rows);
    expect(s.latestOverall).toBeNull();
    expect(s.delta12w).toBeNull();
    expect(s.direction).toBeNull();
    expect(s.weeksStored).toBe(2);
    expect(s.sparkline).toEqual([
      { weekKey: "2026-W01", overall: 55 },
      { weekKey: "2026-W14", overall: null },
    ]);
    expect(s.summary).toMatch(/no measurable benchmark/i);
  });

  test("null anchor week → delta honestly null (never vs a guessed 0)", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W01", overallPercentile: null, metricsJson: "{}" },
      { weekKey: "2026-W14", overallPercentile: 61, metricsJson: "{}" },
    ];
    const s = driftSummary(rows);
    expect(s.delta12w).toBeNull();
    expect(s.direction).toBeNull();
  });

  test("per-metric drift across a 12-week window (keys unioned across weeks)", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W01", overallPercentile: 50, metricsJson: metrics({ roce: 40, leverage: 70 }) },
      { weekKey: "2026-W05", overallPercentile: 54, metricsJson: metrics({ roce: 45 }) },
      { weekKey: "2026-W14", overallPercentile: 60, metricsJson: metrics({ roce: 52, leverage: 68, valuation: 90 }) },
    ];
    const s = driftSummary(rows);
    const byKey = new Map(s.perMetric.map((m) => [m.key, m]));

    expect(byKey.get("roce")).toEqual({ key: "roce", latest: 52, delta4w: 7, delta12w: 12 });

    expect(byKey.get("leverage")).toEqual({ key: "leverage", latest: 68, delta4w: null, delta12w: -2 });

    expect(byKey.get("valuation")).toEqual({ key: "valuation", latest: 90, delta4w: null, delta12w: null });
  });

  test("unordered input is sorted by week (stable, newest last)", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W10", overallPercentile: 62, metricsJson: "{}" },
      { weekKey: "2026-W01", overallPercentile: 50, metricsJson: "{}" },
      { weekKey: "2026-W52", overallPercentile: 71, metricsJson: "{}" },
    ];
    const s = driftSummary(rows);
    expect(s.sparkline.map((p) => p.weekKey)).toEqual(["2026-W01", "2026-W10", "2026-W52"]);
    expect(s.latestOverall).toBe(71);
  });

  test("unordered input across a YEAR BOUNDARY still sorts correctly", () => {
    const rows: SnapshotInput[] = [
      { weekKey: "2026-W02", overallPercentile: 60, metricsJson: "{}" },
      { weekKey: "2025-W52", overallPercentile: 48, metricsJson: "{}" },
    ];
    const s = driftSummary(rows);
    expect(s.sparkline.map((p) => p.weekKey)).toEqual(["2025-W52", "2026-W02"]);
    expect(s.firstWeek).toBe("2025-W52");
    expect(s.latestOverall).toBe(60);

    expect(s.delta4w).toBeNull();
  });

  test("corrupt metricsJson degrades to no per-metric rows, never a guess", () => {
    const s = driftSummary([{ weekKey: "2026-W01", overallPercentile: 55, metricsJson: "{not json" }]);
    expect(s.perMetric).toEqual([]);
    expect(s.latestOverall).toBe(55);
  });
});
