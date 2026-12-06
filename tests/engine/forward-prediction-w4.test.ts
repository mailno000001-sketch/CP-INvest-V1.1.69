import { describe, expect, test } from "bun:test";
import {
  predictForward,
  TILT_CATEGORY,
  FAST_SIGNAL_GROUP_FACTORS,
  type ForwardPrediction,
} from "../../src/lib/engine/forward-prediction";
import { fullStock } from "./forward-prediction.test";
import { decayMonth12 } from "./fixtures";

const baseOf = (over: Partial<Parameters<typeof predictForward>[0]>): ForwardPrediction =>
  predictForward({ ...fullStock, ...over });

const FULL_ANNUAL =
  0.6 * 14 +
  0.4 * 11 +
  ((72 - 50) / 50) * 6 +
  ((68 - 50) / 50) * 4 +
  9 * 0.5 +
  8 * 0.1 +
  ((20 - 18) / 18) * 100 * 0.5;
const FULL_FAST = 8 * 0.1;
const FULL_SLOW = FULL_ANNUAL - FULL_FAST;

const GUIDANCE_ROW = "Management guidance (concall)";
const FPI_ROW = "FPI sector flows (persistence)";
const TRENDS_ROW = "Retail attention (Google Trends)";
const BEAR_ROW = "Bear evidence (short interest + SLB + subsidiaries)";
const NEWS_ROW = "Stored company news (display only)";
const CONTEXT_ROW = "Market context (regime v2, display only)";

describe("W4 items B/C/D — the three new evidence terms (SLOW legs, own rows)", () => {
  test("guidanceTiltPct +0.5: its own factor row + assumption line, and the slow path shifts by exactly +0.5", () => {
    const out = baseOf({ guidanceTiltPct: 0.5 });
    const row = out.factorContributions.find((r) => r.factor === GUIDANCE_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBe(0.5);
    expect(row!.source).toContain("concall-guidance");
    expect(row!.note).toContain("±0.75");
    expect(out.assumptions.some((a) => a.startsWith("Management guidance (concall) +0.5%/yr"))).toBe(true);

    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW + 0.5, FULL_FAST), 9);
  });

  test("fpiSectorTiltPct −1: the flow-family row, the slow path shifts by exactly −1", () => {
    const out = baseOf({ fpiSectorTiltPct: -1 });
    const row = out.factorContributions.find((r) => r.factor === FPI_ROW);
    expect(row!.contributionPct).toBe(-1);
    expect(row!.source).toContain("fpi-flow-tilt");
    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW - 1, FULL_FAST), 9);
  });

  test("retailInterestTiltPct +0.75: the attention row, the slow path shifts by exactly +0.75", () => {
    const out = baseOf({ retailInterestTiltPct: 0.75 });
    const row = out.factorContributions.find((r) => r.factor === TRENDS_ROW);
    expect(row!.contributionPct).toBe(0.75);
    expect(row!.source).toContain("google-trends-tilt");
    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW + 0.75, FULL_FAST), 9);
  });

  test("all three together sum onto the slow path (0.5 − 1 + 0.75 = +0.25)", () => {
    const out = baseOf({ guidanceTiltPct: 0.5, fpiSectorTiltPct: -1, retailInterestTiltPct: 0.75 });
    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW + 0.25, FULL_FAST), 9);
  });

  test("the absent-input rows state the honest abstention (null contribution, never a fake zero)", () => {
    const out = predictForward(fullStock);
    const guidance = out.factorContributions.find((r) => r.factor === GUIDANCE_ROW);
    expect(guidance).toBeDefined();
    expect(guidance!.contributionPct).toBeNull();
    expect(guidance!.note).toContain("no stored verified concall transcript");
    const fpi = out.factorContributions.find((r) => r.factor === FPI_ROW);
    expect(fpi!.contributionPct).toBeNull();
    const trends = out.factorContributions.find((r) => r.factor === TRENDS_ROW);
    expect(trends!.contributionPct).toBeNull();
  });

  test("family routing: guidance is FUNDAMENTAL; FPI flows + retail attention are FLOW — none fast-group members", () => {
    expect(TILT_CATEGORY[GUIDANCE_ROW]).toBe("fundamental");
    expect(TILT_CATEGORY[FPI_ROW]).toBe("flow");
    expect(TILT_CATEGORY[TRENDS_ROW]).toBe("flow");
    for (const row of [GUIDANCE_ROW, FPI_ROW, TRENDS_ROW]) {
      expect(FAST_SIGNAL_GROUP_FACTORS).not.toContain(row);
    }
  });
});

