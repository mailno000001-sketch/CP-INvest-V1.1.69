import { describe, expect, test } from "bun:test";
import {
  deriveDcfDefaults,
  runDcf,
  buildDcfBundle,
  buildReverseDcf,
  buildMarginOfSafety,
  cheapFairExpensive,
  DCF_DISCLAIMER,
  deriveDiscountRate,
  sizeBucketOf,
} from "../../src/lib/engine/dcf";
import { compounder, compounderProfile, bankYears, bankProfile, lossMakerYears, cyclicalYears, cyclicalProfile, fy, profile } from "./fixtures";
import type { DcfInputs } from "../../src/lib/engine/types";

const INPUTS: DcfInputs = {
  growthPct: 10,
  ebitMarginPct: 20,
  taxRatePct: 25,
  reinvestmentPct: 40,
  waccPct: 12,
  terminalGrowthPct: 4,
  projectionYears: 10,
};

function referenceIndustrialDcf(rev0: number, nd: number, inp: DcfInputs) {
  const g = inp.growthPct / 100;
  const wacc = inp.waccPct / 100;
  const gT = inp.terminalGrowthPct / 100;
  let pvExplicit = 0;
  let fcfN = 0;
  let revenueN = 0;
  for (let t = 1; t <= inp.projectionYears; t++) {
    const revenue = rev0 * Math.pow(1 + g, t);
    const nopat = revenue * (inp.ebitMarginPct / 100) * (1 - inp.taxRatePct / 100);
    const fcf = nopat * (1 - inp.reinvestmentPct / 100);
    pvExplicit += fcf / Math.pow(1 + wacc, t);
    fcfN = fcf;
    revenueN = revenue;
  }
  const tv = (fcfN * (1 + gT)) / (wacc - gT);
  const pvTerminal = tv / Math.pow(1 + wacc, inp.projectionYears);
  const ev = pvExplicit + pvTerminal;
  const equity = ev - nd;
  return { pvExplicit, tv, pvTerminal, ev, equity, revenueN, fcfN };
}

describe("deriveDcfDefaults", () => {
  test("industrial: growth anchor from 5-yr revenue CAGR, clamped 2–16%", () => {
    const fys = compounder();
    const d = deriveDcfDefaults(compounderProfile(), fys);
    expect(d.base.growthPct).toBeCloseTo(15, 1);
    expect(d.base.ebitMarginPct).toBeCloseTo(20, 1);
    expect(d.base.taxRatePct).toBeGreaterThan(0);
    expect(d.base.terminalGrowthPct).toBe(4);
    expect(d.base.projectionYears).toBe(10);
    expect(d.rationale.length).toBeGreaterThan(3);
    expect(d.rationale.join(" ")).toContain("clamped");
  });
  test("bear/bull bracket the base case with documented offsets", () => {
    const d = deriveDcfDefaults(compounderProfile(), compounder());
    expect(d.bear.growthPct).toBeCloseTo(Math.max(d.base.growthPct - 4, 0), 1);
    expect(d.bear.ebitMarginPct).toBeCloseTo(d.base.ebitMarginPct * 0.85, 1);
    expect(d.bear.terminalGrowthPct).toBe(3);
    expect(d.bull.terminalGrowthPct).toBe(4.5);
  });
  test("cyclical: EBIT margin normalised to 3-yr average", () => {
    const fys = cyclicalYears();
    const d = deriveDcfDefaults(cyclicalProfile(), fys);

    expect(d.base.ebitMarginPct).toBeCloseTo(18, 1);
    expect(d.rationale.join(" ")).toContain("normalised");
  });
  test("financial: growth anchored on PAT CAGR; retention from payout", () => {
    const d = deriveDcfDefaults(bankProfile(), bankYears());

    expect(d.base.growthPct).toBeGreaterThan(10);
    expect(d.base.reinvestmentPct).toBeGreaterThan(50);
    expect(d.rationale.join(" ")).toContain("retention");
  });
  test("WACC size buckets: large 11.5 / mid 12 / small 13.5", () => {
    const fys = compounder();
    const big = deriveDcfDefaults(compounderProfile({ marketCapCr: 200000 }), fys);
    const mid = deriveDcfDefaults(compounderProfile({ marketCapCr: 50000 }), fys);
    const small = deriveDcfDefaults(compounderProfile({ marketCapCr: 2000 }), fys);
    expect(big.base.waccPct).toBe(11.5);
    expect(mid.base.waccPct).toBe(12);
    expect(small.base.waccPct).toBe(13.5);
  });
});

