import { describe, expect, test } from "bun:test";
import {
  EXIT_SIGNALS_DISCLAIMER,
  EXIT_SIGNALS_REFERENCE_VOL_PCT,
  buildExitSignal,
  type ExitSignalInput,
} from "../../src/lib/engine/exit-signals";

const FULL: ExitSignalInput = {
  ticker: "RELIANCE",
  holdingDays: 400,
  thesisStatus: "THESIS UNCHANGED",
  predictionDirection: { basePct12m: 15, confidence: "HIGH" },
  technicalTrend: { trend: "UP", priceVsSma50Pct: 3, rsiZone: "NEUTRAL" },
  valuationVerdict: "Fair",
  scoreTrendPct: 2,
  alertsActive: { urgent: 0, watch: 0 },
  coffeeCanStatus: "SAURABH MUKHERJEA PASS",
};

describe("buildExitSignal — the verdict matrix", () => {
  test("THESIS BROKEN → EXIT REVIEW, conviction high, horizon 0 — nothing rescues it", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: "THESIS BROKEN",
      predictionDirection: { basePct12m: 30, confidence: "HIGH" },
      valuationVerdict: "Cheap",
      alertsActive: { urgent: 0, watch: 0 },
    });
    expect(r.signal).toBe("EXIT REVIEW");
    expect(r.conviction).toBe("high");
    expect(r.holdHorizonMonths).toBe(0);
    expect(r.reasons.some((x) => x.includes("THESIS BROKEN"))).toBe(true);

    expect(r.plainEnglish).toContain("never auto-sells");
    expect(r.reasons.join(" ")).toContain("never auto-sells");
  });

  test("BROKEN wins even WITH an URGENT alert (no further escalation possible) and with missing core inputs", () => {
    const r = buildExitSignal({
      ticker: "X",
      thesisStatus: "THESIS BROKEN",
      predictionDirection: null,
      technicalTrend: null,
      valuationVerdict: null,
      alertsActive: { urgent: 2, watch: 3 },
    });
    expect(r.signal).toBe("EXIT REVIEW");
    expect(r.conviction).toBe("high");
    expect(r.holdHorizonMonths).toBe(0);
  });

  test("THESIS WEAKENING → REVIEW SOON (a strong prediction does NOT rescue it)", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: "THESIS WEAKENING",
      predictionDirection: { basePct12m: 20, confidence: "HIGH" },
      valuationVerdict: "Cheap",
    });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.holdHorizonMonths).toBe(3);
    expect(r.reasons.some((x) => x.includes("THESIS WEAKENING"))).toBe(true);
    expect(r.reasons.some((x) => x.includes("cheapness never rescues"))).toBe(true);
  });

  test("strong prediction + UNCHANGED thesis + Fair valuation → HOLD, horizon 12", () => {
    const r = buildExitSignal({ ...FULL, coffeeCanStatus: null });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("high");
    expect(r.holdHorizonMonths).toBe(12);
    expect(r.reasons.some((x) => x.includes("+15.0%") && x.includes("HIGH"))).toBe(true);
  });

  test("strong prediction + STRENGTHENED thesis → HOLD (base case of the happy path)", () => {
    const r = buildExitSignal({ ...FULL, thesisStatus: "THESIS STRENGTHENED", valuationVerdict: "Fair" });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("THESIS STRENGTHENED"))).toBe(true);
  });

  test("CHEAP valuation + HOLD → HOLD & ACCUMULATE (with coffee-can 24m horizon)", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Cheap" });
    expect(r.signal).toBe("HOLD & ACCUMULATE");
    expect(r.holdHorizonMonths).toBe(24);
    expect(r.reasons.some((x) => x.includes("accumulation window"))).toBe(true);
  });

  test("EXPENSIVE + weak prediction (base < +4%) → REVIEW SOON", () => {
    const r = buildExitSignal({
      ...FULL,
      predictionDirection: { basePct12m: 2, confidence: "MEDIUM" },
      valuationVerdict: "Expensive",
    });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.holdHorizonMonths).toBe(3);
    expect(r.reasons.some((x) => x.includes("EXPENSIVE + a weak expected return"))).toBe(true);
  });

  test("EXPENSIVE alone (prediction decent) → stays HOLD with the expensive reason", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Expensive", coffeeCanStatus: null });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("EXPENSIVE"))).toBe(true);
    expect(r.holdHorizonMonths).toBe(12);
  });

  test("weak prediction alone with Fair valuation → HOLD (thin-return reason, never an exit)", () => {
    const r = buildExitSignal({ ...FULL, predictionDirection: { basePct12m: 1.5, confidence: "MEDIUM" } });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("weak-return threshold"))).toBe(true);
  });

  test("prediction strong but confidence MEDIUM → support reason present, verdict unchanged", () => {
    const r = buildExitSignal({ ...FULL, predictionDirection: { basePct12m: 14, confidence: "MEDIUM" } });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("confidence MEDIUM"))).toBe(true);
  });
});