describe("W4 items E/A/I — the display-only blocks (SHOWN, NOT SCORED)", () => {
  test("bearEvidence renders its row with a null contribution — the drift never moves", () => {
    const base = predictForward(fullStock);
    const out = baseOf({
      bearEvidence: {
        shortInterestRisingPct: 30,
        shortPctOfEquity: 1.75,
        slbUtilizationPct: 60,
        subsidiaryStressScore: 2,
        note: "BEAR EVIDENCE — short interest RISING 30.0%",
      },
    });
    const row = out.factorContributions.find((r) => r.factor === BEAR_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBeNull();
    expect(row!.note).toContain("SHOWN, NOT SCORED");
    expect(row!.note).toContain("short interest RISING");

    expect(out.months[11].basePct).toBe(base.months[11].basePct);
  });

  test("storedNewsNote renders the stored-news row — display-only", () => {
    const base = predictForward(fullStock);
    const out = baseOf({ storedNewsNote: "12 stored news headline(s) in the last 30 days (10 google-news-rss)" });
    const row = out.factorContributions.find((r) => r.factor === NEWS_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBeNull();
    expect(row!.note).toContain("12 stored news headline(s)");
    expect(row!.note).toContain("SHOWN, NOT SCORED");
    expect(out.months[11].basePct).toBe(base.months[11].basePct);
  });

  test("marketContextNote renders the regime-v2 market-weather block — display-only", () => {
    const base = predictForward(fullStock);
    const out = baseOf({ marketContextNote: "Market context (regime v2 legs): regime BULL (tilt +1.00%/yr) · India VIX CALM" });
    const row = out.factorContributions.find((r) => r.factor === CONTEXT_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBeNull();
    expect(row!.note).toContain("regime BULL");
    expect(row!.note).toContain("SHOWN, NOT SCORED");
    expect(out.months[11].basePct).toBe(base.months[11].basePct);
  });

  test("absent display inputs → NO rows at all (byte-identical with the pre-Wave-4 table)", () => {
    const out = predictForward(fullStock);
    expect(out.factorContributions.find((r) => r.factor === BEAR_ROW)).toBeUndefined();
    expect(out.factorContributions.find((r) => r.factor === NEWS_ROW)).toBeUndefined();
    expect(out.factorContributions.find((r) => r.factor === CONTEXT_ROW)).toBeUndefined();
  });
});

describe("W4 item H — the OD1 promotion's engine side", () => {
  const mults = { momentum: 1.2, valuation: 1, technical: 0.9, quality: 1 };

  test("regimeMultiplierNs rides the G1 disclosure line with every family's sample size", () => {
    const out = baseOf({
      regimeState: "BULL",
      regimeMultipliers: mults,
      regimeMultiplierNs: { momentum: 40, valuation: 10, technical: 0, quality: 25 },
    });
    const line = out.assumptions.find((a) => a.startsWith("REGIME-CONDITIONAL WEIGHTS (BULL)"));
    expect(line).toBeDefined();
    expect(line).toContain("momentum ×1.2");
    expect(line).toContain("technical ×0.9");
    expect(line!).toContain("evidence n: momentum 40 · valuation 10 · technical 0 · quality 25");
    expect(line!).toContain("30-row floor");
  });

  test("without regimeMultiplierNs the disclosure line is the pre-Wave-4 shape (byte-identical)", () => {
    const withNs = baseOf({ regimeState: "BULL", regimeMultipliers: mults, regimeMultiplierNs: null });
    const line = withNs.assumptions.find((a) => a.startsWith("REGIME-CONDITIONAL WEIGHTS (BULL)"));
    expect(line).toBeDefined();
    expect(line!).not.toContain("evidence n:");
  });

  test("condVolTermPp +1.0 enters the drift with its own assumption line; the note rides verbatim", () => {
    const out = baseOf({ condVolTermPp: 1.0, condVolNote: "current forecast vol 32.1% vs the stock's own stored median 24.0% (gap ×1.34)" });
    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW + 1.0, FULL_FAST), 9);
    const line = out.assumptions.find((a) => a.startsWith("CONDITIONAL-VOLATILITY TERM: +1pp/yr"));
    expect(line).toBeDefined();
    expect(line!).toContain("capped ±1.5pp/yr");
    expect(line!).toContain("gap ×1.34");
  });

  test("the multipliers BITE: momentum 68 with ×1.25 → the momentum term 1.44 → 1.8 exactly, the drift and the bull band move (P(up) rides the base)", () => {

    const plain = baseOf({ momentumScore: 68 });

    const promoted = baseOf({
      momentumScore: 68,
      regimeState: "BULL",
      regimeMultipliers: { momentum: 1.25, valuation: 1, technical: 1, quality: 1 },
      regimeMultiplierNs: { momentum: 40, valuation: 40, technical: 40, quality: 40 },
      regimePromotionNote: "3-state HMM on 601 stored NIFTY_50 closes → BULL at 100% filtered confidence (gate ≥ 60%)",
    });
    expect(promoted.usable).toBe(true);
    expect(promoted.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW, FULL_FAST + 1.8), 9);
    expect(plain.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW, FULL_FAST + 1.44), 9);

    expect(promoted.months[11].basePct).toBeGreaterThan(plain.months[11].basePct);
    expect(promoted.months[11].bullPct).toBeGreaterThan(plain.months[11].bullPct);

    expect(promoted.assumptions.some((a) => a.includes("Momentum score 68/100") && a.includes("+1.8%/yr"))).toBe(true);
    expect(plain.assumptions.some((a) => a.includes("Momentum score 68/100") && a.includes("+1.4%/yr"))).toBe(true);

    const withheld = baseOf({
      momentumScore: 68,
      regimeState: "SIDEWAYS",
      regimeMultipliers: { momentum: 1, valuation: 1, technical: 1, quality: 1 },
      regimeMultiplierNs: { momentum: 8, valuation: 8, technical: 8, quality: 8 },
      regimePromotionNote: "3-state HMM on 601 stored NIFTY_50 closes → SIDEWAYS at 71% filtered confidence, but no (family, regime) cell carries the 30-row measured evidence yet — every family keeps ×1.000 (the promotion is threaded, the multipliers honestly withheld)",
    });
    expect(withheld.months[11].basePct).toBe(plain.months[11].basePct);
    expect(withheld.assumptions.some((a) => a.startsWith("REGIME-CONDITIONAL WEIGHTS (SIDEWAYS): every family ×1.000"))).toBe(true);
    expect(withheld.assumptions.some((a) => a.includes("evidence n: momentum 8"))).toBe(true);
  });

  test("the quality family multiplier BITEs: iiScore 72 + qualityScore 68 with quality ×1.5 → both quality terms scale and the drift moves by exactly +2.04", () => {
    const plain = baseOf({});
    const promoted = baseOf({
      regimeState: "BULL",
      regimeMultipliers: { momentum: 1, valuation: 1, technical: 1, quality: 1.5 },
      regimeMultiplierNs: { momentum: 40, valuation: 40, technical: 40, quality: 40 },
    });
    const iiRow = promoted.factorContributions.find((r) => r.factor === "Quality — Defensive Strength score");
    const bqRow = promoted.factorContributions.find((r) => r.factor === "Quality — business quality score");
    expect(iiRow).not.toBeNull();
    expect(bqRow).not.toBeNull();
    expect(iiRow?.contributionPct).toBeCloseTo(((72 - 50) / 50) * 6 * 1.5, 9);
    expect(bqRow?.contributionPct).toBeCloseTo(((68 - 50) / 50) * 4 * 1.5, 9);
    expect(promoted.months[11].basePct).toBeCloseTo(plain.months[11].basePct + 2.04, 3);
    expect(promoted.assumptions.some((a) => a.startsWith("REGIME-CONDITIONAL WEIGHTS (BULL)") && a.includes("quality ×1.5"))).toBe(true);

    const demoted = baseOf({
      regimeState: "BEAR",
      regimeMultipliers: { momentum: 1, valuation: 1, technical: 1, quality: 0.5 },
      regimeMultiplierNs: { momentum: 40, valuation: 40, technical: 40, quality: 40 },
    });
    expect(demoted.months[11].basePct).toBeCloseTo(plain.months[11].basePct - 2.04, 3);
  });

  test("regimePromotionNote renders the OD1 provenance line (source + close count + confidence); absent/junk → byte-identical", () => {
    const note = "3-state HMM on 601 stored NIFTY_50 closes → BULL at 100% filtered confidence (gate ≥ 60%); the G1 multipliers measured on THIS regime's own matured windows";
    const out = baseOf({
      regimeState: "BULL",
      regimeMultipliers: mults,
      regimePromotionNote: note,
    });
    const line = out.assumptions.find((a) => a.startsWith("REGIME PROMOTION (OD1, owner-approved):"));
    expect(line).toBeDefined();
    expect(line!).toContain("3-state HMM on 601 stored NIFTY_50 closes");
    expect(line!).toContain("100% filtered confidence");
    expect(line!).toContain("regime-conditional");

    const absent = baseOf({ regimeState: "BULL", regimeMultipliers: mults });
    expect(absent.assumptions.find((a) => a.startsWith("REGIME PROMOTION"))).toBeUndefined();
    const junk = baseOf({ regimeState: "BULL", regimeMultipliers: mults, regimePromotionNote: { bad: 1 } as unknown as string });
    expect(junk.assumptions.find((a) => a.startsWith("REGIME PROMOTION"))).toBeUndefined();

    const noNote = baseOf({ regimeState: "BULL", regimeMultipliers: mults });
    expect(junk.months[11].basePct).toBe(noNote.months[11].basePct);
  });

  test("condVolTermPp 0 is an absent term — no line, byte-identical", () => {
    const base = predictForward(fullStock);
    const zero = baseOf({ condVolTermPp: 0 });
    expect(zero.assumptions).toEqual(base.assumptions);
    expect(zero.months[11].basePct).toBe(base.months[11].basePct);
  });
});