describe("runDcf (industrial FCF model)", () => {
  const fys = [
    fy({ fiscalYear: "FY2025", year: 2025, revenue: 1000, ebit: 200, ebitda: 250, pat: 150, equity: 800, shares: 10, totalDebt: 300, cash: 100, fcf: 120 }),
  ];
  const prof = profile({ marketCapCr: 2000, price: 200 });

  test("explicit-period arithmetic matches an independent implementation", () => {
    const res = runDcf(prof, fys, INPUTS, "base");
    const nd = 300 - 100;
    const ref = referenceIndustrialDcf(1000, nd, INPUTS);
    expect(res.rows).toHaveLength(10);
    expect(res.baseRevenue).toBe(1000);
    expect(res.netDebt).toBe(nd);
    expect(res.pvExplicit).toBeCloseTo(ref.pvExplicit, 0);
    expect(res.terminalValue).toBeCloseTo(ref.tv, 0);
    expect(res.pvTerminal).toBeCloseTo(ref.pvTerminal, 0);
    expect(res.enterpriseValue).toBeCloseTo(ref.ev, 0);
    expect(res.equityValue).toBeCloseTo(ref.equity, 0);
    expect(res.perShare).toBeCloseTo(ref.equity / 10, 0);
    expect(res.upsidePct).toBeCloseTo(((ref.equity / 10 - 200) / 200) * 100, 0);
  });
  test("row-level checks: year 1 revenue/EBIT/NOPAT/FCF/discount factor", () => {
    const res = runDcf(prof, fys, INPUTS, "base");
    const r1 = res.rows[0];
    expect(r1.year).toBe(1);
    expect(r1.revenue).toBeCloseTo(1100, 4);
    expect(r1.ebit).toBeCloseTo(220, 4);
    expect(r1.nopat).toBeCloseTo(165, 4);
    expect(r1.fcf).toBeCloseTo(99, 4);
    expect(r1.discountFactor).toBeCloseTo(1 / 1.12, 6);
    expect(r1.pvFcf).toBeCloseTo(99 / 1.12, 4);

    expect(r1.reinvestment).toBeCloseTo(66, 4);
  });
  test("per-share requires shares; upside requires a positive price", () => {
    const noShares = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1000, ebit: 200, pat: 150, equity: 800, shares: null, totalDebt: 300, cash: 100 })];
    const res = runDcf(prof, noShares, INPUTS, "base");
    expect(res.perShare).toBeNull();
    expect(res.upsidePct).toBeNull();
    expect(res.equityValue).toBeGreaterThan(0);
  });
  test("REFUSAL: no revenue base → zero value with explanatory note (never fabricated)", () => {
    const res = runDcf(prof, [fy({ revenue: null })], INPUTS, "base");
    expect(res.enterpriseValue).toBe(0);
    expect(res.perShare).toBeNull();
    expect(res.notes.join(" ")).toContain("refuses to value");
  });
  test("sanitize guarantees WACC clears terminal growth (defensive refusal unreachable by design)", () => {

    const res = runDcf(prof, fys, { ...INPUTS, waccPct: 12, terminalGrowthPct: 11.8 }, "base");
    expect(res.inputs.terminalGrowthPct).toBeLessThanOrEqual(Math.min(6, res.inputs.waccPct - 1.5));
    expect(res.enterpriseValue).toBeGreaterThan(0);
  });
  test("REFUSAL: assumptions leaving no positive equity value → no negative 'intrinsic value'", () => {

    const heavyDebt = [fy({ fiscalYear: "FY2025", year: 2025, revenue: 1000, ebit: 40, pat: 20, equity: 100, shares: 10, totalDebt: 5000, cash: 0 })];
    const res = runDcf(prof, heavyDebt, { ...INPUTS, ebitMarginPct: 4, reinvestmentPct: 90 }, "base");
    expect(res.perShare).toBeNull();
    expect(res.notes.join(" ")).toContain("no positive equity value");
  });
  test("sanitize clamps out-of-range user inputs", () => {
    const res = runDcf(prof, fys, { ...INPUTS, growthPct: 99, waccPct: 2, terminalGrowthPct: 9, projectionYears: 40, taxRatePct: 90 }, "base");

    expect(res.inputs.growthPct).toBeLessThanOrEqual(35);
    expect(res.inputs.growthPct).toBeGreaterThanOrEqual(-8);
    expect(res.inputs.waccPct).toBeGreaterThanOrEqual(6);
    expect(res.inputs.terminalGrowthPct).toBeLessThan(res.inputs.waccPct);
    expect(res.inputs.projectionYears).toBeLessThanOrEqual(15);
    expect(res.inputs.taxRatePct).toBeLessThanOrEqual(40);

    expect(res.inputs.terminalGrowthPct).toBeLessThanOrEqual(Math.min(6, res.inputs.waccPct - 1.5));
  });
  test("terminal-value dominance note is always emitted", () => {
    const res = runDcf(prof, fys, INPUTS, "base");
    expect(res.notes.join(" ")).toContain("Terminal value is");
    expect(res.notes.join(" ")).toContain("% of enterprise value");
  });
});

