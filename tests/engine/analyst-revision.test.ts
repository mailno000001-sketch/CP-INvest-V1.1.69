import { describe, expect, test } from "bun:test";
import { assessAnalystRevisions, type EstimateSnapshot } from "@/lib/engine/analyst-revision";

const snap = (dateKey: string, over: Partial<EstimateSnapshot> = {}): EstimateSnapshot => ({ dateKey, ...over });

const withNet30 = (up: number | null, down: number | null, price: number | null = 100) =>
  assessAnalystRevisions({
    ticker: "TCS",
    price,
    snapshots: [snap("2026-09-10", { epsUp30d: up, epsDown30d: down })],
  });

const withNet7 = (up: number | null, down: number | null, price: number | null = 100) =>
  assessAnalystRevisions({
    ticker: "TCS",
    price,
    snapshots: [snap("2026-09-10", { epsUp7d: up, epsDown7d: down })],
  });

describe("analyst-revision — revision momentum readout", () => {
  test("(a) latest snapshot wins the headline fields (out-of-order input, duplicate last-wins, junk dropped)", () => {
    const r = assessAnalystRevisions({
      ticker: "TCS",
      price: 100,
      snapshots: [
        snap("2026-09-01", {
          targetMeanPrice: 100, epsCurrentYear: 10, epsNextYear: 12, growthNextYearPct: 15,
          recommendationKey: "hold", recommendationMean: 3.1, numAnalysts: 18, epsUp30d: 4, epsDown30d: 1,
        }),
        snap("2026-08-15", { targetMeanPrice: 90 }),
        snap("2026-09-01", { targetMeanPrice: 105 }),
        snap("2026-09-10", {
          targetMeanPrice: 110, epsCurrentYear: 11, epsNextYear: 13.2, growthNextYearPct: 18,
          recommendationKey: "buy", recommendationMean: 2.2, numAnalysts: 22, epsUp30d: 10, epsDown30d: 2,
        }),
        snap("garbage-date"),
      ],
    });
    expect(r.usable).toBe(true);
    expect(r.snapshotCount).toBe(3);
    expect(r.firstDateKey).toBe("2026-08-15");
    expect(r.lastDateKey).toBe("2026-09-10");
    expect(r.windowDays).toBe(26);

    expect(r.targetMeanPrice).toBe(110);
    expect(r.targetUpsidePct).toBe(10);
    expect(r.recommendationKey).toBe("buy");
    expect(r.recommendationMean).toBe(2.2);
    expect(r.numAnalysts).toBe(22);
    expect(r.epsCurrentYear).toBe(11);
    expect(r.epsNextYear).toBe(13.2);
    expect(r.growthNextYearPct).toBe(18);

    expect(r.revisionNet30d).toBe(8);
    expect(r.revisionScore).toBe(98);
    expect(r.revisionVerdict).toBe("STRONG UPGRADE MOMENTUM");
    expect(r.tiltPct).toBe(2);
    expect(r.revisionBasis).toBe("30d");

    expect(r.targetDriftPct).toBe(22.22);

    expect(r.epsDriftPct).toBeNull();
    const joined = r.notes.join(" ");
    expect(joined).toContain("1 snapshot(s) dropped");
    expect(joined).toContain("1 duplicate dateKey(s) collapsed");
    expect(joined).toContain("₹90 on 2026-08-15 → ₹110 on 2026-09-10");
    expect(joined).toContain("short history: only 26 day(s)");
  });

  test("(b) revisionScore math: net +8 → 98; each net revision ≈ 6 points; ±50 clamp", () => {
    expect(withNet30(10, 2).revisionNet30d).toBe(8);
    expect(withNet30(10, 2).revisionScore).toBe(98);
    expect(withNet30(0, 9).revisionScore).toBe(0);
    expect(withNet30(20, 0).revisionScore).toBe(100);
    expect(withNet30(8.5, 0).revisionScore).toBe(100);
    expect(withNet30(0, 0).revisionScore).toBe(50);
  });

  test("(c) verdict bands INCLUDING the ±2 / ±5 boundaries (30-day basis)", () => {
    expect(withNet30(5, 0).revisionVerdict).toBe("STRONG UPGRADE MOMENTUM");
    expect(withNet30(4, 0).revisionVerdict).toBe("UPGRADE MOMENTUM");
    expect(withNet30(2, 0).revisionVerdict).toBe("UPGRADE MOMENTUM");
    expect(withNet30(1, 0).revisionVerdict).toBe("NEUTRAL");
    expect(withNet30(0, 0).revisionVerdict).toBe("NEUTRAL");
    expect(withNet30(0, 1).revisionVerdict).toBe("NEUTRAL");
    expect(withNet30(0, 2).revisionVerdict).toBe("DOWNGRADE MOMENTUM");
    expect(withNet30(0, 5).revisionVerdict).toBe("STRONG DOWNGRADE MOMENTUM");
    expect(withNet30(0, 4).revisionVerdict).toBe("DOWNGRADE MOMENTUM");
  });

  test("(d) 7-day fallback: ×10 scoring, half tilt, explicit noisier note", () => {
    const r = withNet7(3, 0);
    expect(r.revisionNet30d).toBeNull();
    expect(r.revisionNet7d).toBe(3);
    expect(r.revisionBasis).toBe("7d");
    expect(r.revisionScore).toBe(80);
    expect(r.revisionVerdict).toBe("UPGRADE MOMENTUM");
    expect(r.tiltPct).toBe(0.5);
    expect(r.notes.join(" ")).toContain("falling back to the 7-day net (noisier than the 30-day window)");
  });

  test("(e) drift computations: first→last over our own window; null endpoints skipped; non-positive base refused", () => {

    const r = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [
        snap("2026-06-01", { targetMeanPrice: null }),
        snap("2026-07-01", { targetMeanPrice: 100 }),
        snap("2026-09-19", { targetMeanPrice: 110 }),
      ],
    });
    expect(r.targetDriftPct).toBe(10);
    expect(r.notes.join(" ")).toContain("₹100 on 2026-07-01 → ₹110 on 2026-09-19");

    const e = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [
        snap("2026-06-01", { epsCurrentYear: 10 }),
        snap("2026-08-01", { epsCurrentYear: 10.5 }),
        snap("2026-09-19", { epsCurrentYear: 11 }),
      ],
    });
    expect(e.epsDriftPct).toBe(10);

    const neg = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [
        snap("2026-06-01", { epsCurrentYear: -2 }),
        snap("2026-09-19", { epsCurrentYear: 5 }),
      ],
    });
    expect(neg.epsDriftPct).toBeNull();
    expect(neg.notes.join(" ")).toContain("at/below zero");

    const one = assessAnalystRevisions({ ticker: "X", price: 100, snapshots: [snap("2026-09-19", { targetMeanPrice: 150 })] });
    expect(one.targetDriftPct).toBeNull();
    expect(one.notes.join(" ")).toContain("single snapshot (2026-09-19)");
  });

  test("(f) tilt values + clamping: 30d ±2/±1, 7d fallback ±1/±0.5, hard clamp ±2", () => {
    expect(withNet30(9, 0).tiltPct).toBe(2);
    expect(withNet30(5, 0).tiltPct).toBe(2);
    expect(withNet30(2, 0).tiltPct).toBe(1);
    expect(withNet30(1, 0).tiltPct).toBe(0);
    expect(withNet30(0, 0).tiltPct).toBe(0);
    expect(withNet30(0, 2).tiltPct).toBe(-1);
    expect(withNet30(0, 5).tiltPct).toBe(-2);
    expect(withNet30(0, 9).tiltPct).toBe(-2);
    expect(withNet7(5, 0).tiltPct).toBe(1);
    expect(withNet7(2, 0).tiltPct).toBe(0.5);
    expect(withNet7(0, 0).tiltPct).toBe(0);
    expect(withNet7(0, 2).tiltPct).toBe(-0.5);
    expect(withNet7(0, 5).tiltPct).toBe(-1);
  });

  test("(g) empty / all-invalid snapshots → usable=false, NO DATA, nulls everywhere (never a neutral 50)", () => {
    for (const snapshots of [[], [snap("nope")], [snap("2026-13-01"), snap("2026-09-31")]] as EstimateSnapshot[][]) {
      const r = assessAnalystRevisions({ ticker: "X", price: 100, snapshots });
      expect(r.usable).toBe(false);
      expect(r.snapshotCount).toBe(0);
      expect(r.firstDateKey).toBeNull();
      expect(r.lastDateKey).toBeNull();
      expect(r.windowDays).toBeNull();
      expect(r.revisionVerdict).toBe("NO DATA");
      expect(r.revisionScore).toBeNull();
      expect(r.revisionBasis).toBe("none");
      expect(r.tiltPct).toBe(0);
      expect(r.targetUpsidePct).toBeNull();
      expect(r.targetDriftPct).toBeNull();
      expect(r.epsDriftPct).toBeNull();
    }
    const r = assessAnalystRevisions({ ticker: "X", price: 100, snapshots: [snap("nope")] });
    expect(r.notes.join(" ")).toContain("1 snapshot(s) dropped");
    expect(r.notes.join(" ")).toContain("no valid estimate snapshots");

    expect(assessAnalystRevisions({ ticker: "X", price: 100, snapshots: [snap("2026-02-30")] }).usable).toBe(false);
    expect(assessAnalystRevisions({ ticker: "X", price: 100, snapshots: [snap("2026-02-29")] }).usable).toBe(false);
    expect(assessAnalystRevisions({ ticker: "X", price: 100, snapshots: [snap("2024-02-29")] }).usable).toBe(true);
  });

  test("(h) price null → targetUpsidePct null (honest — never computed from a stale price)", () => {
    const r = assessAnalystRevisions({
      ticker: "X",
      price: null,
      snapshots: [snap("2026-09-19", { targetMeanPrice: 150 })],
    });
    expect(r.targetMeanPrice).toBe(150);
    expect(r.targetUpsidePct).toBeNull();
    expect(r.notes.join(" ")).toContain("price unavailable");

    const ok = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [snap("2026-09-19", { targetMeanPrice: 150 })],
    });
    expect(ok.targetUpsidePct).toBe(50);
  });

  test("honesty notes: revision counts not served, thin coverage, latest-missing-counts vs earlier", () => {

    const noCounts = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [snap("2026-09-19", { targetMeanPrice: 150, epsCurrentYear: 20 })],
    });
    expect(noCounts.revisionVerdict).toBe("NO DATA");
    expect(noCounts.revisionScore).toBeNull();
    expect(noCounts.notes.join(" ")).toContain("revision counts not served yet");

    const thin = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [snap("2026-09-19", { numAnalysts: 2, epsUp30d: 2, epsDown30d: 0 })],
    });
    expect(thin.notes.join(" ")).toContain("thin coverage: 2 analyst(s)");

    const stale = assessAnalystRevisions({
      ticker: "X",
      price: 100,
      snapshots: [snap("2026-08-01", { epsUp30d: 5, epsDown30d: 0 }), snap("2026-09-19")],
    });
    expect(stale.revisionVerdict).toBe("NO DATA");
    expect(stale.revisionScore).toBeNull();
    expect(stale.notes.join(" ")).toContain("counts are read from the LATEST snapshot only");
  });

  test("why documents the methodology (net×6 scoring, bands, tilt contract, null-honesty)", () => {
    const r = withNet30(3, 0);
    expect(r.why).toContain("50 + net × 6");
    expect(r.why).toContain("≥ +5 STRONG UPGRADE MOMENTUM");
    expect(r.why).toContain("tiltPct is the bounded −2..+2 % input for the forward-prediction engine");
    expect(r.why).toContain("never a fabricated neutral 50");
  });
});
