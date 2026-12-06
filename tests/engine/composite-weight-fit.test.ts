import { describe, expect, test } from "bun:test";
import {
  COMPOSITE_FIT_MIN_ROWS,
  COMPOSITE_FIT_SHRINK_K,
  compositeWeightFit,
  type CompositeWeightFitInput,
} from "../../src/lib/engine/composite-weight-fit";
import { BH_DEFAULT_Q } from "../../src/lib/engine/signal-statistics";
import { LEARNED_WEIGHT_MAX, LEARNED_WEIGHT_MIN } from "../../src/lib/engine/self-learning-weights";

const row = (
  i: number,
  f: {
    ii?: (i: number) => number | null;
    quality?: (i: number) => number | null;
    compounder?: (i: number) => number | null;
    ltis?: (i: number) => number | null;
    realized?: (i: number) => number | null;
  },
) => ({
  ii: f.ii ? f.ii(i) : 20 + i,
  quality: f.quality ? f.quality(i) : 30 + i,
  compounder: f.compounder ? f.compounder(i) : 15 + i,
  ltis: f.ltis ? f.ltis(i) : 25 + i,
  realizedForwardPct: f.realized ? f.realized(i) : i - 20,
});

describe("composite-weight-fit — the scoring side's challenger", () => {
  test("the constants pin the discipline (the same band self-learning-weights enforces)", () => {
    expect(COMPOSITE_FIT_MIN_ROWS).toBe(30);
    expect(COMPOSITE_FIT_SHRINK_K).toBe(10);
    expect(BH_DEFAULT_Q).toBe(0.1);

    expect(LEARNED_WEIGHT_MIN).toBe(0.5);
    expect(LEARNED_WEIGHT_MAX).toBe(1.5);
  });

  test("monotone cross-section: every IC = +1, every survivor, multiplier = 1 + 0.50·n/(n+10)", () => {

    const input: CompositeWeightFitInput = { rows: Array.from({ length: 40 }, (_, i) => row(i, {})) };
    const r = compositeWeightFit(input);
    expect(r.usable).toBe(true);
    expect(r.rowsComplete).toBe(40);
    expect(r.components.map((c) => c.component)).toEqual(["II", "BQ", "Compounder", "LTS"]);
    for (const c of r.components) {
      expect(c.n).toBe(40);
      expect(c.ic).toBeCloseTo(1, 9);
      expect(c.pValue).toBe(0);
      expect(c.fdrSurvivor).toBe(true);
      expect(c.multiplier).toBeCloseTo(1.4, 9);
      expect(c.capped).toBe(true);

      expect(c.ciLow).toBeNull();
      expect(c.ciHigh).toBeNull();
    }
    expect(r.fdrThreshold).toBe(0);
    expect(r.note).toContain("first challenger");
    expect(r.note).toContain("delisted losers");
    expect(r.note).toContain("4 of 4");
  });

  test("anti cross-section: every IC = −1, multiplier = 1 − 0.50·n/(n+10) = 0.6", () => {
    const input: CompositeWeightFitInput = {
      rows: Array.from({ length: 40 }, (_, i) => row(i, { realized: () => 20 - i })),
    };
    const r = compositeWeightFit(input);
    expect(r.usable).toBe(true);
    for (const c of r.components) {
      expect(c.ic).toBeCloseTo(-1, 9);
      expect(c.fdrSurvivor).toBe(true);
      expect(c.multiplier).toBeCloseTo(0.6, 9);
      expect(c.capped).toBe(true);
    }
  });

  test("the FDR gate: only the monotone components move, noise stays exactly 1.000", () => {

    const input: CompositeWeightFitInput = {
      rows: Array.from({ length: 40 }, (_, i) =>
        row(i, {
          compounder: () => (i % 2) * 100,
          ltis: () => ((i + 1) % 2) * 100,
        }),
      ),
    };
    const r = compositeWeightFit(input);
    expect(r.usable).toBe(true);
    const byId = new Map(r.components.map((c) => [c.component, c]));
    for (const id of ["II", "BQ"]) {
      const c = byId.get(id)!;
      expect(c.fdrSurvivor).toBe(true);
      expect(c.multiplier).toBeCloseTo(1.4, 9);
    }
    for (const id of ["Compounder", "LTS"]) {
      const c = byId.get(id)!;
      expect(c.fdrSurvivor).toBe(false);
      expect(c.multiplier).toBe(1);
      expect(c.ic).not.toBeNull();
      expect(Math.abs(c.ic!)).toBeLessThan(0.1);
      expect(c.pValue!).toBeGreaterThan(0.5);
      expect(c.note).toContain("did not survive");
    }
    expect(r.fdrThreshold).toBe(0);
    expect(r.note).toContain("2 of 4");
  });

  test("the refusal floor: 29 complete rows ⇒ usable false, every multiplier exactly 1.000", () => {
    const r = compositeWeightFit({ rows: Array.from({ length: 29 }, (_, i) => row(i, {})) });
    expect(r.usable).toBe(false);
    expect(r.rowsComplete).toBe(29);
    for (const c of r.components) {
      expect(c.multiplier).toBe(1);
      expect(c.fdrSurvivor).toBe(false);
      expect(c.ic).toBeNull();
      expect(c.ciLow).toBeNull();
      expect(c.ciHigh).toBeNull();
    }
    expect(r.fdrThreshold).toBeNull();
    expect(r.note).toContain("29 complete");
    expect(r.note).toContain("decoration");
    expect(r.note).toContain("first challenger");
  });

  test("the floor is inclusive at exactly 30 (multiplier = 1 + 0.50·30/40 = 1.375 → 1.375)", () => {
    const r = compositeWeightFit({ rows: Array.from({ length: 30 }, (_, i) => row(i, {})) });
    expect(r.usable).toBe(true);
    for (const c of r.components) expect(c.multiplier).toBeCloseTo(1.375, 3);
  });

  test("complete-case honesty: null/NaN/±Infinity cells drop the ROW, counted never zeroed", () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i, {}));

    rows[0]!.realizedForwardPct = null;
    rows[1]!.realizedForwardPct = NaN;
    rows[2]!.realizedForwardPct = Number.POSITIVE_INFINITY;
    rows[3]!.realizedForwardPct = Number.NEGATIVE_INFINITY;
    for (let k = 4; k < 10; k++) rows[k]!.realizedForwardPct = null;
    rows[10]!.quality = null;
    for (let k = 11; k < 15; k++) rows[k]!.quality = NaN;
    rows[15]!.ii = Number.NaN;
    const r = compositeWeightFit({ rows });
    expect(r.rowsRead).toBe(40);
    expect(r.rowsComplete).toBe(24);
    expect(r.usable).toBe(false);
    expect(r.note).toContain("24 complete");
  });

  test("null-honesty on degenerate input: empty and all-null rows", () => {
    const empty = compositeWeightFit({ rows: [] });
    expect(empty.usable).toBe(false);
    expect(empty.rowsComplete).toBe(0);
    expect(empty.note).toContain("no complete rows");
    const allNull = compositeWeightFit({
      rows: Array.from({ length: 5 }, () => ({
        ii: null,
        quality: null,
        compounder: null,
        ltis: null,
        realizedForwardPct: null,
      })),
    });
    expect(allNull.usable).toBe(false);
    expect(allNull.rowsComplete).toBe(0);
  });

  test("deterministic: the same rows give byte-identical output", () => {
    const input: CompositeWeightFitInput = { rows: Array.from({ length: 35 }, (_, i) => row(i, {})) };
    expect(JSON.stringify(compositeWeightFit(input))).toBe(JSON.stringify(compositeWeightFit(input)));
  });

  test("the band discipline: every multiplier stays inside [1 − 0.50·shrink, 1 + 0.50·shrink]", () => {

    const cases: Array<{ rows: CompositeWeightFitInput["rows"]; n: number }> = [
      { rows: Array.from({ length: 40 }, (_, i) => row(i, {})), n: 40 },
      { rows: Array.from({ length: 40 }, (_, i) => row(i, { realized: () => 20 - i })), n: 40 },
      { rows: Array.from({ length: 30 }, (_, i) => row(i, {})), n: 30 },
    ];
    for (const { rows, n } of cases) {
      const shrink = n / (n + COMPOSITE_FIT_SHRINK_K);
      const r = compositeWeightFit({ rows });
      expect(r.usable).toBe(true);
      for (const c of r.components) {

        expect(c.multiplier).toBeLessThanOrEqual(1 + 0.5 * shrink + 0.001);
        expect(c.multiplier).toBeGreaterThanOrEqual(1 - 0.5 * shrink - 0.001);
      }
    }
  });

  test("a constant component carries IC 0 (spearman's own convention) and never survives", () => {
    const input: CompositeWeightFitInput = {
      rows: Array.from({ length: 40 }, (_, i) => row(i, { compounder: () => 50 })),
    };
    const r = compositeWeightFit(input);
    const compounder = r.components.find((c) => c.component === "Compounder")!;
    expect(compounder.ic).toBe(0);
    expect(compounder.pValue).toBe(1);
    expect(compounder.fdrSurvivor).toBe(false);
    expect(compounder.multiplier).toBe(1);

    expect(compounder.ciLow!).toBeLessThan(0);
    expect(compounder.ciHigh!).toBeGreaterThan(0);
    const ii = r.components.find((c) => c.component === "II")!;
    expect(ii.fdrSurvivor).toBe(true);
    expect(ii.multiplier).toBeCloseTo(1.4, 9);
  });
});