describe("runDcf (lender residual-income model)", () => {
  const bankFys = bankYears({ years: 2, startEquity: 100, roePct: 18, payoutPct: 20, shares: 10 });

  const oneYear = [bankFys[0]];
  const prof = bankProfile({ marketCapCr: 200, price: 20 });
  const inp: DcfInputs = {
    growthPct: 12, ebitMarginPct: 999, taxRatePct: 999,
    reinvestmentPct: 60, waccPct: 12, terminalGrowthPct: 4, projectionYears: 10,
  };

  test("ROE* = growth ÷ retention; residual income discounted at WACC", () => {
    const res = runDcf(prof, oneYear, inp, "base");
    const r = 0.12;
    const g = 0.12;
    const retention = 0.6;
    const roeStar = g / retention;
    let book = 100;
    let pvExplicit = 0;
    let riN = 0;
    for (let t = 1; t <= 10; t++) {
      const ri = (roeStar - r) * book;
      riN = ri;
      pvExplicit += ri / Math.pow(1 + r, t);
      book = book * (1 + g);
    }
    const tv = (riN * 1.04) / (r - 0.04);
    const pvTerminal = tv / Math.pow(1 + r, 10);
    const equity = 100 + pvExplicit + pvTerminal;

    expect(res.rows).toHaveLength(10);
    expect(res.equityValue).toBeCloseTo(equity, 0);
    expect(res.perShare).toBeCloseTo(equity / 10, 1);

    expect(res.notes.join(" ")).toContain("not used for lenders");
    expect(res.notes.join(" ")).toContain("ROE*");
  });
  test("rows show earnings = ROE* × book and payout = 1 − retention", () => {
    const res = runDcf(prof, oneYear, inp, "base");
    const r1 = res.rows[0];

    expect(r1.nopat).toBeCloseTo(20, 4);
    expect(r1.reinvestment).toBeCloseTo(12, 4);
    expect(r1.fcf).toBeCloseTo(8, 4);
    expect(r1.pvFcf).toBeCloseTo(8 / 1.12, 4);
    expect(r1.revenue).toBeNull();
  });
  test("REFUSAL: no book value → refuses", () => {
    const res = runDcf(prof, [fy({ equity: null })], inp, "base");
    expect(res.perShare).toBeNull();
    expect(res.notes.join(" ")).toContain("refuses to value");
  });
  test("REFUSAL: book-parity collapse when ROE* far below the hurdle", () => {

    const res = runDcf(prof, oneYear, { ...inp, growthPct: 2, waccPct: 12 }, "bear");
    expect(res.equityValue).toBeLessThan(50);
    expect(res.perShare).toBeNull();
    expect(res.notes.join(" ")).toContain("collapses toward book");
  });
});

