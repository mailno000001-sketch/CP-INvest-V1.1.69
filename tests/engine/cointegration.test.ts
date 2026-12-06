import { describe, expect, test } from "bun:test";
import { COINT_MIN_OBS, engleGranger } from "../../src/lib/engine/cointegration";
import { gauss } from "../helpers/rng";

function cumsum(xs: number[]): number[] {
  let s = 0;
  return xs.map((v) => (s += v));
}

const N = 400;

function pairData(): { x: number[]; y: number[]; y2: number[] } {
  const g = gauss(33, 2 * N);

  const x = cumsum(g.slice(0, N).map((v) => 0.02 * v));

  const shocks = g.slice(N).map((v) => 0.01 * v);
  const e: number[] = [shocks[0]];
  for (let t = 1; t < N; t++) e[t] = 0.5 * e[t - 1] + shocks[t];

  const w = cumsum(gauss(34, N).map((v) => 0.02 * v));
  const y = x.map((v, i) => 2 * v + e[i]);
  const y2 = x.map((v, i) => 2 * v + w[i]);
  return { x, y, y2 };
}

describe("engleGranger — the true pair (seed 33)", () => {
  test("hedge ratio recovers 2, cointegrated at 5% (ADF beyond even the 1% rail), half-life ≈ 1 day", () => {
    const { x, y } = pairData();
    const r = engleGranger(y, x);
    expect(r.n).toBe(400);

    expect(r.crit5).toBe(-3.34);
    expect(r.crit1).toBe(-3.90);

    expect(r.hedgeRatio).not.toBeNull();
    expect(r.hedgeRatio!).toBeGreaterThanOrEqual(1.95);
    expect(r.hedgeRatio!).toBeLessThanOrEqual(2.05);
    expect(r.alpha).not.toBeNull();
    expect(Math.abs(r.alpha!)).toBeLessThan(0.05);

    expect(r.adfStat).not.toBeNull();
    expect(r.adfStat!).toBeLessThan(-3.34);
    expect(r.adfStat!).toBeLessThan(-3.9);
    expect(r.cointegrated).toBe(true);

    expect(r.halfLifeDays).not.toBeNull();
    expect(Number.isFinite(r.halfLifeDays!)).toBe(true);
    expect(r.halfLifeDays!).toBeGreaterThan(0.5);
    expect(r.halfLifeDays!).toBeLessThan(5);

    expect(r.lastSpread).not.toBeNull();
    expect(Number.isFinite(r.lastSpread!)).toBe(true);
    expect(r.spreadZ).not.toBeNull();
    expect(Number.isFinite(r.spreadZ!)).toBe(true);
    expect(r.note).toContain("COINTEGRATED");
  });

  test("the augmentation lag is honoured: lag 0 and lag 2 both run, both stay cointegrated", () => {
    const { x, y } = pairData();
    const lag0 = engleGranger(y, x, { adfLag: 0 });
    expect(lag0.adfStat).not.toBeNull();
    expect(lag0.cointegrated).toBe(true);
    const lag2 = engleGranger(y, x, { adfLag: 2 });
    expect(lag2.adfStat).not.toBeNull();
    expect(lag2.cointegrated).toBe(true);
  });
});

describe("engleGranger — not cointegrated (random-walk spread)", () => {
  test("the fit exists but the stationarity fails: ADF above the 5% rail, verdict false", () => {
    const { x, y2 } = pairData();
    const r = engleGranger(y2, x);
    expect(r.n).toBe(400);
    expect(r.cointegrated).toBe(false);
    expect(r.adfStat).not.toBeNull();
    expect(r.adfStat!).toBeGreaterThanOrEqual(-3.34);

    expect(r.hedgeRatio).not.toBeNull();
    expect(Number.isFinite(r.hedgeRatio!)).toBe(true);

    expect(r.halfLifeDays === null || r.halfLifeDays! > 5).toBe(true);
    expect(r.spreadZ).not.toBeNull();
    expect(Number.isFinite(r.spreadZ!)).toBe(true);
    expect(r.note).toContain("NOT cointegrated");
  });
});

describe("engleGranger — the honest abstentions and refusals", () => {
  test("the pinned floor", () => {
    expect(COINT_MIN_OBS).toBe(60);
  });

  test("20 points → abstained: nulls across, the floor named, n honest", () => {
    const { x, y } = pairData();
    const r = engleGranger(y.slice(0, 20), x.slice(0, 20));
    expect(r.n).toBe(20);
    expect(r.hedgeRatio).toBeNull();
    expect(r.alpha).toBeNull();
    expect(r.adfStat).toBeNull();
    expect(r.cointegrated).toBeNull();
    expect(r.halfLifeDays).toBeNull();
    expect(r.lastSpread).toBeNull();
    expect(r.spreadZ).toBeNull();
    expect(r.crit5).toBe(-3.34);
    expect(r.crit1).toBe(-3.90);
    expect(r.note).toContain("abstained");
    expect(r.note).toContain("60");
  });

  test("mismatched lengths → refused before alignment", () => {
    const { x, y } = pairData();
    const r = engleGranger(y.slice(0, 399), x);
    expect(r.cointegrated).toBeNull();
    expect(r.hedgeRatio).toBeNull();
    expect(r.n).toBe(0);
    expect(r.note).toContain("differ in length");
  });

  test("a non-finite value fails the pair honestly — never dropped, never bridged", () => {
    const { x, y } = pairData();
    const yNaN = [...y];
    yNaN[100] = Number.NaN;
    const r1 = engleGranger(yNaN, x);
    expect(r1.cointegrated).toBeNull();
    expect(r1.n).toBe(0);
    expect(r1.note).toContain("non-finite");
    const xInf = [...x];
    xInf[250] = Number.POSITIVE_INFINITY;
    const r2 = engleGranger(y, xInf);
    expect(r2.cointegrated).toBeNull();
    expect(r2.note).toContain("non-finite");
  });

  test("empty arrays abstain on the floor; a junk adfLag is refused, a fractional one floors", () => {
    expect(engleGranger([], []).cointegrated).toBeNull();
    const { x, y } = pairData();
    const junk = engleGranger(y, x, { adfLag: Number.NaN });
    expect(junk.cointegrated).toBeNull();
    expect(junk.note).toContain("adfLag");

    expect(engleGranger(y, x, { adfLag: 1.7 })).toEqual(engleGranger(y, x));
  });

  test("an adfLag with no residual degrees of freedom abstains the ADF but keeps the hedge ratio", () => {
    const { x, y } = pairData();
    const r = engleGranger(y, x, { adfLag: 200 });
    expect(r.hedgeRatio).not.toBeNull();
    expect(r.adfStat).toBeNull();
    expect(r.cointegrated).toBeNull();
    expect(r.note).toContain("degrees of freedom");
  });
});

describe("engleGranger — determinism", () => {
  test("two runs deep-equal, every field; the same at a non-default lag", () => {
    const { x, y } = pairData();
    expect(engleGranger(y, x)).toEqual(engleGranger(y, x));
    expect(engleGranger(y, x, { adfLag: 2 })).toEqual(engleGranger(y, x, { adfLag: 2 }));
  });
});
