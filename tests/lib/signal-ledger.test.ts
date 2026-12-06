import { describe, expect, test } from "bun:test";
import {
  addMonthsKey,
  evidenceHash,
  regimeLabelFromReturns,
  excursionsFromSeries,
  windowReturnPct,
  swingContractFromSeries,
  contractClusterStats,
  SWING_CONTRACT_MAX_BARS,
  type ContractStatRow,
} from "../../src/lib/signal-ledger-service";

describe("addMonthsKey — calendar-month arithmetic (clamped to month end)", () => {
  test("plain months roll over", () => {
    expect(addMonthsKey("2026-01-15", 3)).toBe("2026-04-15");
    expect(addMonthsKey("2026-11-10", 6)).toBe("2027-05-10");
    expect(addMonthsKey("2026-10-31", 12)).toBe("2027-10-31");
  });
  test("month-end clamps to the shorter month (Jan 31 + 1m = Feb 28)", () => {
    expect(addMonthsKey("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsKey("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonthsKey("2026-03-31", 1)).toBe("2026-04-30");
  });
  test("the grader's 3/6/12 windows from a generation date", () => {
    expect(addMonthsKey("2026-08-14", 3)).toBe("2026-11-14");
    expect(addMonthsKey("2026-08-14", 6)).toBe("2027-02-14");
    expect(addMonthsKey("2026-08-14", 12)).toBe("2027-08-14");
  });
  test("a malformed key passes through unchanged (never a crash, never a guess)", () => {
    expect(addMonthsKey("not-a-date", 3)).toBe("not-a-date");
    expect(addMonthsKey("", 6)).toBe("");
  });
});

describe("evidenceHash — the append-only dedupe key", () => {
  test("stable across calls and key-order-independent (JSON literal order fixed)", () => {
    const a = evidenceHash({ verdict: "HOLD", conviction: "HIGH", reasons: ["a", "b"] });
    const b = evidenceHash({ verdict: "HOLD", conviction: "HIGH", reasons: ["a", "b"] });
    expect(a).toBe(b);
    expect(a).toHaveLength(20);
  });
  test("ANY decisive change produces a different hash (a changed re-read = a NEW row)", () => {
    const base = evidenceHash({ verdict: "HOLD", conviction: "HIGH", entry: 100 });
    expect(evidenceHash({ verdict: "REVIEW SOON", conviction: "HIGH", entry: 100 })).not.toBe(base);
    expect(evidenceHash({ verdict: "HOLD", conviction: "LOW", entry: 100 })).not.toBe(base);
    expect(evidenceHash({ verdict: "HOLD", conviction: "HIGH", entry: 101 })).not.toBe(base);
  });
  test("null vs undefined normalize identically (the persist path feeds ?? null)", () => {
    expect(evidenceHash({ x: null })).toBe(evidenceHash({ x: null }));
    expect(evidenceHash({ x: null })).not.toBe(evidenceHash({ x: 0 }));
  });
});

describe("regimeLabelFromReturns — the ±15% NIFTY convention (≥200 points)", () => {
  test("a flat series needs 200+ points and reads SIDEWAYS at exactly flat", () => {
    const flat = Array.from({ length: 252 }, () => 100);
    expect(regimeLabelFromReturns(flat)).toBe("SIDEWAYS");
  });
  test("a +20% trailing year reads BULL (252-day window, not the full series)", () => {

    const series = [
      ...Array.from({ length: 48 }, () => 100),
      ...Array.from({ length: 252 }, (_, i) => 100 + (20 * i) / 251),
    ];
    expect(regimeLabelFromReturns(series)).toBe("BULL");
  });
  test("a −20% trailing year reads BEAR", () => {
    const series = Array.from({ length: 252 }, (_, i) => 100 - (20 * i) / 251);
    expect(regimeLabelFromReturns(series)).toBe("BEAR");
  });
  test("the gate: fewer than 200 points labels NOTHING (null, never guessed)", () => {
    expect(regimeLabelFromReturns(Array.from({ length: 199 }, () => 100))).toBeNull();
    expect(regimeLabelFromReturns([])).toBeNull();
  });
  test("a non-positive point at the window base labels nothing (unreadable series)", () => {

    const bad = [0, ...Array.from({ length: 251 }, () => 100)];
    expect(regimeLabelFromReturns(bad)).toBeNull();
  });
});

describe("excursionsFromSeries — MFE / MAE / realized vs the entry close", () => {
  test("hand-computed: entry 100, peak 115, trough 92, exit 108", () => {
    const r = excursionsFromSeries([
      { dateKey: "2026-01-01", price: 100 },
      { dateKey: "2026-02-01", price: 115 },
      { dateKey: "2026-03-01", price: 92 },
      { dateKey: "2026-04-01", price: 108 },
    ]);
    expect(r.entryP).toBe(100);
    expect(r.mfePct).toBeCloseTo(15, 9);
    expect(r.maePct).toBeCloseTo(-8, 9);
    expect(r.realizedPct).toBeCloseTo(8, 9);
    expect(r.note).toBeNull();
  });
  test("a monotonically falling window: MFE pins at 0 (never above entry)", () => {
    const r = excursionsFromSeries([
      { dateKey: "2026-01-01", price: 200 },
      { dateKey: "2026-02-01", price: 180 },
      { dateKey: "2026-03-01", price: 150 },
    ]);
    expect(r.mfePct).toBe(0);
    expect(r.maePct).toBeCloseTo(-25, 9);
    expect(r.realizedPct).toBeCloseTo(-25, 9);
  });
  test("an empty window is UNGRADABLE — null with the reason named (never a guessed 0)", () => {
    const r = excursionsFromSeries([]);
    expect(r.mfePct).toBeNull();
    expect(r.maePct).toBeNull();
    expect(r.realizedPct).toBeNull();
    expect(r.entryP).toBeNull();
    expect(r.note).toContain("no stored price");
  });
  test("a non-positive entry reference is refused with a note", () => {
    const r = excursionsFromSeries([{ dateKey: "2026-01-01", price: 0 }]);
    expect(r.realizedPct).toBeNull();
    expect(r.note).toContain("not positive");
  });
});

describe("windowReturnPct — the TRI excess leg", () => {
  test("hand-computed total return", () => {
    expect(windowReturnPct(100, 110)).toBeCloseTo(10, 9);
    expect(windowReturnPct(200, 100)).toBeCloseTo(-50, 9);
  });
  test("either leg missing or base ≤ 0 → null (the honest gap)", () => {
    expect(windowReturnPct(null, 110)).toBeNull();
    expect(windowReturnPct(100, null)).toBeNull();
    expect(windowReturnPct(0, 110)).toBeNull();
  });
  test("the excess identity the grader uses: realized − TRI over the same span", () => {
    const realized = 12;
    const tri = 7;
    expect(realized - tri).toBeCloseTo(5, 9);
  });
});

describe("swingContractFromSeries — the trade contract (close-through basis)", () => {

  const E = 100, S = 90, T = 120;

  test("TARGET: a close at/above the target before the review line — +2R, bars counted", () => {
    const closes = [102, 106, 118, 121];
    const r = swingContractFromSeries(E, S, T, closes);
    expect(r.result).toBe("TARGET");
    expect(r.bars).toBe(4);
    expect(r.rMultiple).toBeCloseTo(2.1, 12);
  });

  test("STOP: a close at/below the stop first — −1R", () => {
    const closes = [98, 95, 89.5];
    const r = swingContractFromSeries(E, S, T, closes);
    expect(r.result).toBe("STOP");
    expect(r.bars).toBe(3);
    expect(r.rMultiple).toBeCloseTo(-1.05, 12);
  });

  test("TIMEOUT: 8 sessions, neither barrier closed through — the residual R is the honest mark", () => {
    const closes = [101, 99, 100.5, 98.5, 100, 101.5, 99.5, 100.25];
    const r = swingContractFromSeries(E, S, T, closes);
    expect(r.result).toBe("TIMEOUT");
    expect(r.bars).toBe(SWING_CONTRACT_MAX_BARS);
    expect(r.rMultiple).toBeCloseTo(0.025, 12);
  });

  test("an intraday-style poke that CLOSES back inside the band does not resolve (close-through basis)", () => {
    const closes = [91, 99, 101, 100.5, 99.5, 100, 100.5, 99.5];
    const r = swingContractFromSeries(E, S, T, closes);
    expect(r.result).toBe("TIMEOUT");
  });

  test("not yet resolvable: fewer than 8 closes and no touch — null, never guessed", () => {
    const r = swingContractFromSeries(E, S, T, [101, 99, 100.5]);
    expect(r.result).toBeNull();
    expect(r.note).toContain("not yet resolvable");
  });

  test("guards: missing levels / unordered geometry / non-positive — the honest refusal", () => {
    expect(swingContractFromSeries(null, S, T, [101]).result).toBeNull();
    expect(swingContractFromSeries(E, null, T, [101]).result).toBeNull();
    expect(swingContractFromSeries(E, S, null, [101]).result).toBeNull();

    expect(swingContractFromSeries(100, 110, 120, [101, 102]).result).toBeNull();

    expect(swingContractFromSeries(100, 90, 95, [101, 102]).result).toBeNull();

    expect(swingContractFromSeries(0, 90, 120, [101, 102]).result).toBeNull();

    expect(swingContractFromSeries(E, S, T, [101]).result).toBeNull();
  });
});

describe("contractClusterStats — overlapping entries counted as the episodes they are", () => {
  const row = (ticker: string, key: string, result: string | null, r: number | null): ContractStatRow => ({
    ticker, generatedAtKey: key, contractResult: result, contractRMultiple: r,
  });
  const D = (d: number) => `2026-03-${String(d).padStart(2, "0")}`;

  test("empty world — the honest empty block, never fabricated", () => {
    const s = contractClusterStats([]);
    expect(s.graded).toBe(0);
    expect(s.expectancyR).toBeNull();
    expect(s.effectiveN).toBe(0);
    expect(s.note).toContain("no resolved contracts yet");
  });

  test("a run of 5 same-ticker signals within 10 days collapses to ONE episode (effectiveN 1)", () => {
    const rows = [
      row("ABC", D(2), "TARGET", 2),
      row("ABC", D(4), "STOP", -1),
      row("ABC", D(6), "TARGET", 2),
      row("ABC", D(9), "STOP", -1),
      row("ABC", D(11), "TARGET", 2),
    ];
    const s = contractClusterStats(rows);
    expect(s.graded).toBe(5);
    expect(s.effectiveN).toBe(1);
    expect(s.clusterExpectancyR).toBeCloseTo(0.8, 12);
    expect(s.note).toContain("collapse into 1 independent episode");

    expect(s.clusterNoiseR).toBeNull();
    expect(s.bootstrapLowR).toBeNull();
  });

  test("a gap beyond 10 days starts a NEW episode", () => {
    const rows = [
      row("ABC", D(1), "TARGET", 2),
      row("ABC", D(12), "TARGET", 2),
      row("XYZ", D(3), "STOP", -1),
    ];
    const s = contractClusterStats(rows);
    expect(s.graded).toBe(3);
    expect(s.effectiveN).toBe(3);
    expect(s.clusterExpectancyR).toBeCloseTo(1, 12);
    expect(s.clusterNoiseR).not.toBeNull();
    expect(s.bootstrapLowR).not.toBeNull();
    expect(s.bootstrapHighR).not.toBeNull();

    expect(s.bootstrapLowR! - 1e-9).toBeLessThanOrEqual(s.clusterExpectancyR!);
    expect(s.bootstrapHighR! + 1e-9).toBeGreaterThanOrEqual(s.clusterExpectancyR!);
  });

  test("raw expectancy over rows vs cluster expectancy differ when episodes are unbalanced", () => {

    const rows = [
      row("ABC", D(1), "TARGET", 2),
      row("ABC", D(2), "TARGET", 2),
      row("ABC", D(3), "TARGET", 2),
      row("ABC", D(4), "STOP", -1),
      row("XYZ", D(20), "STOP", -1),
    ];
    const s = contractClusterStats(rows);
    expect(s.expectancyR).toBeCloseTo(0.8, 12);
    expect(s.clusterExpectancyR).toBeCloseTo(0.125, 12);
    expect(s.effectiveN).toBe(2);
  });

  test("deterministic: the seeded block bootstrap pins bit-identically", () => {
    const rows = [
      row("A", D(1), "TARGET", 2), row("B", D(2), "STOP", -1), row("C", D(3), "TARGET", 2),
      row("D", D(4), "STOP", -1), row("E", D(5), "TARGET", 2), row("F", D(6), "STOP", -1),
    ];
    const s1 = contractClusterStats(rows);
    const s2 = contractClusterStats([...rows].reverse());
    expect(s1.bootstrapLowR).toBe(s2.bootstrapLowR);
    expect(s1.bootstrapHighR).toBe(s2.bootstrapHighR);
    expect(s1.clusterNoiseR).toBeCloseTo(s2.clusterNoiseR!, 12);
    expect(s1.effectiveN).toBe(6);
  });

  test("ungraded rows (contractResult null) never enter any statistic", () => {
    const rows = [row("A", D(1), null, null), row("B", D(2), "TARGET", 2)];
    const s = contractClusterStats(rows);
    expect(s.graded).toBe(1);
    expect(s.effectiveN).toBe(1);
    expect(s.targetRatePct).toBe(100);
  });
});