describe("buildExitSignal — alerts escalation (one level, capped at REVIEW SOON)", () => {
  test("URGENT alert escalates HOLD → REVIEW SOON", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Fair", alertsActive: { urgent: 1, watch: 0 } });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.reasons.some((x) => x.includes("1 URGENT alert"))).toBe(true);
    expect(r.reasons.join(" ")).toContain("never command an exit");
  });

  test("URGENT alert escalates HOLD & ACCUMULATE → HOLD (hold off adding until reviewed)", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Cheap", alertsActive: { urgent: 1, watch: 0 } });
    expect(r.signal).toBe("HOLD");
  });

  test("URGENT alert NEVER escalates REVIEW SOON → EXIT REVIEW (only a broken thesis does)", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: "THESIS WEAKENING",
      alertsActive: { urgent: 3, watch: 0 },
    });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.holdHorizonMonths).toBe(3);
  });

  test("WATCH alerts add a caution reason and cap conviction at medium — verdict unchanged", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Fair", alertsActive: { urgent: 0, watch: 2 } });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("medium");
    expect(r.reasons.some((x) => x.includes("2 WATCH alerts"))).toBe(true);
  });
});

describe("buildExitSignal — data gaps (conviction, never fabrication)", () => {
  test("no data at all → REVIEW SOON, conviction low, the honest reason (never a guessed HOLD)", () => {
    const r = buildExitSignal({ ticker: "NODATA" });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.conviction).toBe("low");
    expect(r.holdHorizonMonths).toBeNull();
    expect(r.reasons[0]).toContain("insufficient data — deep research not yet run");
    expect(r.plainEnglish).toContain("never guesses");
  });

  test("one core input missing → conviction medium; the gap is NAMED", () => {
    const r = buildExitSignal({
      ...FULL,
      valuationVerdict: null,
      coffeeCanStatus: null,
    });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("medium");
    expect(r.reasons.some((x) => x.includes("valuation verdict unavailable"))).toBe(true);
  });

  test("two core inputs missing → conviction low (thesis + prediction + valuation + technicals all count)", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: null,
      valuationVerdict: null,
      coffeeCanStatus: null,
    });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("low");
    expect(r.reasons.some((x) => x.includes("no thesis review recorded"))).toBe(true);
    expect(r.reasons.some((x) => x.includes("conviction reduced"))).toBe(true);
  });

  test("prediction missing but thesis UNCHANGED → HOLD 12m, medium conviction (never fabricated numbers)", () => {
    const r = buildExitSignal({ ...FULL, predictionDirection: null, coffeeCanStatus: null });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("medium");
    expect(r.holdHorizonMonths).toBe(12);
    expect(r.reasons.some((x) => x.includes("prediction not computable"))).toBe(true);
    expect(r.reasons.join(" ")).not.toContain("+");
    expect(r.reasons.some((x) => x.includes("%/yr"))).toBe(false);
  });

  test("INSUFFICIENT DATA thesis status counts as a gap, not a verdict", () => {
    const r = buildExitSignal({ ...FULL, thesisStatus: "INSUFFICIENT DATA" });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("medium");
    expect(r.reasons.some((x) => x.includes("no thesis review recorded"))).toBe(true);
  });

  test("no horizon basis: thesis WEAKENING with no prediction, no coffee-can → still 3 (review checkpoint)", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: "THESIS WEAKENING",
      predictionDirection: null,
      coffeeCanStatus: null,
      valuationVerdict: null,
      technicalTrend: null,
    });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.holdHorizonMonths).toBe(3);
  });
});

