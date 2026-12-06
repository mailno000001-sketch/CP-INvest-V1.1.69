import { describe, expect, test } from "bun:test";
import {
  type HalanMfCellFit,
  type HalanMfCellName,
  halanMfLegs,
  halanMfSignal,
  rankHalanMfCandidates,
  halanMfRulesSelfTest,
  halanRiskRank,
  HALAN_MF_STRUCTURE_RULES,
  HALAN_MF_MIN_HISTORY_YEARS,
  HALAN_MF_MIN_HOLDINGS,
  HALAN_MF_INDEX_AUM_MIN_CR,
  HALAN_MF_INDEX_TE_MAX_PCT,
  HALAN_MF_TURNOVER_ANCHOR_PCT,
  type HalanMfFundInput,
} from "../../src/lib/engine/mutual-fund-halan-rules";

const base: HalanMfFundInput = {
  schemeName: "Test Nifty 50 Index Fund · Direct Plan · Growth",
  category: "Index",
  riskLevel: "Very High",
  expenseRatioPct: 0.18,
  aumCr: 5200,
  return1yPct: 12,
  return3yCagrPct: 14,
  return5yCagrPct: 13,
  returnSiP5yXirrPct: 12.5,
  inceptionDateKey: "2015-06-30",
  holdingsCount: 50,
  portfolioTurnoverPct: 5,
  exitLoadNote: "Nil exit load",
  benchmarkLabel: "Nifty 50 TRI",
  trackingErrorPct: 0.05,
  categoryMedian3y: 13,
  categoryMedian5y: 12,
};

