import { describe, expect, test } from "bun:test";
import {
  REGIME3_DEFAULT_MAX_ITER,
  REGIME3_MIN_OBS,
  regime3States,
} from "../../src/lib/engine/regime-3state";

function mulberry32(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function plantedReturns(): number[] {
  const rng = mulberry32(21);
  const out: number[] = [];
  for (let i = 0; i < 300; i++) out.push(0.001 + 0.01 * gauss(rng));
  for (let i = 0; i < 300; i++) out.push(0.0 + 0.005 * gauss(rng));
  for (let i = 0; i < 300; i++) out.push(-0.002 + 0.02 * gauss(rng));
  return out;
}

describe("regime3States — regime recovery (the planted 900-day cycle)", () => {
  test("bull / sideways / bear recovered in mean order, sticky diagonal, current state bear, honest path", () => {
    const fit = regime3States(plantedReturns());

    expect(fit.states.map((s) => s.label)).toEqual(["bull", "sideways", "bear"]);

    expect(fit.states[0].meanAnnualizedPct!).toBeGreaterThan(15);

    expect(Math.abs(fit.states[1].meanAnnualizedPct!)).toBeLessThan(8);

    expect(fit.states[2].meanAnnualizedPct!).toBeLessThan(-25);

    expect(fit.states[0].volAnnualizedPct!).toBeLessThan(fit.states[2].volAnnualizedPct!);

    expect(fit.currentState).toBe("bear");
    expect(fit.currentStateProbs![2]).toBeGreaterThan(0.6);

    const probSum = fit.currentStateProbs![0] + fit.currentStateProbs![1] + fit.currentStateProbs![2];
    expect(probSum).toBeCloseTo(1, 9);

    for (let i = 0; i < 3; i++) expect(fit.transition![i][i]).toBeGreaterThan(0.5);

    for (let i = 0; i < 3; i++) {
      const rowSum = fit.transition![i][0] + fit.transition![i][1] + fit.transition![i][2];
      expect(rowSum).toBeCloseTo(1, 9);
    }

    expect(fit.path!.length).toBe(900);
    expect(fit.path![0]).toBe("bull");
    expect(fit.path![899]).toBe("bear");

    expect(fit.n).toBe(900);
    expect(fit.logLik).not.toBeNull();
    expect(Number.isFinite(fit.logLik!)).toBe(true);
    expect(fit.iterations).toBeGreaterThanOrEqual(1);
    expect(fit.iterations).toBeLessThanOrEqual(REGIME3_DEFAULT_MAX_ITER);
  });
});

describe("regime3States — the honest abstention", () => {
  test("the pinned constants", () => {
    expect(REGIME3_MIN_OBS).toBe(200);
    expect(REGIME3_DEFAULT_MAX_ITER).toBe(50);
  });

  test("50 returns → every fitted field null, the note names the floor", () => {
    const rng = mulberry32(21);
    const short = Array.from({ length: 50 }, () => 0.001 + 0.01 * gauss(rng));
    const fit = regime3States(short);

    expect(fit.states.map((s) => s.label)).toEqual(["bull", "sideways", "bear"]);
    for (const s of fit.states) {
      expect(s.meanAnnualizedPct).toBeNull();
      expect(s.volAnnualizedPct).toBeNull();
      expect(s.sharePct).toBeNull();
    }
    expect(fit.transition).toBeNull();
    expect(fit.currentStateProbs).toBeNull();
    expect(fit.currentState).toBeNull();
    expect(fit.path).toBeNull();
    expect(fit.logLik).toBeNull();

    expect(fit.n).toBe(50);
    expect(fit.converged).toBe(false);
    expect(fit.iterations).toBe(0);
    expect(fit.note).toContain("REGIME3_MIN_OBS");
    expect(fit.note).toContain("200");
  });

  test("non-finite entries are dropped, counted, never fitted (50 finite + 60 junk → still abstains)", () => {
    const rng = mulberry32(21);
    const holed: Array<number | null> = [
      ...Array.from({ length: 50 }, () => 0.001 + 0.01 * gauss(rng)),
      ...Array.from({ length: 60 }, () => null),
    ];
    const fit = regime3States(holed as number[]);

    expect(fit.n).toBe(50);
    expect(fit.logLik).toBeNull();
    expect(fit.note).toContain("REGIME3_MIN_OBS");
    expect(fit.note).toContain("60");
  });
});

describe("regime3States — determinism (the no-RNG contract)", () => {
  test("two identical runs are deep-equal AND JSON-identical", () => {
    const a = regime3States(plantedReturns());
    const b = regime3States(plantedReturns());
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("regime3States — log-likelihood monotonicity (EM never steps backwards)", () => {
  test("the 30-iterate fit is at least as likely as the 3-iterate fit", () => {
    const returns = plantedReturns();
    const short = regime3States(returns, { maxIter: 3 });
    const long = regime3States(returns, { maxIter: 30 });

    expect(short.logLik).not.toBeNull();
    expect(long.logLik).not.toBeNull();

    expect(long.logLik!).toBeGreaterThanOrEqual(short.logLik! - 1e-6);

    expect(short.iterations).toBe(3);
    expect(short.converged).toBe(false);

    expect(long.iterations).toBeLessThanOrEqual(30);
  });
});
