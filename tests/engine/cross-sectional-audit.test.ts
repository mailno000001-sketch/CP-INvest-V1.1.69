import { describe, expect, test } from "bun:test";
import { auditOpenPredictions } from "../../src/lib/engine/cross-sectional-audit";

const open = (ticker: string, basePct: number | null, daysAgo = 30) => ({
  ticker,
  basePct,
  createdAt: new Date(Date.now() - daysAgo * 86_400_000),
});

describe("auditOpenPredictions — null-honesty", () => {
  test("empty input → null (an empty book has no mood to read)", () => {
    expect(auditOpenPredictions({ rows: [], marketAnchorPct: 10 })).toBeNull();
    expect(auditOpenPredictions({ rows: undefined as never, marketAnchorPct: 10 })).toBeNull();
  });

  test("rows without a finite base case are honest skips — all-null → null", () => {
    expect(
      auditOpenPredictions({
        rows: [open("A", null), open("B", Number.NaN), { ticker: "C", basePct: undefined as never, createdAt: new Date() }],
        marketAnchorPct: 10,
      }),
    ).toBeNull();
  });
});

describe("auditOpenPredictions — the crowd statistics (hand-computed)", () => {
  test("n = 10 bases 5..50: mean 27.5 · median 27.5 · p90 45 (nearest-rank ⌈0.9·10⌉ = 9th)", () => {
    const rows = Array.from({ length: 10 }, (_, i) => open(`T${i}`, 5 + i * 5));
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.count).toBe(10);
    expect(r.meanBasePct).toBe(27.5);
    expect(r.medianBasePct).toBe(27.5);
    expect(r.p90BasePct).toBe(45);
    expect(r.anchorPct).toBe(10);
  });

  test("even-n median averages the middle two: [8, 10, 12] + [8, 12] variants", () => {
    expect(auditOpenPredictions({ rows: [open("A", 8), open("B", 10), open("C", 12)], marketAnchorPct: 10 })!.medianBasePct).toBe(10);
    expect(auditOpenPredictions({ rows: [open("A", 8), open("B", 12)], marketAnchorPct: 10 })!.medianBasePct).toBe(10);
  });

  test("the p90 nearest-rank on n = 8: ⌈7.2⌉ = 8th value (the max)", () => {
    const rows = Array.from({ length: 8 }, (_, i) => open(`T${i}`, (i + 1) * 10));
    expect(auditOpenPredictions({ rows, marketAnchorPct: 10 })!.p90BasePct).toBe(80);
  });
});

describe("auditOpenPredictions — the flag & the verdict", () => {
  test("a systematically optimistic crowd: mean 25 vs anchor 10 (+15pp > +10 tolerance) → flag + SYSTEMATICALLY_OPTIMISTIC", () => {
    const rows = Array.from({ length: 10 }, (_, i) => open(`T${i}`, 25));
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.meanBasePct).toBe(25);
    expect(r.excessPp).toBe(15);
    expect(r.flag).toBe(true);
    expect(r.verdict).toBe("SYSTEMATICALLY_OPTIMISTIC");
    expect(r.note).toContain("systematically optimistic");
    expect(r.note).toContain("not independently judged");
  });

  test("a calibrated crowd: mean 10 vs anchor 10 (+0pp) → CALIBRATED, note names the tolerance", () => {
    const rows = [open("A", 8), open("B", 10), open("C", 12)];
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.excessPp).toBe(0);
    expect(r.flag).toBe(false);
    expect(r.verdict).toBe("CALIBRATED");
    expect(r.note).toContain("reads calibrated");
  });

  test("the flag line is STRICT: mean exactly anchor+10 does not flag (the tolerance is inclusive)", () => {
    const rows = [open("A", 20), open("B", 20)];
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.meanBasePct).toBe(20);
    expect(r.excessPp).toBe(10);
    expect(r.flag).toBe(false);
    expect(r.verdict).toBe("CALIBRATED");
  });

  test("one past the line flags: mean anchor+10.01 → SYSTEMATICALLY_OPTIMISTIC", () => {
    const rows = [open("A", 20.01), open("B", 20.01)];
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.flag).toBe(true);
  });

  test("excessPp is rounded to 1dp (and the means to 2dp): mean 10.33 − anchor 10 → +0.3", () => {
    const rows = [open("A", 10), open("B", 10), open("C", 11)];
    const r = auditOpenPredictions({ rows, marketAnchorPct: 10 })!;
    expect(r.meanBasePct).toBe(10.33);
    expect(r.excessPp).toBe(0.3);
  });

  test("a NEGATIVE anchor (a bear market year) still works: mean 5 vs anchor −8 → excess +13, flag (5 > 2)", () => {
    const rows = Array.from({ length: 5 }, (_, i) => open(`T${i}`, 5));
    const r = auditOpenPredictions({ rows, marketAnchorPct: -8 })!;
    expect(r.excessPp).toBe(13);
    expect(r.flag).toBe(true);
    expect(r.verdict).toBe("SYSTEMATICALLY_OPTIMISTIC");
  });

  test("a null anchor is treated as 0 (the route always names its fallback — this is the defense)", () => {
    const rows = [open("A", 12)];
    const r = auditOpenPredictions({ rows, marketAnchorPct: null })!;
    expect(r.anchorPct).toBe(0);
    expect(r.excessPp).toBe(12);
    expect(r.flag).toBe(true);
  });

  test("the note names the mean, the anchor, the excess AND the p90 in plain words", () => {
    const r = auditOpenPredictions({ rows: [open("A", 25), open("B", 25)], marketAnchorPct: 10 })!;
    expect(r.note).toContain("+25%");
    expect(r.note).toContain("+10%");
    expect(r.note).toContain("+15pp excess");
    expect(r.note).toContain("p90 at +25%");
  });
});