describe("buildExitSignal — horizon math", () => {
  test("coffee-can PASS extends HOLD to 24 months", () => {
    expect(buildExitSignal({ ...FULL, valuationVerdict: "Fair" }).holdHorizonMonths).toBe(24);
  });
  test("no coffee-can → 12 months (the prediction window)", () => {
    expect(buildExitSignal({ ...FULL, valuationVerdict: "Fair", coffeeCanStatus: null }).holdHorizonMonths).toBe(12);
  });
  test("coffee-can NEAR PASS does NOT extend to 24", () => {
    expect(buildExitSignal({ ...FULL, valuationVerdict: "Fair", coffeeCanStatus: "NEAR PASS" }).holdHorizonMonths).toBe(12);
  });
  test("REVIEW SOON is always 3 months", () => {
    expect(
      buildExitSignal({ ...FULL, thesisStatus: "THESIS WEAKENING", coffeeCanStatus: "SAURABH MUKHERJEA PASS" })
        .holdHorizonMonths,
    ).toBe(3);
  });
  test("EXIT REVIEW is always 0 (review now)", () => {
    expect(buildExitSignal({ ...FULL, thesisStatus: "THESIS BROKEN" }).holdHorizonMonths).toBe(0);
  });
});

describe("buildExitSignal — technicals & score trend are CONTEXT ONLY (price is information)", () => {
  test("crushed technicals (−20% vs SMA-50, trend DOWN, RSI OVERSOLD) never change a HOLD", () => {
    const r = buildExitSignal({
      ...FULL,
      valuationVerdict: "Fair",
      technicalTrend: { trend: "DOWN", priceVsSma50Pct: -20, rsiZone: "OVERSOLD" },
    });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("information only"))).toBe(true);
    expect(r.reasons.some((x) => x.includes("NOT a thesis input"))).toBe(true);
  });

  test("bullish technicals never upgrade the verdict either", () => {
    const r = buildExitSignal({
      ...FULL,
      thesisStatus: "THESIS WEAKENING",
      technicalTrend: { trend: "UP", priceVsSma50Pct: 8, rsiZone: "OVERBOUGHT" },
    });
    expect(r.signal).toBe("REVIEW SOON");
    expect(r.reasons.some((x) => x.includes("RSI OVERBOUGHT"))).toBe(true);
  });

  test("score trend ≤ −10% adds the falling-score caution reason without changing the verdict", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Fair", scoreTrendPct: -18 });
    expect(r.signal).toBe("HOLD");
    expect(r.reasons.some((x) => x.includes("quality score has been falling"))).toBe(true);
  });

  test("score trend ≥ +10% adds the improving-score support reason", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Fair", scoreTrendPct: 25 });
    expect(r.reasons.some((x) => x.includes("improving"))).toBe(true);
  });

  test("missing technicals are an honest gap, not a zero", () => {
    const r = buildExitSignal({ ...FULL, valuationVerdict: "Fair", technicalTrend: null });
    expect(r.reasons.some((x) => x.includes("fewer than 20 stored daily closes"))).toBe(true);
    expect(r.conviction).toBe("medium");
  });
});

describe("buildExitSignal — plain English & honesty wording", () => {
  test("plainEnglish always carries the never-auto-sell line + the ticker", () => {
    for (const thesis of ["THESIS BROKEN", "THESIS WEAKENING", "THESIS UNCHANGED", "THESIS STRENGTHENED"] as const) {
      const r = buildExitSignal({ ...FULL, thesisStatus: thesis });
      expect(r.plainEnglish).toContain("RELIANCE");
      expect(r.plainEnglish).toContain("never auto-sell");
    }
  });

  test("holdingDays are reported in plain English when present", () => {
    const r = buildExitSignal({ ...FULL, holdingDays: 400 });
    expect(r.plainEnglish).toContain("400 days");
  });

  test("hold-horizon wording: 'review now' for EXIT REVIEW, months otherwise", () => {
    expect(buildExitSignal({ ...FULL, thesisStatus: "THESIS BROKEN" }).plainEnglish).toContain("review now");
    expect(buildExitSignal({ ...FULL, valuationVerdict: "Fair" }).plainEnglish).toContain("24 months");
  });

  test("the disclaimer forbids auto-sell and F&O explicitly (Rule 9)", () => {
    expect(EXIT_SIGNALS_DISCLAIMER).toContain("never an auto-sell");
    expect(EXIT_SIGNALS_DISCLAIMER).toContain("no F&O/options");
    expect(EXIT_SIGNALS_DISCLAIMER).toContain("thesis is the verdict");
  });

  test("every reason is non-empty and every gap reason admits the reduction", () => {
    const r = buildExitSignal({ ticker: "GAPS", thesisStatus: null, predictionDirection: null, valuationVerdict: null, technicalTrend: { trend: "UP", priceVsSma50Pct: 2, rsiZone: "NEUTRAL" }, scoreTrendPct: null, alertsActive: null, coffeeCanStatus: null, holdingDays: null });
    expect(r.signal).toBe("HOLD");
    expect(r.conviction).toBe("low");
    for (const x of r.reasons) expect(x.trim().length).toBeGreaterThan(10);
    const joined = r.reasons.join(" ");
    expect(joined).toContain("no thesis review recorded yet");
    expect(joined).toContain("prediction not computable");
    expect(joined).toContain("valuation verdict unavailable");
    expect(joined).toContain("conviction reduced");
  });
});