describe("buildDcfBundle", () => {
  test("assembles bear/base/bull with editable-inputs list and disclaimer", () => {
    const bundle = buildDcfBundle(compounderProfile(), compounder());
    expect(bundle.scenarios.map((s) => s.name)).toEqual(["bear", "base", "bull"]);
    expect(bundle.results.bear.scenario).toBe("bear");
    expect(bundle.results.base.scenario).toBe("base");
    expect(bundle.results.bull.scenario).toBe("bull");
    expect(bundle.financial).toBe(false);
    expect(bundle.method).toContain("FCF DCF");
    expect(bundle.assumptions[bundle.assumptions.length - 1]).toBe(DCF_DISCLAIMER);
    expect(bundle.inputsEditable).toContain("waccPct");
    expect(bundle.disclaimer).toContain("NOT guarantees");
  });
  test("financial bundle uses the residual-income method label", () => {
    const bundle = buildDcfBundle(bankProfile(), bankYears());
    expect(bundle.financial).toBe(true);
    expect(bundle.method).toContain("Residual-income");
  });
  test("user overrides win over defaults", () => {
    const bundle = buildDcfBundle(compounderProfile(), compounder(), {
      base: { waccPct: 15, growthPct: 5 },
    });
    expect(bundle.results.base.inputs.waccPct).toBe(15);
    expect(bundle.results.base.inputs.growthPct).toBe(5);

    expect(bundle.results.bear.inputs.waccPct).not.toBe(15);
  });
});

describe("buildReverseDcf", () => {
  test("REFUSAL: no market data → Cannot assess", () => {
    const res = buildReverseDcf(compounderProfile({ marketCapCr: null, price: null }), compounder());
    expect(res.requiredGrowthPct).toBeNull();
    expect(res.verdict).toBe("Cannot assess");
    expect(res.justification).toContain("refuses");
  });
  test("fairly-priced compounder → solved growth ≈ 14.5% with 'Priced for excellence'", () => {

    const res = buildReverseDcf(compounderProfile({ marketCapCr: 300, price: 30 }), compounder());
    expect(res.requiredGrowthPct).toBeCloseTo(14.5, 0);
    expect(res.verdict).toBe("Priced for excellence");
    expect(res.deliveredRevenueCagr10y).toBeCloseTo(15, 0);
    expect(res.justification).toContain("To justify today's price");
    expect(res.impliedAssumptions.length).toBeGreaterThan(0);
  });
  test("absurd valuation → 'Priced for unrealistic growth' (solver cannot reconcile)", () => {
    const res = buildReverseDcf(compounderProfile({ marketCapCr: 150000, price: 15000 }), compounder());
    const v = res.verdict;

    expect(v === "Priced for unrealistic growth" || (res.requiredGrowthPct !== null && res.requiredGrowthPct > 25)).toBe(true);
  });
  test("very cheap price → 'Price implies decline' (value even at −8%/yr exceeds the market cap)", () => {
    const res = buildReverseDcf(compounderProfile({ marketCapCr: 50, price: 5 }), compounder());
    expect(res.verdict).toBe("Price implies decline");
    expect(res.why).toContain("banking on decline");
  });
  test("solved growth actually reproduces the market cap when fed back", () => {

    const prof = compounderProfile({ marketCapCr: 300, price: 30 });
    const fys = compounder();
    const res = buildReverseDcf(prof, fys);
    expect(res.requiredGrowthPct).not.toBeNull();
    expect(res.requiredGrowthPct).toBeCloseTo(14.5, 0);
    if (res.requiredGrowthPct !== null) {
      const defaults = deriveDcfDefaults(prof, fys);
      const rerun = runDcf(prof, fys, { ...defaults.base, growthPct: res.requiredGrowthPct }, "base");
      expect(rerun.equityValue).toBeCloseTo(300, -2.5);
    }
  });
});

