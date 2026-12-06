import { describe, it, expect } from "bun:test";
import {
  parkinsonVolatility,
  garmanKlassVolatility,
  yangZhangVolatility,
  ohlcVolEnsemble,
  OHLC_VOL_PERIODS_PER_YEAR,
  RANGE_VOL_MIN_OBS,
  YANG_ZHANG_DEFAULT_WINDOW,
} from "../../src/lib/engine/ohlc-volatility";

const hlRatioTwo = Array.from({ length: RANGE_VOL_MIN_OBS }, () => ({ h: 200, l: 100 }));

const gkConstantBars = Array.from({ length: RANGE_VOL_MIN_OBS }, () => ({
  o: 100,
  h: 120,
  l: 100,
  c: 110,
}));

const cA = 1000 * 1.1;
const oB = cA / 1.05;
const barA = { o: 1000, h: 1000 * 1.2, l: 1000 / 1.2, c: cA };
const barB = { o: oB, h: oB * 1.2, l: oB / 1.2, c: oB / 1.1 };

function abBars(count: number): Array<{ o: number; h: number; l: number; c: number }> {
  return Array.from({ length: count }, (_, i) => (i % 2 === 0 ? { ...barA } : { ...barB }));
}

const CLOSE_RETURNS = [0.01, -0.02, 0.015, 0.005, -0.01];

describe("OHLC VOL — pinned contract constants", () => {
  it("exports the 20-bar floor, the 252 trading-year convention and the 20-bar Yang–Zhang window", () => {
    expect(RANGE_VOL_MIN_OBS).toBe(20);
    expect(OHLC_VOL_PERIODS_PER_YEAR).toBe(252);
    expect(YANG_ZHANG_DEFAULT_WINDOW).toBe(20);
  });
});

describe("PARKINSON — hand-derived known answers", () => {
  it("constant h/l = 2.0 bars: σ = √(ln2/4) per day, ×√252 annualised (arithmetic in the fixture comment)", () => {
    expect(parkinsonVolatility(hlRatioTwo, 1)).toBeCloseTo(0.416277305578849, 6);
    expect(parkinsonVolatility(hlRatioTwo)).toBeCloseTo(6.60819736201005, 6);
    expect(parkinsonVolatility(hlRatioTwo, 252)).toBeCloseTo(6.60819736201005, 6);

    const daily = parkinsonVolatility(hlRatioTwo, 1);
    if (daily !== null) {
      expect(daily * Math.sqrt(252)).toBeCloseTo(6.60819736201005, 6);
    }
  });

  it("thin data abstains: 19 bars → null, empty → null (never a guess)", () => {
    const nineteen = Array.from({ length: RANGE_VOL_MIN_OBS - 1 }, () => ({ h: 200, l: 100 }));
    expect(parkinsonVolatility(nineteen)).toBeNull();
    expect(parkinsonVolatility([])).toBeNull();
  });

  it("corrupt bars are dropped and only usable bars count toward the 20 floor", () => {

    const withBadOrder = [
      ...Array.from({ length: RANGE_VOL_MIN_OBS - 1 }, () => ({ h: 200, l: 100 })),
      { h: 100, l: 200 },
    ];
    expect(parkinsonVolatility(withBadOrder)).toBeNull();

    const withZeroLow = [
      ...hlRatioTwo,
      ...Array.from({ length: 5 }, () => ({ h: 200, l: 0 })),
    ];
    expect(parkinsonVolatility(withZeroLow)).toBeCloseTo(6.60819736201005, 6);
  });

  it("a flat series (h = l on every bar) measures exactly 0 — a real measurement, not a fabrication", () => {
    const flat = Array.from({ length: RANGE_VOL_MIN_OBS }, () => ({ h: 100, l: 100 }));
    expect(parkinsonVolatility(flat)).toBe(0);
  });
});

