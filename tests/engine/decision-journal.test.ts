import { describe, expect, test } from "bun:test";
import {
  annualizedPatGrowthPct,
  assessAssumptionBreak,
  gradeDecision,
  isJournalEntryMature,
  JOURNAL_ACTIONS,
  JOURNAL_GRADES,
  JOURNAL_LINK_WINDOW_DAYS,
  JOURNAL_MATURITY_DAYS,
  JOURNAL_MIXED_BAND_PCT,
  linkDecisionToPrediction,
  readGrowthAssumption,
  ASSUMPTION_BREAK_MIN_ASSUMED_PCT,
  ASSUMPTION_BREAK_URGENT_SHARE,
  ASSUMPTION_BREAK_WATCH_SHARE,
} from "../../src/lib/engine/decision-journal";

const snap = (dateKey: string, basePct: number, confidence = "MEDIUM", method = "forward-prediction") => ({
  method,
  dateKey,
  basePct,
  confidence,
});

describe("decision-journal — the LINK (what the machine said the day you decided)", () => {
  test("the SAME-DAY forward-prediction call links with its own numbers", () => {
    const linked = linkDecisionToPrediction({
      ticker: "TCS",
      dateKey: "2026-10-12",
      snapshots: [snap("2026-10-12", 14, "HIGH")],
    });
    expect(linked).toEqual({ method: "forward-prediction", dateKey: "2026-10-12", basePct: 14, confidence: "HIGH" });
  });

  test("the NEAREST call within the 7-day window wins (older candidates lose)", () => {
    const linked = linkDecisionToPrediction({
      ticker: "TCS",
      dateKey: "2026-10-12",
      snapshots: [snap("2026-10-06", 6, "LOW"), snap("2026-10-11", 11, "MEDIUM"), snap("2026-10-10", 10, "LOW")],
    });
    expect(linked?.dateKey).toBe("2026-10-11");
    expect(linked?.basePct).toBe(11);
  });

  test("8 days before the decision → outside the window → null (an honest unlinked entry)", () => {
    expect(
      linkDecisionToPrediction({ ticker: "TCS", dateKey: "2026-10-12", snapshots: [snap("2026-10-04", 9)] }),
    ).toBeNull();
  });

  test("a call made AFTER the decision never links (the machine cannot retro-predict)", () => {
    expect(
      linkDecisionToPrediction({ ticker: "TCS", dateKey: "2026-10-12", snapshots: [snap("2026-10-13", 9)] }),
    ).toBeNull();
  });

  test("what-if / long-horizon / reconstructed rows are not the machine's own 12-month call → null", () => {
    expect(
      linkDecisionToPrediction({
        ticker: "TCS",
        dateKey: "2026-10-12",
        snapshots: [snap("2026-10-12", 22, "HIGH", "what-if-saved"), snap("2026-10-12", 12, "MEDIUM", "long-horizon"), snap("2026-10-11", 18, "LOW", "reconstructed")],
      }),
    ).toBeNull();
  });

  test("a malformed decision date or no snapshots at all → null, never a crash", () => {
    expect(linkDecisionToPrediction({ ticker: "TCS", dateKey: "not-a-date", snapshots: [snap("2026-10-12", 14)] })).toBeNull();
    expect(linkDecisionToPrediction({ ticker: "TCS", dateKey: "2026-10-12", snapshots: [] })).toBeNull();
  });

  test("the documented constants are exactly the habits layer's numbers", () => {
    expect(JOURNAL_LINK_WINDOW_DAYS).toBe(7);
    expect(JOURNAL_MIXED_BAND_PCT).toBe(5);
    expect(JOURNAL_MATURITY_DAYS).toBe(365);
    expect([...JOURNAL_ACTIONS]).toEqual(["BUY", "SELL", "ADD", "REDUCE"]);
    expect([...JOURNAL_GRADES]).toEqual(["PENDING", "RIGHT", "WRONG", "MIXED"]);
  });
});