describe("buildMarginOfSafety", () => {
  const fys = compounder();
  const mkBundle = (mcap: number, price: number) =>
    buildDcfBundle(compounderProfile({ marketCapCr: mcap, price }), fys);

  test("verdict 'Wide margin of safety' when the bear case alone clears +20%", () => {

    const bundle = mkBundle(120, 12);
    const mos = buildMarginOfSafety(compounderProfile({ marketCapCr: 120, price: 12 }), bundle, null, "");
    expect(mos.verdict).toBe("Wide margin of safety");
    expect(mos.mosConservativePct).not.toBeNull();
    if (mos.mosConservativePct !== null) expect(mos.mosConservativePct).toBeGreaterThanOrEqual(20);

    expect(mos.uncertaintyWhy.length).toBeGreaterThan(0);
    expect(mos.uncertaintyWhy).toContain("capped at ±80%");
  });
  test("verdict 'Fair margin of safety' in the middle band (base MOS ≥ 10, conservative < 20)", () => {
    const bundle = mkBundle(250, 25);
    const mos = buildMarginOfSafety(compounderProfile({ marketCapCr: 250, price: 25 }), bundle, null, "");
    expect(mos.verdict).toBe("Fair margin of safety");
    expect(mos.mosBasePct).not.toBeNull();
    if (mos.mosBasePct !== null) expect(mos.mosBasePct).toBeGreaterThanOrEqual(10);

    expect(mos.uncertaintyHigh).toBe(true);
    expect(mos.uncertaintyWhy).toContain("dominate");
  });
  test("verdict 'Thin or negative margin' when price is far above value", () => {
    const bundle = mkBundle(150000, 15000);
    const mos = buildMarginOfSafety(compounderProfile({ marketCapCr: 150000, price: 15000 }), bundle, null, "");
    expect(mos.verdict).toBe("Thin or negative margin");

    expect(mos.mosBasePct).not.toBeNull();
    if (mos.mosBasePct !== null) expect(mos.mosBasePct).toBeGreaterThanOrEqual(-80);
  });
  test("negative or refused per-share values are excluded (a refusal, not a number)", () => {
    const bundle = buildDcfBundle(
      profile({ marketCapCr: 150000, price: 15000 }),
      [fy({ year: 2025, revenue: 1000, ebit: 20, pat: 10, equity: 50, shares: 10, totalDebt: 5000, cash: 0 })],
      { base: { ebitMarginPct: 2, reinvestmentPct: 90 } },
    );
    const mos = buildMarginOfSafety(profile({ marketCapCr: 150000, price: 15000 }), bundle, 5, "");
    expect(mos.basePerShare).toBeNull();
    expect(mos.mosBasePct).toBeNull();
    expect(mos.verdict).toBe("Cannot assess");
    expect(mos.uncertaintyHigh).toBe(true);
    expect(mos.uncertaintyWhy).toContain("total");
  });
});