describe("GARMAN–KLASS — hand-derived known answers", () => {
  it("constant o=100,h=120,l=100,c=110 bars: σ² = 0.5·ln²1.2 − (2ln2−1)·ln²1.1 (arithmetic in the fixture comment)", () => {
    expect(garmanKlassVolatility(gkConstantBars, 1)).toBeCloseTo(0.11450530697762, 6);
    expect(garmanKlassVolatility(gkConstantBars)).toBeCloseTo(1.81771539635935, 6);
  });

  it("reads above Parkinson on the same bars — a fact of this vector under the canonical 4·ln2 constant, not a law", () => {
    const gk = garmanKlassVolatility(gkConstantBars);
    const park = parkinsonVolatility(gkConstantBars);
    expect(park).toBeCloseTo(1.73818326674876, 6);
    if (gk !== null && park !== null) {
      expect(gk).toBeGreaterThan(park);
    }
  });

  it("thin data abstains: 19 bars → null, empty → null", () => {
    const nineteen = gkConstantBars.slice(0, RANGE_VOL_MIN_OBS - 1);
    expect(garmanKlassVolatility(nineteen)).toBeNull();
    expect(garmanKlassVolatility([])).toBeNull();
  });

  it("a close outside the high–low range is contradictory and dropped; 20 good + 5 corrupt still hits the hand value", () => {
    const corrupt = { o: 100, h: 120, l: 100, c: 500 };
    const mixed = [...gkConstantBars, ...Array.from({ length: 5 }, () => ({ ...corrupt }))];
    expect(garmanKlassVolatility(mixed)).toBeCloseTo(1.81771539635935, 6);

    const mostlyGood = [
      ...gkConstantBars.slice(0, RANGE_VOL_MIN_OBS - 1),
      { ...corrupt },
    ];
    expect(garmanKlassVolatility(mostlyGood)).toBeNull();
  });

  it("flat o=h=l=c bars → exactly 0", () => {
    const flat = Array.from({ length: RANGE_VOL_MIN_OBS }, () => ({
      o: 100,
      h: 100,
      l: 100,
      c: 100,
    }));
    expect(garmanKlassVolatility(flat)).toBe(0);
  });
});

describe("YANG–ZHANG — hand-derived known answers (full decomposition)", () => {
  it("8-bar alternating vector, window 4 (arithmetic in the fixture comment): u = ±ln1.05, v = ±ln1.1, rs = 2·ln²1.2", () => {

    const bars = abBars(8);
    expect(yangZhangVolatility(bars, 4, 1)).toBeCloseTo(0.25200788433172, 6);
    expect(yangZhangVolatility(bars, 4)).toBeCloseTo(4.00050114221557, 6);

    const daily = yangZhangVolatility(bars, 4, 1);
    if (daily !== null) {
      expect(daily * Math.sqrt(252)).toBeCloseTo(4.00050114221557, 6);
    }
  });

  it("default window 20: the last 20 usable bars are estimated — hand value on the A/B series", () => {

    expect(yangZhangVolatility(abBars(40))).toBeCloseTo(3.92308014795216, 6);
    expect(yangZhangVolatility(abBars(44))).toBeCloseTo(3.92308014795216, 6);

    expect(yangZhangVolatility(abBars(39))).toBeNull();
  });

  it("the 2×window gate binds at any window: 7 bars @ window 4 → null; 8 bars @ window 5 → null", () => {
    expect(yangZhangVolatility(abBars(7), 4)).toBeNull();
    expect(yangZhangVolatility(abBars(8), 5)).toBeNull();
  });

  it("the window must be an integer ≥ 2 (a variance needs ≥ 2 bars)", () => {
    const bars = abBars(8);
    expect(yangZhangVolatility(bars, 1)).toBeNull();
    expect(yangZhangVolatility(bars, 0)).toBeNull();
    expect(yangZhangVolatility(bars, 4.5)).toBeNull();
    expect(yangZhangVolatility(bars, Number.NaN)).toBeNull();
  });

  it("flat o=h=l=c bars (≥ 2×window of them) → exactly 0", () => {
    const flat = Array.from({ length: 2 * YANG_ZHANG_DEFAULT_WINDOW }, () => ({
      o: 100,
      h: 100,
      l: 100,
      c: 100,
    }));
    expect(yangZhangVolatility(flat)).toBe(0);
  });
});