describe("buildExitSignal — T4.3 volatility-scaled MOVE thresholds", () => {
  test("the reference noise anchor is the documented 25%/yr (NSE large/mid-cap norm)", () => {
    expect(EXIT_SIGNALS_REFERENCE_VOL_PCT).toBe(25);
  });

  test("absent / null / NaN realizedVolPct → byte-identical legacy thresholds, no vol clause anywhere", () => {
    const a = buildExitSignal(FULL);
    const b = buildExitSignal({ ...FULL, realizedVolPct: null });
    const c = buildExitSignal({ ...FULL, realizedVolPct: NaN });
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(a.reasons.join(" ")).not.toContain("thresholds scaled");
  });

  test("score-trend caution at −12%: trips at market-norm (×1.00, threshold −10) and in a calm stock (×0.50, threshold −5) — a noisy stock's −12% is NOT a caution (×2.00, threshold −20)", () => {

    const norm = buildExitSignal({ ...FULL, scoreTrendPct: -12, realizedVolPct: 25 });
    expect(norm.reasons.join(" ")).toContain("×1.00");

    const calm = buildExitSignal({ ...FULL, scoreTrendPct: -12, realizedVolPct: 12.5 });
    expect(calm.reasons.join(" ")).toContain("×0.50");

    const wild = buildExitSignal({ ...FULL, scoreTrendPct: -12, realizedVolPct: 60 });
    expect(wild.reasons.join(" ")).not.toContain("has been falling");
  });

  test("weak-return threshold scales: base 5%/yr is fine at 25% vol (threshold 4) but thin at 60% vol (threshold 8.0)", () => {
    const thinInput: ExitSignalInput = { ...FULL, predictionDirection: { basePct12m: 5, confidence: "LOW" } };

    const norm = buildExitSignal({ ...thinInput, realizedVolPct: 25 });
    expect(norm.reasons.join(" ")).not.toContain("weak-return threshold");

    const wild = buildExitSignal({ ...thinInput, realizedVolPct: 60 });
    expect(wild.reasons.join(" ")).toContain("8.0%/yr weak-return threshold");
    expect(wild.reasons.join(" ")).toContain("×2.00");
  });

  test("the clamp ceiling: 100%-vol input still scales ×2.00 (beyond that the noise estimate itself is suspect)", () => {

    const norm = buildExitSignal({ ...FULL, scoreTrendPct: 12, realizedVolPct: 25 });
    expect(norm.reasons.join(" ")).toContain("quality scores have been improving");
    const wild = buildExitSignal({ ...FULL, scoreTrendPct: 12, realizedVolPct: 100 });
    expect(wild.reasons.join(" ")).not.toContain("quality scores have been improving");

    const tech60 = buildExitSignal({ ...FULL, technicalTrend: { trend: "DOWN", priceVsSma50Pct: -25, rsiZone: "NEUTRAL" }, realizedVolPct: 60 });
    const tech100 = buildExitSignal({ ...FULL, technicalTrend: { trend: "DOWN", priceVsSma50Pct: -25, rsiZone: "NEUTRAL" }, realizedVolPct: 100 });
    expect(tech60.reasons.join(" ")).toContain("×2.00");
    expect(tech100.reasons.join(" ")).toContain("×2.00");
  });
});
