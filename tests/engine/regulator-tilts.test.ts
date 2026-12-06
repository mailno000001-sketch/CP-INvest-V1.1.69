import { describe, expect, test } from "bun:test";
import {
  regulatorTilt,
  MIN_ALIGNED_POINTS,
  DEFAULT_MAX_LAG,
  GRANGER_GATE_P,
  MOMENTUM_WINDOW,
  TILT_UNIT,
  TILT_LIMIT,
  type SeriesPoint,
} from "../../src/lib/engine/regulator-tilts";
import { gauss } from "../helpers/rng";

function monthKeys(n: number): string[] {
  const keys: string[] = [];
  let y = 2021;
  let m = 1;
  for (let i = 0; i < n; i++) {
    keys.push(`${y}-${m < 10 ? "0" + m : String(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return keys;
}

function levelsFromGrowth(g: number[], start: number): number[] {
  const out: number[] = [start];
  for (let j = 1; j < g.length; j++) out.push(out[j - 1] * (1 + g[j] / 100));
  return out;
}

function toPoints(keys: string[], values: number[]): SeriesPoint[] {
  return keys.map((dateKey, i) => ({ dateKey, value: values[i] }));
}

function leadFixture(nMonths: number): { series: SeriesPoint[]; target: SeriesPoint[] } {
  const keys = monthKeys(nMonths);
  const regDraws = gauss(20260101, nMonths);
  const tgtDraws = gauss(777001, nMonths);
  const g: number[] = new Array<number>(nMonths).fill(0);
  const tg: number[] = new Array<number>(nMonths).fill(0);
  for (let j = 1; j < nMonths; j++) g[j] = 1.2 + 2.0 * regDraws[j];
  g[nMonths - 3] = 2.0;
  g[nMonths - 2] = 2.5;
  g[nMonths - 1] = 3.0;
  tg[1] = 0.6;
  for (let j = 2; j < nMonths; j++) tg[j] = 0.8 * g[j - 1] + 0.5 * tgtDraws[j];
  return {
    series: toPoints(keys, levelsFromGrowth(g, 100)),
    target: toPoints(keys, levelsFromGrowth(tg, 1000)),
  };
}

function cumsum(xs: number[]): number[] {
  let s = 0;
  return xs.map((v) => (s += v));
}

function independentWalkPoints(): { series: SeriesPoint[]; target: SeriesPoint[] } {
  const draws = gauss(7, 800);
  const x2 = cumsum(draws.slice(0, 400));
  const y2 = cumsum(draws.slice(400));
  const keys = monthKeys(401);

  const series = toPoints(keys, levelsFromGrowth([0].concat(x2.map((v) => v / 10)), 100));
  const target = toPoints(keys, levelsFromGrowth([0].concat(y2.map((v) => v / 10)), 1000));
  return { series, target };
}

describe("REGULATOR TILTS — the Granger gate", () => {
  test("a clear 1-period lead earns a +1.0 tilt with positive momentum (hand-computed sign)", () => {
    const { series, target } = leadFixture(60);
    const r = regulatorTilt({ family: "SIAM", series, target, positiveIsBullish: true });

    expect(r.grangerPass).toBe(true);

    expect(r.tilt).toBe(1);
    expect(r.direction).toBe("positive");
    expect(r.verdict).toContain("BULLISH");
    expect(r.verdict).toContain("+1.0");
    expect(r.verdict).toContain("SIAM");

    const all = r.notes.join(" | ");
    expect(all).toContain("correlation is not causation — the Granger gate is a necessary condition, not proof");
    expect(all).toContain("59 growth observations");
    expect(all).toContain("56 Granger design rows");
    expect(all).toContain("lag 3");
    expect(all).toContain("positiveIsBullish = true");
  });

  test("independent series → no lead → tilt null and the 'never earns a tilt' verdict", () => {
    const { series, target } = independentWalkPoints();
    const r = regulatorTilt({ family: "AMFI", series, target, positiveIsBullish: true, maxLag: 2 });

    expect(r.grangerPass).toBe(false);
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("fails to lead and never earns a tilt");

    const all = r.notes.join(" | ");
    expect(all).toContain("400 growth observations");
    expect(all).toContain("398 Granger design rows");
    expect(all).toContain("lag 2");
    expect(all).toContain("correlation is not causation — the Granger gate is a necessary condition, not proof");
  });

  test("fewer than 24 aligned points → abstain BEFORE testing (grangerPass null, never false)", () => {
    const { series, target } = leadFixture(20);
    const r = regulatorTilt({ family: "NPCI", series, target, positiveIsBullish: true });
    expect(r.grangerPass).toBeNull();
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("ABSTAINS");
    expect(r.notes.join(" | ")).toContain("< 24");
  });

  test("positiveIsBullish = false flips the tilt's sign, not the regulator's own momentum", () => {
    const { series, target } = leadFixture(60);
    const r = regulatorTilt({ family: "PPAC", series, target, positiveIsBullish: false });

    expect(r.grangerPass).toBe(true);
    expect(r.tilt).toBe(-1);
    expect(r.direction).toBe("positive");
    expect(r.verdict).toContain("BEARISH");
    expect(r.verdict).toContain("-1.0");
    expect(r.verdict).toContain("positiveIsBullish = false");
  });
});

describe("REGULATOR TILTS — honest edges (never throws, never fabricates)", () => {
  test("empty series → abstain with grangerPass null", () => {
    const r = regulatorTilt({ family: "TRAI", series: [], target: [], positiveIsBullish: true });
    expect(r.grangerPass).toBeNull();
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("ABSTAINS");
  });

  test("a NaN value refuses the whole run — never dropped, never bridged", () => {
    const { series, target } = leadFixture(60);
    const poisoned = series.slice();
    poisoned[7] = { dateKey: poisoned[7].dateKey, value: Number.NaN };
    const r = regulatorTilt({ family: "CEA", series: poisoned, target, positiveIsBullish: true });
    expect(r.grangerPass).toBeNull();
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("ABSTAINS");
    expect(r.notes.join(" | ")).toContain("non-finite");
  });

  test("junk maxLag is refused, never silently repaired into the default 3", () => {
    const { series, target } = leadFixture(60);
    const r = regulatorTilt({ family: "IMD", series, target, positiveIsBullish: true, maxLag: 0 });
    expect(r.grangerPass).toBeNull();
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("ABSTAINS");
    expect(r.verdict).toContain("never silently repaired");
  });

  test("24 aligned points pass the engine's floor but the reused screen's own minObs still abstains → grangerPass stays null", () => {

    const { series, target } = leadFixture(24);
    const r = regulatorTilt({ family: "SIAM", series, target, positiveIsBullish: true });
    expect(r.grangerPass).toBeNull();
    expect(r.tilt).toBeNull();
    expect(r.direction).toBeNull();
    expect(r.verdict).toContain("ABSTAINS");
    expect(r.notes.join(" | ")).toContain("design rows");
  });

  test("pinned constants: the 24-point floor, lag-3 default, 0.10 gate, 3-period momentum, ±1.5 tilt limit", () => {
    expect(MIN_ALIGNED_POINTS).toBe(24);
    expect(DEFAULT_MAX_LAG).toBe(3);
    expect(GRANGER_GATE_P).toBe(0.1);
    expect(MOMENTUM_WINDOW).toBe(3);
    expect(TILT_UNIT).toBe(1);
    expect(TILT_LIMIT).toBe(1.5);
  });
});
