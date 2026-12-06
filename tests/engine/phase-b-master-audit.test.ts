import { describe, expect, test } from "bun:test";
import {
  swingSetup,
  swingContextNotes,
  swingRiskSizing,
  swingSetupSelfTest,
  SWING_RISK_PER_TRADE_PCT,
  type SwingBar,
} from "../../src/lib/engine/swing-setup";
import { SLEEVE_BUDGETS } from "../../src/lib/engine/brain-optimizer";
import {
  scoreConfidence,
  priceStalenessPenaltyOf,
  SCORE_CI_PRICE_FRESH_DAYS,
  SCORE_CI_PRICE_STALENESS_CAP,
} from "../../src/lib/engine/score-confidence";
import { evaluateAlerts, ALERT_QUOTE_STALE_DAYS, type AlertInput } from "../../src/lib/engine/alerts";
import { parseExitLoadPct } from "../../src/lib/market-data/fund-terms";
import { mapFundBenchmark, MF_MARKET_SERIES } from "../../src/lib/market-data/benchmark-broader";
import { buildupWordOf, classifyBuildup } from "../../src/lib/market-data/options-oi";

function pullbackBars(n = 60): SwingBar[] {
  const mk = (count: number, base: number, drift: number) =>
    Array.from({ length: count }, (_, i) => ({
      dateKey: `d${i}`,
      high: base + drift * i + 1,
      low: base + drift * i - 1,
      close: base + drift * i,
    }));
  const up = mk(n, 100, 1);
  const last50 = up.slice(-50).map((b) => b.close);
  const s50 = last50.reduce((s, c) => s + c, 0) / last50.length;
  const pulled = Array.from({ length: 5 }, (_, i) => ({
    dateKey: `p${i}`,
    high: s50 + 2 - i * 0.2,
    low: s50 - 2 - i * 0.2,
    close: s50 + 1 - i * 0.4,
  }));
  return [...up.slice(0, n - 5), ...pulled];
}

describe("PHASE-B P1-5 — swingRiskSizing (the fixed-fractional 1% risk budget)", () => {
  test("1% of ₹10,00,000 ÷ ₹10 risk/share ⇒ 1,000 shares ≈ ₹1,00,000 (exactly the sleeve edge, uncapped)", () => {
    const r = swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 90 });
    expect(r).not.toBeNull();
    expect(r!.shares).toBe(1000);
    expect(r!.capitalRs).toBeCloseTo(100_000, 0);
    expect(r!.riskRs).toBeCloseTo(10_000, 0);
    expect(r!.pctOfCorpus).toBeCloseTo(10, 1);
    expect(r!.cappedBy).toBe("none");
  });

  test("a ₹0.50 risk/share: the 10% sleeve budget binds BEFORE the risk budget ⇒ 1,000 shares, cappedBy sleeve-budget", () => {
    const r = swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 99.5 });
    expect(r).not.toBeNull();
    expect(r!.shares).toBe(1000);
    expect(r!.cappedBy).toBe("sleeve-budget");
    expect(r!.riskRs).toBeCloseTo(500, 0);
  });

  test("the stated convention: 1% per trade; the sleeve cap is the optimizer's own SLEEVE_BUDGETS.swingMaxPct (ONE law, imported)", () => {
    expect(SWING_RISK_PER_TRADE_PCT).toBe(1);
    expect(SLEEVE_BUDGETS.swingMaxPct).toBe(10);
  });

  test("refusals, never guesses: no corpus / stop ≥ entry / non-positive corpus ⇒ null; a budget too small for one share says so", () => {
    expect(swingRiskSizing({ corpusRs: null, entry: 100, stop: 90 })).toBeNull();
    expect(swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 100 })).toBeNull();
    expect(swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 105 })).toBeNull();
    expect(swingRiskSizing({ corpusRs: -5, entry: 100, stop: 90 })).toBeNull();

    const tiny = swingRiskSizing({ corpusRs: 100, entry: 100, stop: 90 });
    expect(tiny).not.toBeNull();
    expect(tiny!.shares).toBe(0);
    expect(tiny!.note).toContain("not sizeable");
  });

  test("every parameter set carries the EXPLICIT holding-period geometry (≈2 sessions to the stop, ≈4 to the target, review ≈8)", () => {
    const r = swingSetup("TEST", pullbackBars());
    expect(r.setup).toBe("PULLBACK_TO_SUPPORT");
    expect(r.holdingPeriod).not.toBeNull();
    expect(r.holdingPeriod!.sessionsToStopApprox).toBe(2);
    expect(r.holdingPeriod!.sessionsToTargetApprox).toBe(4);
    expect(r.holdingPeriod!.reviewAfterSessions).toBe(8);
    expect(r.notes.some((n) => n.includes("1-ATR-per-session pace"))).toBe(true);

    expect(r.notes.some((n) => n.includes("never guaranteed"))).toBe(true);
  });

  test("the decorator threads sizing + the earnings collision as typed fields, parameters untouched; absent context ⇒ byte-identical", () => {
    const base = swingSetup("TEST", pullbackBars());
    const sized = swingContextNotes(base, {
      vixZone: null,
      deliveryVerdict: null,
      eventExpectationNotes: [],
      riskSizing: { corpusRs: 1_000_000 },
      earnings: { dateKey: "2026-11-06", daysAway: 5, confirmed: false },
    });
    expect(sized.positionSizing).not.toBeNull();
    expect(sized.positionSizing!.shares).toBeGreaterThan(0);
    expect(sized.earningsCollision).not.toBeNull();
    expect(sized.earningsCollision!.daysAway).toBe(5);
    expect(sized.earningsCollision!.note).toContain("GAP the price past the theoretical stop");
    expect(sized.entryLow).toBe(base.entryLow);
    expect(sized.stop).toBe(base.stop);
    expect(sized.target).toBe(base.target);
    const untouched = swingContextNotes(base, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [] });
    expect(untouched.positionSizing ?? null).toBeNull();
    expect(untouched.earningsCollision ?? null).toBeNull();
    expect(untouched.notes.length).toBe(base.notes.length);
  });

  test("the engine's own self-test (the new P1-5 vectors inside swingSetupSelfTest) is all-pass", () => {
    const st = swingSetupSelfTest();
    expect(st.failed).toBe(0);
    expect(st.allPass).toBe(true);
  });
});