describe("MUTUAL-FUND-HALAN-RULES · the known-answer self-test", () => {
  test("the engine's own 17-check self-test passes (the hand-derived fixtures)", () => {
    const r = halanMfRulesSelfTest();
    expect(r.total).toBe(17);
    for (const c of r.checks) {
      expect(c.pass).toBe(true);
    }
    expect(r.passed).toBe(17);
  });

  test("the measured-coverage map carries 49 distinct canon ids across 7 structures (the AI engine consumes it)", () => {
    const ids = HALAN_MF_STRUCTURE_RULES.flatMap((s) => s.rules);
    expect(HALAN_MF_STRUCTURE_RULES.length).toBe(7);
    expect(ids.length).toBe(49);
    expect(new Set(ids).size).toBe(49);
    expect(ids.every((id) => id.startsWith("MH-") || id.startsWith("MFI-"))).toBe(true);
  });

  test("the exported thresholds are the book's own numbers (5-year record · 25 holdings · Rs 500 Cr index AUM · 0.10% TE · the labelled churn anchor)", () => {
    expect(HALAN_MF_MIN_HISTORY_YEARS).toBe(5);
    expect(HALAN_MF_MIN_HOLDINGS).toBe(25);
    expect(HALAN_MF_INDEX_AUM_MIN_CR).toBe(500);
    expect(HALAN_MF_INDEX_TE_MAX_PCT).toBe(0.1);
    expect(HALAN_MF_TURNOVER_ANCHOR_PCT).toBe(100);
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the risk-o-meter rank helper", () => {
  test("the six SEBI levels map to ranks 0-5-ish with case tolerance, unknown labels abstain", () => {
    expect(halanRiskRank("Low")).toBe(1);
    expect(halanRiskRank("low to moderate")).toBe(2);
    expect(halanRiskRank("Moderately Low")).toBe(2);
    expect(halanRiskRank("Moderate")).toBe(3);
    expect(halanRiskRank("Moderately High")).toBe(4);
    expect(halanRiskRank("High")).toBe(5);
    expect(halanRiskRank("Very High")).toBe(6);
    expect(halanRiskRank("bizarre label")).toBeNull();
    expect(halanRiskRank(null)).toBeNull();
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the buy-form legs (hard)", () => {
  test("[MH-163/MH-164] direct+growth passes; regular and IDCW each hard-fail", () => {
    const good = halanMfLegs(base);
    expect(good.legs.find((l) => l.id === "MH-163")?.pass).toBe(true);
    expect(good.legs.find((l) => l.id === "MH-164")?.pass).toBe(true);

    const regular = halanMfLegs({ ...base, schemeName: "Test Nifty 50 Index Fund · Regular Plan · Growth" });
    expect(regular.legs.find((l) => l.id === "MH-163")?.pass).toBe(false);
    expect(regular.hardFails).toContain("MH-163");
    expect(halanMfSignal(regular).verdict).toBe("NOT FIT");

    const idcw = halanMfLegs({ ...base, schemeName: "Test Nifty 50 Index Fund · Direct Plan · IDCW Option" });
    expect(idcw.legs.find((l) => l.id === "MH-164")?.pass).toBe(false);
    expect(halanMfSignal(idcw).verdict).toBe("NOT FIT");
  });

  test("[MH-162] a plan-less name abstains; an FMP name hard-fails the open-ended leg", () => {
    const plain = halanMfLegs({ ...base, schemeName: "Test Nifty 50 Index Fund" });
    expect(plain.legs.find((l) => l.id === "MH-163")?.pass).toBeNull();
    expect(plain.legs.find((l) => l.id === "MH-164")?.pass).toBeNull();
    expect(plain.plan).toBeNull();

    const fmp = halanMfLegs({ ...base, schemeName: "Test FMP 370D · Direct Plan · Growth" });
    expect(fmp.legs.find((l) => l.id === "MH-162")?.pass).toBe(false);
    expect(fmp.hardFails).toContain("MH-162");
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the index funnel [MH-251 · MH-252 · MH-253]", () => {
  test("a bellwether Nifty 50 tracker at 0.18% TER, Rs 5,200 Cr, TE 0.05% clears every funnel leg", () => {
    const r = halanMfLegs(base);
    expect(r.legs.find((l) => l.id === "MH-252")?.pass).toBe(true);
    expect(r.legs.find((l) => l.id === "MH-251")?.pass).toBe(true);
    expect(r.legs.find((l) => l.name.includes("AUM"))?.pass).toBe(true);
    expect(r.legs.find((l) => l.name.includes("tracking error"))?.pass).toBe(true);
    expect(r.legs.find((l) => l.name.includes("excellent band"))?.pass).toBe(true);
  });

  test("a bespoke factor ETF with thin AUM and 0.4% TE fails the funnel (bellwether · not-ETF · AUM · TE)", () => {
    const r = halanMfLegs({
      ...base,
      schemeName: "Test Alpha Low Vol Factor ETF · Direct Plan · Growth",
      aumCr: 120,
      trackingErrorPct: 0.4,
      expenseRatioPct: 0.55,
    });
    expect(r.legs.find((l) => l.id === "MH-252")?.pass).toBe(false);
    expect(r.legs.find((l) => l.id === "MH-251")?.pass).toBe(false);
    expect(r.legs.find((l) => l.name.includes("AUM"))?.pass).toBe(false);
    expect(r.legs.find((l) => l.name.includes("tracking error"))?.pass).toBe(false);
    expect(r.hardFails).toContain("MH-253");
  });

  test("non-index schemes abstain on every index-funnel leg (scope honesty, never a fail)", () => {
    const r = halanMfLegs({ ...base, category: "Large Cap", schemeName: "Test Large Cap Fund · Direct Plan · Growth" });
    expect(r.legs.find((l) => l.id === "MH-252")?.pass).toBeNull();
    expect(r.legs.find((l) => l.id === "MH-251")?.pass).toBeNull();
    expect(r.isIndex).toBe(false);
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the debt risk band and the cell map", () => {
  test("[MH-208] banking & PSU debt at low-to-moderate risk fits EMERGENCY and NEAR cells STRONG", () => {
    const r = halanMfLegs({
      ...base,
      schemeName: "Test Banking & PSU Debt Fund · Direct Plan · Growth",
      category: "Debt",
      riskLevel: "Low to Moderate",
      expenseRatioPct: 0.35,
      trackingErrorPct: null,
    });
    expect(r.legs.find((l) => l.id === "MH-208")?.pass).toBe(true);
    expect(r.cells.find((c) => c.cell === "EMERGENCY")?.fit).toBe("STRONG");
    expect(r.cells.find((c) => c.cell === "NEAR")?.fit).toBe("STRONG");
  });

  test("[MH-208] a High-rated credit scheme hard-fails the debt band and reads NOT FIT", () => {
    const r = halanMfLegs({ ...base, schemeName: "Test Credit Risk Fund · Direct Plan · Growth", category: "Debt", riskLevel: "High", trackingErrorPct: null });
    expect(r.legs.find((l) => l.id === "MH-208")?.pass).toBe(false);
    expect(r.hardFails).toContain("MH-208");
    expect(halanMfSignal(r).verdict).toBe("NOT FIT");
  });

  test("[MH-209/MH-271] a hybrid scheme fits the MEDIUM cell and only WATCHes the LONG cell", () => {
    const r = halanMfLegs({
      ...base,
      schemeName: "Test Aggressive Hybrid Fund · Direct Plan · Growth",
      category: "Hybrid",
      riskLevel: "Moderately High",
    });
    expect(r.cells.find((c) => c.cell === "MEDIUM")?.fit).toBe("STRONG");
    expect(r.cells.find((c) => c.cell === "LONG")?.fit).toBe("WATCH");
    expect(r.cells.find((c) => c.cell === "EMERGENCY")?.fit).toBe("NOT FIT");
  });

  test("[MH-142] a sectoral/thematic scheme hard-fails the core-portfolio gate; the LONG cell drops to WATCH", () => {
    const r = halanMfLegs({ ...base, schemeName: "Test PSU Thematic Fund · Direct Plan · Growth", category: "Sectoral/Thematic" });
    expect(r.legs.find((l) => l.id === "MH-142")?.pass).toBe(false);
    expect(r.hardFails).toContain("MH-142");
    expect(r.cells.find((c) => c.cell === "LONG")?.fit).toBe("WATCH");
  });

  test("an equity fund never fits the EMERGENCY or NEAR cells (risk-to-horizon [MH-209])", () => {
    const r = halanMfLegs({ ...base, category: "Multi Cap", schemeName: "Test Multi Cap Fund · Direct Plan · Growth", riskLevel: "Very High" });
    expect(r.cells.find((c) => c.cell === "EMERGENCY")?.fit).toBe("NOT FIT");
    expect(r.cells.find((c) => c.cell === "NEAR")?.fit).toBe("NOT FIT");
    expect(r.cells.find((c) => c.cell === "LONG")?.fit).toBe("STRONG");
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the selection-funnel legs", () => {
  test("[MH-247] the 5-year boundary passes and 4.9 years fails (watch-level, never hard)", () => {
    const at5 = halanMfLegs({ ...base, inceptionDateKey: "2021-12-05" });
    expect(at5.legs.find((l) => l.id === "MH-247")?.pass).toBe(true);
    const young = halanMfLegs({ ...base, inceptionDateKey: "2023-06-30" });
    expect(young.legs.find((l) => l.id === "MH-247")?.pass).toBe(false);
    expect(young.hardFails.includes("MH-247")).toBe(false);
  });

  test("[MH-240] both windows above the category median pass; both below fail; one measurable abstains", () => {
    expect(halanMfLegs(base).legs.find((l) => l.id === "MH-240")?.pass).toBe(true);
    expect(halanMfLegs({ ...base, return3yCagrPct: 10, return5yCagrPct: 9 }).legs.find((l) => l.id === "MH-240")?.pass).toBe(false);
    expect(halanMfLegs({ ...base, return5yCagrPct: null }).legs.find((l) => l.id === "MH-240")?.pass).toBeNull();
  });

  test("[MH-250] a negative 1-year return trips the bad-year detector; a missing return abstains", () => {
    expect(halanMfLegs({ ...base, return1yPct: -8 }).legs.find((l) => l.id === "MH-250")?.pass).toBe(false);
    expect(halanMfLegs({ ...base, return1yPct: null }).legs.find((l) => l.id === "MH-250")?.pass).toBeNull();
  });

  test("[MH-114/MH-186/MH-197/MH-166/MH-296] the count, exit-load, benchmark, SIP and churn legs", () => {
    expect(halanMfLegs({ ...base, holdingsCount: 18 }).legs.find((l) => l.id === "MH-114")?.pass).toBe(false);
    expect(halanMfLegs({ ...base, exitLoadNote: null }).legs.find((l) => l.id === "MH-186")?.pass).toBeNull();
    expect(halanMfLegs({ ...base, benchmarkLabel: null }).legs.find((l) => l.id === "MH-197")?.pass).toBeNull();
    expect(halanMfLegs({ ...base, returnSiP5yXirrPct: -2 }).legs.find((l) => l.id === "MH-166")?.pass).toBe(false);
    expect(halanMfLegs({ ...base, portfolioTurnoverPct: 240 }).legs.find((l) => l.id === "MH-296")?.pass).toBe(false);
  });

  test("[MH-143] the book's six useful equity categories pass; flexi/value sit outside with an abstain", () => {
    expect(halanMfLegs({ ...base, category: "Multi Cap", schemeName: "Test Multi Cap Fund · Direct Plan · Growth" }).legs.find((l) => l.id === "MH-143")?.pass).toBe(true);
    expect(halanMfLegs({ ...base, category: "Flexi Cap", schemeName: "Test Flexi Cap Fund · Direct Plan · Growth" }).legs.find((l) => l.id === "MH-143")?.pass).toBeNull();
  });
});

describe("MUTUAL-FUND-HALAN-RULES · the verdict and the board", () => {
  test("the healthy bellwether index fund reads STRONG FIT with a numeric score", () => {
    const s = halanMfSignal(halanMfLegs(base));
    expect(s.verdict).toBe("STRONG FIT");
    expect(s.scorePct).toBe(100);
    expect(s.reason).toContain("Far Away");
  });

  test("a thin record withholds the verdict (ABSTAINS, score null — the null-honest law)", () => {
    const empty: HalanMfFundInput = {
      schemeName: "Unknown Scheme",
      category: null,
      riskLevel: null,
      expenseRatioPct: null,
      aumCr: null,
      return1yPct: null,
      return3yCagrPct: null,
      return5yCagrPct: null,
      returnSiP5yXirrPct: null,
      inceptionDateKey: null,
      holdingsCount: null,
      portfolioTurnoverPct: null,
      exitLoadNote: null,
      benchmarkLabel: null,
      trackingErrorPct: null,
      categoryMedian3y: null,
      categoryMedian5y: null,
    };
    const read = halanMfLegs(empty);
    expect(read.measurableLegs).toBeLessThan(3);
    const s = halanMfSignal(read);
    expect(s.verdict).toBe("ABSTAINS");
    expect(s.scorePct).toBeNull();
  });

  test("the board ranks STRONG FIT > FIT > WATCH > ABSTAINS > NOT FIT and slices the byCell map", () => {
    const row = (fundId: string, verdict: "STRONG FIT" | "FIT" | "WATCH" | "NOT FIT", cells: HalanMfCellName[] = ["LONG"]) => ({
      fundId,
      schemeName: `Scheme ${fundId}`,
      category: "Index",
      verdict,
      scorePct: 60,
      cells: cells.map((c): HalanMfCellFit => ({ cell: c, fit: "STRONG", cite: "MH-272", note: "probe" })),
      legSummary: "probe",
    });
    const board = rankHalanMfCandidates([row("a", "FIT"), row("b", "STRONG FIT"), row("c", "WATCH"), row("d", "NOT FIT")]);
    expect(board.rows.map((r) => r.fundId)).toEqual(["b", "a", "c", "d"]);
    expect(board.byCell.LONG.map((r) => r.fundId)).toEqual(["b", "a", "c"]);
    expect(board.byCell.EMERGENCY).toHaveLength(0);
    expect(board.note).toContain("4 schemes read");
  });
});