describe("decision-journal — the GRADE (the decision vs the tape, never the model)", () => {
  test("BUY +23.4% → RIGHT with the move quoted in the reason", () => {
    const g = gradeDecision({ entry: { action: "BUY" }, realizedPct: 23.4 });
    expect(g?.grade).toBe("RIGHT");
    expect(g?.reason).toContain("+23.4%");
    expect(g?.reason).toContain("bought");
  });

  test("BUY −12% → WRONG; SELL −18% → RIGHT; SELL +9.2% → WRONG (direction, both ways)", () => {
    expect(gradeDecision({ entry: { action: "BUY" }, realizedPct: -12 })?.grade).toBe("WRONG");
    expect(gradeDecision({ entry: { action: "SELL" }, realizedPct: -18 })?.grade).toBe("RIGHT");
    expect(gradeDecision({ entry: { action: "SELL" }, realizedPct: 9.2 })?.grade).toBe("WRONG");
  });

  test("an ADD inside the ±5% band is MIXED — a resize is not a directional call (the reason says so)", () => {
    for (const realizedPct of [4.9, -4.9, 0.001]) {
      const g = gradeDecision({ entry: { action: "ADD" }, realizedPct });
      expect(g?.grade).toBe("MIXED");
      expect(g?.reason).toContain("resize");
    }
    const reduce = gradeDecision({ entry: { action: "REDUCE" }, realizedPct: -3.2 });
    expect(reduce?.grade).toBe("MIXED");
    expect(reduce?.reason).toContain("resize");
  });

  test("an ADD outside the band is directional again (+21% → RIGHT, −9% → WRONG)", () => {
    expect(gradeDecision({ entry: { action: "ADD" }, realizedPct: 21 })?.grade).toBe("RIGHT");
    expect(gradeDecision({ entry: { action: "REDUCE" }, realizedPct: -9 })?.grade).toBe("RIGHT");
    expect(gradeDecision({ entry: { action: "ADD" }, realizedPct: -9 })?.grade).toBe("WRONG");
  });

  test("a flat tape (0.0%) is neither right nor wrong → MIXED, and an unmeasurable/unknown one is null", () => {
    const flat = gradeDecision({ entry: { action: "BUY" }, realizedPct: 0 });
    expect(flat?.grade).toBe("MIXED");
    expect(flat?.reason).toContain("nowhere");
    expect(gradeDecision({ entry: { action: "BUY" }, realizedPct: null })).toBeNull();
    expect(gradeDecision({ entry: { action: "SHORT" }, realizedPct: 50 })).toBeNull();
  });
});

describe("decision-journal — the MATURITY window (the machine reminds, the owner grades)", () => {
  test("exactly 365 days → matured; 364 days → not yet (the PENDING REVIEW boundary)", () => {
    expect(isJournalEntryMature("2025-10-12", "2026-10-12")).toBe(true);
    expect(isJournalEntryMature("2025-10-13", "2026-10-12")).toBe(false);
  });

  test("malformed keys never mature (honest, never a crash)", () => {
    expect(isJournalEntryMature("", "2026-10-12")).toBe(false);
    expect(isJournalEntryMature("2026-10-12", "bad")).toBe(false);
  });
});