describe("OHLC VOL — input guards (all three estimators)", () => {
  it("an unusable periodsPerYear (0, negative, NaN, Infinity) → null everywhere", () => {
    for (const bad of [0, -252, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(parkinsonVolatility(hlRatioTwo, bad)).toBeNull();
      expect(garmanKlassVolatility(gkConstantBars, bad)).toBeNull();
      expect(yangZhangVolatility(abBars(40), 20, bad)).toBeNull();
    }
  });
});

describe("ENSEMBLE — median, honesty, abstention, never throws", () => {
  it("44 A/B bars: all three estimators run; the median is the MIDDLE value, in percent, with the gap caveat in the note", () => {

    const bars = abBars(44);
    const p = parkinsonVolatility(bars);
    const g = garmanKlassVolatility(bars);
    const y = yangZhangVolatility(bars);
    expect(p).toBeCloseTo(3.47636653349751, 6);
    expect(g).toBeCloseTo(3.98362196867265, 6);
    expect(y).toBeCloseTo(3.92308014795216, 6);

    const r = ohlcVolEnsemble(bars, CLOSE_RETURNS);
    expect(r.annualPct).toBeCloseTo(392.308014795216, 6);
    expect(r.estimator).toBe("yang-zhang");

    if (p !== null && g !== null && y !== null) {
      const sorted = [p, g, y].slice().sort((a, b) => a - b);
      const mid = sorted[1];
      if (mid !== undefined) {
        expect(r.annualPct).toBeCloseTo(mid * 100, 6);
      }
    }

    expect(r.closeVolPct).toBeCloseTo(23.1408729308123, 6);

    expect(r.note).toContain("parkinson");
    expect(r.note).toContain("garman-klass");
    expect(r.note).toContain("yang-zhang");
    expect(r.note).toContain("all three range estimators");
    expect(r.note).toContain("gap-heavy");
    expect(r.note).toContain("BELOW close-to-close volatility");
    expect(r.note).toContain("closeVolPct");
  });

  it("25 A/B bars: yang-zhang abstains; the two-estimator median is the mid-point, honestly labelled \"median\"", () => {

    const r = ohlcVolEnsemble(abBars(25));
    expect(r.annualPct).toBeCloseTo(372.999425108508, 6);
    expect(r.estimator).toBe("median");
    expect(r.note).toContain("Median of parkinson and garman-klass");
    expect(r.note).toContain("yang-zhang abstained");
    expect(r.note).toContain("gap-heavy");
    expect(r.closeVolPct).toBeNull();
  });

  it("a mixed set where only parkinson can run: the headline is that single estimator, labelled as such", () => {

    const bars = [
      ...Array.from({ length: 10 }, () => ({ o: 100, h: 120, l: 100, c: 110 })),
      ...Array.from({ length: 15 }, () => ({ o: 100, h: 120, l: 100, c: 500 })),
    ];
    const r = ohlcVolEnsemble(bars);
    expect(r.annualPct).toBeCloseTo(173.818326674876, 6);
    expect(r.estimator).toBe("parkinson");
    expect(r.note).toContain("Only parkinson");
    expect(r.note).toContain("not a consensus");
    expect(r.note).toContain("garman-klass, yang-zhang abstained");
  });

  it("5 flat bars + close returns: annualPct null with an abstain note; the close vol is still measured", () => {
    const bars = Array.from({ length: 5 }, () => ({ o: 100, h: 100, l: 100, c: 100 }));
    const r = ohlcVolEnsemble(bars, CLOSE_RETURNS);
    expect(r.annualPct).toBeNull();
    expect(r.estimator).toBeNull();
    expect(r.closeVolPct).toBeCloseTo(23.1408729308123, 6);
    expect(r.note).toContain("Abstaining");
    expect(r.note).toContain("closeVolPct");
  });

  it("close returns with fewer than 2 usable values → closeVolPct null, stated in the note", () => {
    const r = ohlcVolEnsemble(abBars(5), [0.01]);
    expect(r.annualPct).toBeNull();
    expect(r.closeVolPct).toBeNull();
    expect(r.note).toContain("fewer than 2");
  });

  it("empty bars and empty returns: everything null, abstain note", () => {
    const r = ohlcVolEnsemble([], []);
    expect(r.annualPct).toBeNull();
    expect(r.estimator).toBeNull();
    expect(r.closeVolPct).toBeNull();
    expect(r.note).toContain("Abstaining");
    expect(r.note.length).toBeGreaterThan(10);
  });

  it("NEVER throws on junk: NaN/zero/negative/mis-ordered bars degrade to abstention; corrupt returns are filtered", () => {
    const junkBars = [
      ...Array.from({ length: 50 }, () => ({
        o: Number.NaN,
        h: Number.NaN,
        l: Number.NaN,
        c: Number.NaN,
      })),
      ...Array.from({ length: 50 }, () => ({ o: 0, h: 0, l: 0, c: 0 })),

      ...Array.from({ length: 50 }, () => ({ o: -100, h: 120, l: -90, c: 110 })),
      ...Array.from({ length: 50 }, () => ({ o: 100, h: 90, l: 120, c: 110 })),
    ];
    const r = ohlcVolEnsemble(junkBars, [Number.POSITIVE_INFINITY, 0.01, -0.01]);
    expect(r.annualPct).toBeNull();
    expect(r.estimator).toBeNull();
    expect(r.note).toContain("Abstaining");

    expect(r.closeVolPct).toBeCloseTo(22.4499443206436, 6);

    expect(ohlcVolEnsemble([], undefined).annualPct).toBeNull();
    expect(ohlcVolEnsemble(abBars(3), [Number.NaN]).closeVolPct).toBeNull();
  });
});