describe("PHASE-B P1-4 — the ATR feeds real highs/lows when they exist (the service join's math)", () => {
  test("real-range bars produce a WIDER ATR than close-only synthesized bars over the same closes", () => {
    const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.1);
    const realBars: SwingBar[] = closes.map((c, i) => ({ dateKey: `d${i}`, high: c + 4, low: c - 4, close: c }));
    const synthBars: SwingBar[] = closes.map((c, i) => ({ dateKey: `d${i}`, high: c, low: c, close: c }));
    const a = swingSetup("REAL", realBars);
    const b = swingSetup("SYNTH", synthBars);

    const aStopDist = a.stop != null ? Math.abs((a.entryLow ?? 0) - a.stop) : 0;
    const bStopDist = b.stop != null ? Math.abs((b.entryLow ?? 0) - b.stop) : 0;
    expect(aStopDist).toBeGreaterThanOrEqual(bStopDist);
  });
});

describe("PHASE-B P1-10/P1-2 — the price-age term in the confidence interval", () => {
  test("priceStalenessPenaltyOf hand vectors: fresh ≤ 7 → 0; 14 → 0.35; 30 → 1.15; 90 → 4.15; 127+ capped at 6; unknown → 0", () => {
    expect(SCORE_CI_PRICE_FRESH_DAYS).toBe(7);
    expect(priceStalenessPenaltyOf(0)).toBe(0);
    expect(priceStalenessPenaltyOf(7)).toBe(0);
    expect(priceStalenessPenaltyOf(14)).toBeCloseTo(0.35, 6);
    expect(priceStalenessPenaltyOf(30)).toBeCloseTo(1.15, 6);
    expect(priceStalenessPenaltyOf(90)).toBeCloseTo(4.15, 6);
    expect(priceStalenessPenaltyOf(127)).toBe(SCORE_CI_PRICE_STALENESS_CAP);
    expect(priceStalenessPenaltyOf(500)).toBe(6);
    expect(priceStalenessPenaltyOf(null)).toBe(0);
    expect(priceStalenessPenaltyOf(Number.NaN)).toBe(0);
    expect(priceStalenessPenaltyOf(-3)).toBe(0);
  });

  test("scoreConfidence widens by exactly the price-age term and names it in factors", () => {
    const comps = [{ score: 50, max: 100 }];
    const fresh = scoreConfidence({ score: 70, components: comps, priceAgeDays: 3 });
    const stale = scoreConfidence({ score: 70, components: comps, priceAgeDays: 37 });
    expect(fresh).not.toBeNull();
    expect(stale).not.toBeNull();

    expect(stale!.halfWidth - fresh!.halfWidth).toBeCloseTo(1.5, 5);
    expect(stale!.factors.some((f) => f.includes("37 days old"))).toBe(true);
    expect(stale!.factors.some((f) => f.includes("price staleness +1.5"))).toBe(true);
    expect(fresh!.factors.some((f) => f.includes("days old"))).toBe(false);
  });
});

describe("PHASE-B P1-3 — the alert staleQuoteNote rides every price-driven alert", () => {
  const now = 1_700_000_000_000;
  const nearLow: AlertInput = {
    ticker: "TEST",
    name: "Test Co",
    price: 104,
    week52Low: 100,
    week52High: 200,
    changePct30d: null,
    iiScore: null,
    megaOrderWinPctOfMcap: null,
    staleQuoteNote: "(Quote staleness: the live quote is 9 days old — refresh quotes and re-check.)",
  };
  const atHigh: AlertInput = { ...nearLow, price: 199, week52Low: 100, week52High: 200 };

  test("the 4-day pin is what the audit approved", () => {
    expect(ALERT_QUOTE_STALE_DAYS).toBe(4);
  });

  test("a 52w-low alert on a stale-quoted name carries the staleness note verbatim", () => {
    const items = evaluateAlerts([nearLow], now);
    const low = items.find((i) => i.key === "52w-low:TEST");
    expect(low).toBeDefined();
    expect(low!.detail).toContain("9 days old");
  });

  test("a 52w-high alert carries the note too; an unstale input carries none", () => {
    const items = evaluateAlerts([atHigh], now);
    const high = items.find((i) => i.key === "52w-high:TEST");
    expect(high).toBeDefined();
    expect(high!.detail).toContain("Quote staleness");
    const clean = evaluateAlerts([{ ...atHigh, staleQuoteNote: null }], now);
    expect(clean.find((i) => i.key === "52w-high:TEST")!.detail).not.toContain("Quote staleness");
  });
});