describe("cheapFairExpensive", () => {
  test("Cheap when conservative MOS ≥ 15", () => {
    expect(cheapFairExpensive(30, 20)).toBe("Cheap");
    expect(cheapFairExpensive(30, 15)).toBe("Cheap");
  });
  test("Fair within tolerance (base MOS ≥ −10)", () => {
    expect(cheapFairExpensive(0, 0)).toBe("Fair");
    expect(cheapFairExpensive(-10, null)).toBe("Fair");
  });
  test("Expensive below tolerance", () => {
    expect(cheapFairExpensive(-11, null)).toBe("Expensive");
    expect(cheapFairExpensive(-50, -20)).toBe("Expensive");
  });
  test("Cannot assess when base MOS unavailable", () => {
    expect(cheapFairExpensive(null, 20)).toBe("Cannot assess");
  });
  test("missing conservative MOS falls back to base", () => {

    expect(cheapFairExpensive(20, null)).toBe("Cheap");

    expect(cheapFairExpensive(5, null)).toBe("Fair");
  });
});

describe("hostile-input robustness", () => {
  test("empty financials, loss-maker, and all-null rows never throw", () => {
    expect(() => runDcf(profile(), [], INPUTS, "base")).not.toThrow();
    expect(() => runDcf(profile(), lossMakerYears(), INPUTS, "base")).not.toThrow();
    expect(() => runDcf(profile(), [fy()], INPUTS, "base")).not.toThrow();
    expect(() => buildDcfBundle(profile(), lossMakerYears())).not.toThrow();
    expect(() => buildReverseDcf(profile({ marketCapCr: 1 }), lossMakerYears())).not.toThrow();
  });
  test("loss-maker with no revenue growth produces refusal or a documented note, not a crash", () => {
    const res = runDcf(profile({ marketCapCr: 100 }), lossMakerYears(), INPUTS, "base");
    expect(res.perShare === null || typeof res.perShare === "number").toBe(true);
    expect(res.notes.length).toBeGreaterThan(0);
  });
});

describe("deriveDiscountRate — live derivation & static fallback", () => {
  test("live: gsec + 7.0% India ERP + size premium, per bucket, exact 1dp math", () => {
    const large = deriveDiscountRate(6.9, "large");
    expect(large).toEqual({ discountPct: 13.9, source: "live", components: "6.9% 10Y G-sec + 7.0% India ERP = 13.9%" });
    const mid = deriveDiscountRate(6.9, "mid");
    expect(mid).toEqual({ discountPct: 14.9, source: "live", components: "6.9% 10Y G-sec + 7.0% India ERP + 1.0% mid-cap premium = 14.9%" });
    const small = deriveDiscountRate(6.9, "small");
    expect(small).toEqual({ discountPct: 16.4, source: "live", components: "6.9% 10Y G-sec + 7.0% India ERP + 2.5% small-cap premium = 16.4%" });
  });

  test("live rounding: a 6.94% yield is stated as 6.9% and the sum uses the rounded leg", () => {
    const r = deriveDiscountRate(6.94, "mid");
    expect(r.discountPct).toBe(14.9);
    expect(r.components).toContain("6.9% 10Y G-sec");
    expect(r.components).toContain("= 14.9%");
  });

  test("static fallback when the yield is null — the old size-bucket proxy, honestly labelled", () => {
    for (const [bucket, pct] of [["large", 11.5], ["mid", 12], ["small", 13.5]] as const) {
      const r = deriveDiscountRate(null, bucket);
      expect(r.source).toBe("static");
      expect(r.discountPct).toBe(pct);
      expect(r.components).toContain("static equity-cost proxy");
    }
    expect(deriveDiscountRate(Number.NaN, "mid").source).toBe("static");
  });

  test("sizeBucketOf uses the same thresholds as the static proxy", () => {
    expect(sizeBucketOf(200000)).toBe("large");
    expect(sizeBucketOf(100001)).toBe("large");
    expect(sizeBucketOf(100000)).toBe("mid");
    expect(sizeBucketOf(10001)).toBe("mid");
    expect(sizeBucketOf(10000)).toBe("small");
    expect(sizeBucketOf(null)).toBe("small");
  });
});