describe("W4 — byte-compat: absent/null/junk new inputs change nothing", () => {
  test("all-new-fields null → the exact pre-Wave-4 output (assumptions + table + path)", () => {
    const base = predictForward(fullStock);
    const nulled = predictForward({
      ...fullStock,
      guidanceTiltPct: null,
      fpiSectorTiltPct: null,
      retailInterestTiltPct: null,
      bearEvidence: null,
      storedNewsNote: null,
      marketContextNote: null,
      regimeMultiplierNs: null,
      condVolTermPp: null,
    });
    expect(nulled).toEqual(base);
  });

  test("NaN tilts are null-guarded by nn() — no NaN ever enters the drift", () => {
    const base = predictForward(fullStock);
    const junk = baseOf({
      guidanceTiltPct: Number.NaN,
      fpiSectorTiltPct: Number.NaN,
      retailInterestTiltPct: Number.NaN,
    });
    expect(junk.months[11].basePct).toBe(base.months[11].basePct);
    expect(Number.isFinite(junk.months[11].basePct)).toBe(true);
  });

  test("junk display inputs degrade to honest display rows, never terms", () => {
    const base = predictForward(fullStock);
    const junk = baseOf({
      bearEvidence: { shortInterestRisingPct: null, shortPctOfEquity: null, slbUtilizationPct: null, subsidiaryStressScore: null, note: "— all legs abstain —" },
      storedNewsNote: 123 as unknown as string,
      marketContextNote: { bad: true } as unknown as string,
    });

    expect(junk.factorContributions.find((r) => r.factor === NEWS_ROW)).toBeUndefined();
    expect(junk.factorContributions.find((r) => r.factor === CONTEXT_ROW)).toBeUndefined();
    for (const row of junk.factorContributions) {
      expect(String(row.contributionPct)).not.toContain("NaN");
      expect(row.note).not.toContain("NaN");
      expect(row.note).not.toContain("[object Object]");
    }

    expect(junk.factorContributions.find((r) => r.factor === BEAR_ROW)).toBeDefined();

    expect(junk.months[11].basePct).toBe(base.months[11].basePct);
  });
});