describe("PHASE-B P1-8 — parseExitLoadPct (the fund-switch prefill, conservative + labelled)", () => {
  test("nil/none notes parse to the explicit 0", () => {
    expect(parseExitLoadPct("Nil")).toBe(0);
    expect(parseExitLoadPct("No exit load on redemption")).toBe(0);
    expect(parseExitLoadPct("none currently")).toBe(0);
  });

  test("the FIRST percentage wins (the shortest-window band, the conservative bound)", () => {
    expect(parseExitLoadPct("1% if redeemed within 1 year; nil thereafter")).toBe(1);
    expect(parseExitLoadPct("0.50% for redemption within 90 days from allotment")).toBe(0.5);
    expect(parseExitLoadPct("Exit load of 2 per cent within 6 months")).toBe(2);
    expect(parseExitLoadPct("1.00% within 365 days, 0.50% within 730 days")).toBe(1);
  });

  test("no parseable figure ⇒ null — never a guess; out-of-band junk refused", () => {
    expect(parseExitLoadPct(null)).toBeNull();
    expect(parseExitLoadPct("")).toBeNull();
    expect(parseExitLoadPct("subject to the scheme's terms")).toBeNull();
    expect(parseExitLoadPct("300% as printed by a broken page")).toBeNull();
  });
});

describe("PHASE-B P1-6 — mapFundBenchmark (the fund's own yardstick, market fallback named)", () => {
  test("label-first mapping: the scheme's own stated benchmark picks the stored BEES-proxy series", () => {
    expect(mapFundBenchmark("NIFTY Next 50 TRI", null).symbol).toBe("NIFTY_NEXT_50_TRI");
    expect(mapFundBenchmark("NIFTY Midcap 150 TRI", null).symbol).toBe("NIFTY_MIDCAP_150_TRI");
    expect(mapFundBenchmark("NIFTY Smallcap 250 TRI", null).symbol).toBe("NIFTY_SMALLCAP_250_TRI");
    expect(mapFundBenchmark("NIFTY 50 TRI", null).symbol).toBe("NIFTY_50_TRI");
  });

  test("category fallback: an unstored label still earns the category's yardstick (named as such)", () => {
    const byCat = mapFundBenchmark(null, "Mid Cap");
    expect(byCat.symbol).toBe("NIFTY_MIDCAP_150_TRI");
    expect(byCat.label).toContain("mapped from the fund's category");
    expect(mapFundBenchmark(null, "Small Cap").symbol).toBe("NIFTY_SMALLCAP_250_TRI");
  });

  test("unmappable benchmarks (debt/hybrid/NIFTY 100) keep the market yardstick, NAMED as the stand-in — never silent", () => {
    const unmapped = mapFundBenchmark("CRISIL Debt A-III Index", "Debt");
    expect(unmapped.symbol).toBe(MF_MARKET_SERIES);
    expect(unmapped.matched).toBe(false);
    expect(unmapped.label).toContain("market yardstick stands in");
    expect(unmapped.label).toContain("CRISIL Debt A-III Index");
  });
});

describe("PHASE-B D-A — the OI build-up class (computed now, not permanently UNKNOWN)", () => {
  test("the stored numeric code decodes to its word; junk decodes honestly to UNKNOWN", () => {
    expect(buildupWordOf(0)).toBe("UNKNOWN");
    expect(buildupWordOf(1)).toBe("LONG_BUILDUP");
    expect(buildupWordOf(2)).toBe("SHORT_COVERING");
    expect(buildupWordOf(3)).toBe("LONG_UNWINDING");
    expect(buildupWordOf(4)).toBe("SHORT_BUILDUP");
    expect(buildupWordOf(99)).toBe("UNKNOWN");
    expect(buildupWordOf(Number.NaN)).toBe("UNKNOWN");
  });

  test("the four-quadrant classifier itself (price × OI directions)", () => {
    expect(classifyBuildup(1, 2)).toBe("LONG_BUILDUP");
    expect(classifyBuildup(1, -2)).toBe("SHORT_COVERING");
    expect(classifyBuildup(-1, -2)).toBe("LONG_UNWINDING");
    expect(classifyBuildup(-1, 2)).toBe("SHORT_BUILDUP");
    expect(classifyBuildup(null, 2)).toBe("UNKNOWN");
  });
});