describe("deriveDcfDefaults — gsecYieldPct threading", () => {
  test("with a live yield the default WACC = gsec + ERP + size premium and the rationale says LIVE", () => {
    const fys = compounder();
    const mid = deriveDcfDefaults(compounderProfile({ marketCapCr: 50000 }), fys, 6.9);
    expect(mid.base.waccPct).toBe(14.9);
    expect(mid.rationale.some((r) => r.includes("LIVE") && r.includes("14.9%") && r.includes("G-sec"))).toBe(true);
    const small = deriveDcfDefaults(compounderProfile({ marketCapCr: 2000 }), fys, 6.9);
    expect(small.base.waccPct).toBe(16.4);
  });

  test("without a yield the defaults stay byte-identical (static buckets, same rationale line)", () => {
    const fys = compounder();
    const a = deriveDcfDefaults(compounderProfile({ marketCapCr: 50000 }), fys);
    const b = deriveDcfDefaults(compounderProfile({ marketCapCr: 50000 }), fys, null);
    expect(b).toEqual(a);
    expect(a.base.waccPct).toBe(12);
    expect(a.rationale.some((r) => r.includes("documented equity-cost proxy"))).toBe(true);
  });
});

describe("buildDcfBundle — live WACC provenance & the terminal-growth sanity note", () => {
  test("without gsecYieldPct the bundle carries NO provenance fields (byte-identical shape)", () => {
    const bundle = buildDcfBundle(compounderProfile(), compounder());
    expect("discountRateSource" in bundle).toBe(false);
    expect("discountRateComponents" in bundle).toBe(false);

    const json = JSON.stringify(bundle);
    expect(json).not.toContain("discountRateSource");
    expect(bundle.results.base.notes.some((n) => n.includes("Sanity note"))).toBe(false);
  });

  test("with gsecYieldPct: default WACC goes live, provenance fields present, values flow through", () => {
    const prof = compounderProfile({ marketCapCr: 50000 });
    const bundle = buildDcfBundle(prof, compounder(), undefined, 6.9);
    expect(bundle.discountRateSource).toBe("live");
    expect(bundle.discountRateComponents).toBe("6.9% 10Y G-sec + 7.0% India ERP + 1.0% mid-cap premium = 14.9%");
    expect(bundle.results.base.inputs.waccPct).toBe(14.9);
    expect(bundle.scenarios.find((s) => s.name === "base")!.inputs.waccPct).toBe(14.9);
    expect(bundle.assumptions.some((a) => a.includes("LIVE"))).toBe(true);

    const staticBundle = buildDcfBundle(prof, compounder());
    expect(staticBundle.results.base.inputs.waccPct).toBe(12);
    expect(bundle.results.base.equityValue).not.toBe(staticBundle.results.base.equityValue);
  });

  test("a user waccPct override with a live yield: provenance notes the override", () => {
    const prof = compounderProfile({ marketCapCr: 50000 });
    const bundle = buildDcfBundle(prof, compounder(), { base: { waccPct: 10 } }, 6.9);
    expect(bundle.discountRateSource).toBe("live");
    expect(bundle.discountRateComponents).toContain("user override");
    expect(bundle.results.base.inputs.waccPct).toBe(10);
  });

  test("terminal-growth sanity note fires exactly when WACC − terminal < 5pp (notes-only)", () => {
    const prof = compounderProfile();

    const thin = buildDcfBundle(prof, compounder(), { base: { waccPct: 8, terminalGrowthPct: 4 } });
    expect(thin.results.base.notes.some((n) => n.includes("Sanity note") && n.includes("4.0pp"))).toBe(true);

    const edge = buildDcfBundle(prof, compounder(), { base: { waccPct: 9, terminalGrowthPct: 4 } });
    expect(edge.results.base.notes.some((n) => n.includes("Sanity note"))).toBe(false);

    const normal = buildDcfBundle(prof, compounder());
    expect(normal.results.base.notes.some((n) => n.includes("Sanity note"))).toBe(false);
  });
});