describe("decision-journal — the ASSUMPTION BREAK (the F3 alert lane's core)", () => {
  test("(105/100)⁴ − 1 = 21.550625% and (98/100)⁴ − 1 = −7.763184% — the annualizations, hand-checked", () => {
    expect(annualizedPatGrowthPct(105, 100)).toBeCloseTo(21.550625, 6);
    expect(annualizedPatGrowthPct(98, 100)).toBeCloseTo(-7.763184, 6);
  });

  test("annualization null-honesty: no data, a loss base, a loss latest, non-finite — never a number", () => {
    expect(annualizedPatGrowthPct(null, 100)).toBeNull();
    expect(annualizedPatGrowthPct(60, null)).toBeNull();
    expect(annualizedPatGrowthPct(60, -50)).toBeNull();
    expect(annualizedPatGrowthPct(-20, 100)).toBeNull();
    expect(annualizedPatGrowthPct(Number.NaN, 100)).toBeNull();
  });

  test("assumed 14 vs (1.01⁴−1)=4.1%/yr → 29% of the assumption → URGENT with both numbers in the detail", () => {
    const v = assessAssumptionBreak({
      assumedPct: 14,
      patLatest: 101,
      patPrev: 100,
      name: "Probe Co",
      latestPeriodLabel: "Dec 2026",
      prevPeriodLabel: "Sep 2026",
    });
    expect(v?.severity).toBe("URGENT");
    expect(v?.annualizedPct).toBe(4.1);
    expect(v?.deliverySharePct).toBe(29);
    expect(v?.detail).toContain("Assumed 14%/yr");
    expect(v?.detail).toContain("annualize to 4.1%/yr");
    expect(v?.detail).toContain("29% of the assumption");
    expect(v?.detail).toContain("(Sep 2026 → Dec 2026)");
    expect(v?.title).toContain("Probe Co's stored call assumed 14%/yr");
    expect((v?.detail ?? "").length).toBeLessThanOrEqual(1000);
  });

  test("the WATCH band: assumed 40 vs 21.550625% → 53.9% → WATCH (40–60% of the assumption)", () => {
    const v = assessAssumptionBreak({ assumedPct: 40, patLatest: 105, patPrev: 100 });
    expect(v?.severity).toBe("WATCH");
    expect(v?.annualizedPct).toBe(21.6);
    expect(v?.deliverySharePct).toBe(53.9);
  });

  test("delivery at 60%+ of the assumption → the premise is HOLDING → honestly no alert", () => {
    expect(assessAssumptionBreak({ assumedPct: 30, patLatest: 105, patPrev: 100 })).toBeNull();
  });

  test("a SHRINKING business against the assumption (98/100 → −7.8%) → URGENT at −77.6% of the assumption", () => {
    const v = assessAssumptionBreak({ assumedPct: 10, patLatest: 98, patPrev: 100 });
    expect(v?.severity).toBe("URGENT");
    expect(v?.annualizedPct).toBe(-7.8);
    expect(v?.deliverySharePct).toBe(-77.6);
  });

  test("a profit-to-loss swing between the two quarters → URGENT by any measure, the title says LOSS", () => {
    const v = assessAssumptionBreak({ assumedPct: 12, patLatest: -20, patPrev: 100, name: "Probe Co" });
    expect(v?.severity).toBe("URGENT");
    expect(v?.annualizedPct).toBeNull();
    expect(v?.deliverySharePct).toBe(0);
    expect(v?.title).toContain("LOSS");
    expect(v?.detail).toContain("swung to a loss");
  });

  test("null-honesty: no quarterly data, a loss base quarter, an assumption under 8%/yr → no alert, ever", () => {
    expect(assessAssumptionBreak({ assumedPct: 14, patLatest: null, patPrev: null })).toBeNull();
    expect(assessAssumptionBreak({ assumedPct: 14, patLatest: 101, patPrev: null })).toBeNull();
    expect(assessAssumptionBreak({ assumedPct: 12, patLatest: 60, patPrev: -50 })).toBeNull();
    expect(assessAssumptionBreak({ assumedPct: 7.9, patLatest: 101, patPrev: 100 })).toBeNull();
    expect(assessAssumptionBreak({ assumedPct: null, patLatest: 101, patPrev: 100 })).toBeNull();
  });

  test("the lane's thresholds are exactly the documented constants", () => {
    expect(ASSUMPTION_BREAK_MIN_ASSUMED_PCT).toBe(8);
    expect(ASSUMPTION_BREAK_WATCH_SHARE).toBe(0.6);
    expect(ASSUMPTION_BREAK_URGENT_SHARE).toBe(0.4);
  });
});

describe("decision-journal — readGrowthAssumption (the driversJson echo ladder)", () => {
  test("the growth base the call actually used (fundamentalsRatePct) wins over the historical driver", () => {
    expect(readGrowthAssumption({ fundamentalsRatePct: 10, earningsCagrPct: 20 })).toBe(10);
    expect(readGrowthAssumption({ fundamentalsRatePct: 12.5 })).toBe(12.5);
  });

  test("older rows fall back to the historical earnings-CAGR driver; nothing on the row → null", () => {
    expect(readGrowthAssumption({ earningsCagrPct: 18 })).toBe(18);
    expect(readGrowthAssumption({})).toBeNull();
    expect(readGrowthAssumption(null)).toBeNull();
    expect(readGrowthAssumption({ fundamentalsRatePct: null, earningsCagrPct: null })).toBeNull();
  });
});
