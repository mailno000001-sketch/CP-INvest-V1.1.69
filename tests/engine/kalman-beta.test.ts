import { describe, expect, test } from "bun:test";
import { kalmanBeta, KALMAN_BETA_MIN_OBS } from "../../src/lib/engine/kalman-beta";
import { gauss } from "../helpers/rng";

const DRAWS = gauss(11, 800);
const MARKET = DRAWS.slice(0, 400).map((v) => v * 0.015);
const NOISE = DRAWS.slice(400).map((v) => v * 0.004);

function sliceMean(xs: Array<number | null>, from: number, to: number): number {
  const v = xs.slice(from, to + 1).filter((x): x is number => x !== null);
  return v.reduce((s, x) => s + x, 0) / v.length;
}

describe("kalmanBeta — constant beta recovery (seed 11, true beta 1.3, DEFAULT opts)", () => {
  const stock = MARKET.map((m, i) => 1.3 * m + NOISE[i]);
  const r = kalmanBeta(MARKET, stock);

  test("the pinned floor constant", () => {
    expect(KALMAN_BETA_MIN_OBS).toBe(30);
  });

  test("betaFinal and betaMean within [1.2, 1.4] — the 1.3 recovered", () => {
    expect(r.betaFinal).not.toBeNull();
    expect(r.betaFinal!).toBeGreaterThanOrEqual(1.2);
    expect(r.betaFinal!).toBeLessThanOrEqual(1.4);
    expect(r.betaMean).not.toBeNull();
    expect(r.betaMean!).toBeGreaterThanOrEqual(1.2);
    expect(r.betaMean!).toBeLessThanOrEqual(1.4);
  });

  test("betaSeries length 400; innovationVar finite positive; |alphaFinal| < 0.01", () => {
    expect(r.betaSeries.length).toBe(400);
    expect(r.nUsed).toBe(400);
    expect(r.innovationVar).not.toBeNull();
    expect(Number.isFinite(r.innovationVar!)).toBe(true);
    expect(r.innovationVar!).toBeGreaterThan(0);
    expect(r.alphaFinal).not.toBeNull();
    expect(Math.abs(r.alphaFinal!)).toBeLessThan(0.01);
  });
});

describe("kalmanBeta — beta drift (1.0 for 200 bars, then 1.6; same seeded recipe)", () => {

  const stock = MARKET.map((m, i) => (i < 200 ? 1.0 : 1.6) * m + NOISE[i]);
  const r = kalmanBeta(MARKET, stock, { obsVar: 1.6e-5 });

  test("mean of betaSeries[0..149] within [0.85, 1.15] — the early regime reads its own beta", () => {
    const early = sliceMean(r.betaSeries, 0, 149);
    expect(early).toBeGreaterThanOrEqual(0.85);
    expect(early).toBeLessThanOrEqual(1.15);
  });

  test("mean of betaSeries[250..399] within [1.45, 1.75] — the drift is tracked, not just survived", () => {
    const late = sliceMean(r.betaSeries, 250, 399);
    expect(late).toBeGreaterThanOrEqual(1.45);
    expect(late).toBeLessThanOrEqual(1.75);
  });

  test("betaFinal closer to 1.6 than to 1.0", () => {
    expect(r.betaFinal).not.toBeNull();
    expect(Math.abs(r.betaFinal! - 1.6)).toBeLessThan(Math.abs(r.betaFinal! - 1.0));
  });

  test("the series is complete — 400 slots, 400 consumed", () => {
    expect(r.betaSeries.length).toBe(400);
    expect(r.nUsed).toBe(400);
  });
});

describe("kalmanBeta — the honest abstentions", () => {
  const stock = MARKET.map((m, i) => 1.3 * m + NOISE[i]);

  test("10 finite pairs → all nulls, note names the floor", () => {
    const r = kalmanBeta(MARKET.slice(0, 10), stock.slice(0, 10));
    expect(r.betaSeries.length).toBe(10);
    expect(r.betaSeries.every((v) => v === null)).toBe(true);
    expect(r.betaFinal).toBeNull();
    expect(r.betaMean).toBeNull();
    expect(r.innovationVar).toBeNull();
    expect(r.alphaFinal).toBeNull();
    expect(r.nUsed).toBe(10);
    expect(r.note).toContain("KALMAN_BETA_MIN_OBS");
    expect(r.note).toContain("30");
  });

  test("length mismatch (n vs n−1) → abstain", () => {
    const r = kalmanBeta(MARKET, stock.slice(0, 399));
    expect(r.betaSeries.every((v) => v === null)).toBe(true);
    expect(r.betaFinal).toBeNull();
    expect(r.betaMean).toBeNull();
    expect(r.innovationVar).toBeNull();
    expect(r.alphaFinal).toBeNull();
    expect(r.nUsed).toBe(0);
    expect(r.note).toContain("mismatch");
  });

  test("a NaN pair mid-series → that slot null, the fit proceeds (nUsed = 399)", () => {
    const holed = [...stock];
    holed[200] = Number.NaN;
    const r = kalmanBeta(MARKET, holed);
    expect(r.betaSeries.length).toBe(400);
    expect(r.betaSeries[200]).toBeNull();
    expect(r.nUsed).toBe(399);
    expect(r.betaFinal).not.toBeNull();
    expect(r.betaMean).not.toBeNull();
  });
});

describe("kalmanBeta — determinism", () => {
  test("two runs on the same inputs deep-equal (no clock, no randomness)", () => {
    const stock = MARKET.map((m, i) => 1.3 * m + NOISE[i]);
    const a = kalmanBeta(MARKET, stock);
    const b = kalmanBeta(MARKET, stock);
    expect(a).toEqual(b);

    const holed = [...stock];
    holed[7] = Number.NaN;
    const c = kalmanBeta(MARKET, holed, { delta: 5e-4, obsVar: 2e-5 });
    const d = kalmanBeta(MARKET, holed, { delta: 5e-4, obsVar: 2e-5 });
    expect(c).toEqual(d);
  });
});
