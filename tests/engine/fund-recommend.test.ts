import { describe, expect, test } from "bun:test";
import { recommendBestFunds, type FundRecommendCandidate } from "@/lib/engine/fund-recommend";

function fund(overrides?: Partial<FundRecommendCandidate>): FundRecommendCandidate {
  return {
    id: "f1",
    schemeName: "Fixture Flexi Cap Fund — Direct Plan Growth",
    fundHouse: "Fixture AMC",
    category: "Flexi Cap",
    aumCr: 8000,
    expenseRatioPct: 0.6,
    return1yPct: 18,
    return3yCagrPct: 15,
    return5yCagrPct: 14,
    riskLevel: "Very High Risk",
    inceptionDateKey: "2015-06-30",
    fundScore: 82,
    masterConsensus: 74,
    halanScore: 78,
    riskMetrics: { volPct: 14, sharpe: 1.2, sortino: 1.4, betaPct: 96, alphaPct: 2.5 },
    holdingsCount: 31,
    ...overrides,
  };
}

describe("recommendBestFunds — the podium engine", () => {
  test("ranks within category, top pick first, with plain reasons and direct+growth bonus", () => {
    const strong = fund();
    const weak = fund({
      id: "f2",
      schemeName: "Fixture Flexi Cap Fund — Regular Plan IDCW",
      fundScore: 45,
      masterConsensus: 40,
      return3yCagrPct: 9,
      expenseRatioPct: 1.8,
      riskMetrics: { volPct: 18, sharpe: 0.4, sortino: 0.5, betaPct: 110, alphaPct: -1 },
    });
    const out = recommendBestFunds([weak, strong]);
    expect(out.categories.length).toBe(1);
    const cat = out.categories[0]!;
    expect(cat.category).toBe("Flexi Cap");
    expect(cat.fundsEvaluated).toBe(2);
    expect(cat.picks[0]!.fundId).toBe("f1");
    expect(cat.picks[0]!.compositeScore!).toBeGreaterThan(cat.picks[1]!.compositeScore!);
    expect(cat.picks[0]!.reasons.some((r) => r.includes("82/100"))).toBe(true);
    expect(cat.picks[0]!.reasons.some((r) => r.includes("Direct + Growth"))).toBe(true);
    expect(cat.picks[1]!.cautions.some((c) => c.includes("higher side"))).toBe(true);
  });

  test("reasons narrate the return gap vs the category's typical and the Sharpe edge", () => {
    const peer = fund({ id: "peer", schemeName: "Peer Flexi Cap — Direct Growth", return3yCagrPct: 11, fundScore: 60, masterConsensus: 50, riskMetrics: { volPct: 15, sharpe: 0.7, sortino: 0.8, betaPct: 100, alphaPct: 0 } });
    const third = fund({ id: "third", schemeName: "Third Flexi Cap — Direct Growth", return3yCagrPct: 10, fundScore: 55, masterConsensus: 48, riskMetrics: { volPct: 16, sharpe: 0.5, sortino: 0.6, betaPct: 104, alphaPct: 0.5 } });
    const out = recommendBestFunds([fund(), peer, third]);
    const pick = out.categories[0]!.picks[0]!;
    expect(pick.reasons.some((r) => r.includes("beats the category's typical"))).toBe(true);
    expect(pick.reasons.some((r) => r.includes("Sharpe"))).toBe(true);
  });

  test("composite is null-honest: no measurable data → NO picks, honest gap line (never a guessed podium)", () => {
    const ghost = fund({
      id: "ghost",
      schemeName: "Ghost Fund — Direct Growth",
      fundScore: null,
      masterConsensus: null,
      return3yCagrPct: null,
      riskMetrics: null,
      expenseRatioPct: null,
      inceptionDateKey: null,
      return1yPct: null,
      return5yCagrPct: null,
      aumCr: null,
    });
    const out = recommendBestFunds([ghost]);
    expect(out.categories[0]!.picks.length).toBe(0);
    expect(out.overall.length).toBe(0);
    expect(out.honestGaps.length).toBe(1);
    expect(out.honestGaps[0]!).toContain("never a guessed podium");
  });

  test("a rankable fund never shares the podium with an unrankable one", () => {
    const good = fund();
    const ghost = fund({
      id: "ghost",
      schemeName: "Ghost Fund — Direct Growth",
      fundScore: null,
      masterConsensus: null,
      return3yCagrPct: null,
      riskMetrics: null,
      expenseRatioPct: null,
      inceptionDateKey: null,
      return1yPct: null,
      return5yCagrPct: null,
      aumCr: null,
    });
    const out = recommendBestFunds([good, ghost]);
    expect(out.categories[0]!.picks.length).toBe(1);
    expect(out.categories[0]!.picks[0]!.fundId).toBe("f1");
    expect(out.categories[0]!.picks[0]!.compositeScore).not.toBeNull();
    expect(out.honestGaps.length).toBe(0);
  });

  test("weights renormalise when a leg is missing (score present, sharpe absent)", () => {
    const withSharpe = fund();
    const noSharpe = fund({
      id: "no-sharpe",
      schemeName: "No Sharpe Fund — Direct Growth",
      fundScore: 80,
      riskMetrics: null,
    });
    const out = recommendBestFunds([withSharpe, noSharpe]);
    expect(out.categories[0]!.picks[1]!.compositeScore).not.toBeNull();
  });

  test("sectoral/thematic picks carry the concentration caution; 1-year spike carries the heat caution", () => {
    const hot = fund({
      id: "hot",
      schemeName: "Fixture PSU Theme Fund — Direct Growth",
      category: "Sectoral/Thematic",
      return1yPct: 45,
      return3yCagrPct: 15,
    });
    const out = recommendBestFunds([hot]);
    const pick = out.categories[0]!.picks[0]!;
    expect(pick.cautions.some((c) => c.includes("sectoral/thematic"))).toBe(true);
    expect(pick.cautions.some((c) => c.includes("spiked well above"))).toBe(true);
  });

  test("overall podium spans categories and is capped at overallCount", () => {
    const a = fund({ id: "a", category: "Large Cap", schemeName: "A — Direct Growth" });
    const b = fund({ id: "b", category: "Mid Cap", schemeName: "B — Direct Growth" });
    const c = fund({ id: "c", category: "Small Cap", schemeName: "C — Direct Growth" });
    const d = fund({ id: "d", category: "ELSS", schemeName: "D — Direct Growth" });
    const out = recommendBestFunds([a, b, c, d], { overallCount: 3, perCategory: 2 });
    expect(out.overall.length).toBe(3);
    expect(new Set(out.overall.map((p) => p.category)).size).toBe(3);
    expect(out.categories.length).toBe(4);
  });

  test("very large AUM and short history produce their named cautions", () => {
    const mega = fund({ id: "mega", aumCr: 62000, inceptionDateKey: "2024-06-30", schemeName: "Mega New Fund — Direct Growth" });
    const out = recommendBestFunds([mega]);
    const pick = out.categories[0]!.picks[0]!;
    expect(pick.cautions.some((c) => c.includes("₹50,000 Cr"))).toBe(true);
    expect(pick.cautions.some((c) => c.includes("too short"))).toBe(true);
  });

  test("categories sort by evaluated fund count; methodology text is present", () => {
    const a = fund({ id: "a1", category: "Large Cap", schemeName: "A1 — Direct Growth" });
    const b = fund({ id: "b1", category: "Large Cap", schemeName: "B1 — Direct Growth" });
    const c = fund({ id: "c1", category: "Debt", schemeName: "C1 — Direct Growth" });
    const out = recommendBestFunds([a, b, c]);
    expect(out.categories[0]!.category).toBe("Large Cap");
    expect(out.methodology).toContain("null-honest");
  });
});

describe("recommendBestFunds — Part 2 upgrade legs (downside, consistency, diversification, risk-o-meter)", () => {
  test("the Sortino percentile leg ranks shallow-downside funds above deep-downside peers and narrates it", () => {
    const shallow = fund({ id: "shallow", schemeName: "Shallow Downside — Direct Growth", riskMetrics: { volPct: 12, sharpe: 1.1, sortino: 2.0, betaPct: 95, alphaPct: 1.5 } });
    const mid = fund({ id: "mid", schemeName: "Mid Downside — Direct Growth", riskMetrics: { volPct: 13, sharpe: 1.1, sortino: 1.2, betaPct: 96, alphaPct: 1 } });
    const deep = fund({ id: "deep", schemeName: "Deep Downside — Direct Growth", riskMetrics: { volPct: 14, sharpe: 1.1, sortino: 0.4, betaPct: 97, alphaPct: 0.5 } });
    const out = recommendBestFunds([deep, mid, shallow]);
    const picks = out.categories[0]!.picks;
    expect(picks[0]!.fundId).toBe("shallow");
    expect(picks[1]!.fundId).toBe("mid");
    expect(picks[2]!.fundId).toBe("deep");
    expect(picks[0]!.compositeScore!).toBeGreaterThan(picks[2]!.compositeScore!);
    expect(picks[0]!.reasons.some((r) => r.includes("Downside discipline"))).toBe(true);
    expect(picks[0]!.reasons.some((r) => r.includes("Sortino"))).toBe(true);
    expect(out.methodology).toContain("Sortino");
  });

  test("5-year consistency earns its reason; a 5-year fade earns its caution", () => {
    const steady = fund({ id: "steady", schemeName: "Steady Five — Direct Growth", return3yCagrPct: 15, return5yCagrPct: 16 });
    const out = recommendBestFunds([steady]);
    expect(out.categories[0]!.picks[0]!.reasons.some((r) => r.includes("5-year record backs it up"))).toBe(true);

    const fading = fund({ id: "fading", schemeName: "Fading Five — Direct Growth", return3yCagrPct: 15, return5yCagrPct: 10 });
    const out2 = recommendBestFunds([fading]);
    expect(out2.categories[0]!.picks[0]!.cautions.some((c) => c.includes("trails its own 3-year"))).toBe(true);
  });

  test("25+ holdings earn Halan's diversification reason; under-25 earns the concentration caution", () => {
    const spread = fund({ id: "spread", schemeName: "Spread Wide — Direct Growth", holdingsCount: 31 });
    const out = recommendBestFunds([spread]);
    expect(out.categories[0]!.picks[0]!.reasons.some((r) => r.includes("31 holdings"))).toBe(true);

    const tight = fund({ id: "tight", schemeName: "Tight Book — Direct Growth", holdingsCount: 12 });
    const out2 = recommendBestFunds([tight]);
    expect(out2.categories[0]!.picks[0]!.cautions.some((c) => c.includes("12 holdings"))).toBe(true);

    const unknown = fund({ id: "unknown", schemeName: "Unknown Book — Direct Growth", holdingsCount: null });
    const out3 = recommendBestFunds([unknown]);
    expect(out3.categories[0]!.picks[0]!.reasons.some((r) => r.includes("Well spread across"))).toBe(false);
    expect(out3.categories[0]!.picks[0]!.cautions.some((c) => c.includes("more concentrated than"))).toBe(false);
  });

  test("a Very High risk-o-meter level earns its named caution", () => {
    const spicy = fund({ id: "spicy", schemeName: "Spicy Fund — Direct Growth", riskLevel: "Very High Risk" });
    const out = recommendBestFunds([spicy]);
    expect(out.categories[0]!.picks[0]!.cautions.some((c) => c.includes("Risk-o-meter"))).toBe(true);
    expect(out.categories[0]!.picks[0]!.cautions.some((c) => c.includes("Very High Risk"))).toBe(true);
  });

  test("deep drawdown and long underwater stretch earn their named cautions", () => {
    const battered = fund({
      id: "battered",
      schemeName: "Battered Fund — Direct Growth",
      riskMetrics: { volPct: 14, sharpe: 1.1, sortino: 1.2, betaPct: 95, alphaPct: 1, maxDrawdownPct: -45, monthsUnderwater: 18 },
    });
    const out = recommendBestFunds([battered]);
    const cautions = out.categories[0]!.picks[0]!.cautions;
    expect(cautions.some((c) => c.includes("worst measured drawdown"))).toBe(true);
    expect(cautions.some((c) => c.includes("months underwater"))).toBe(true);
  });

  test("the overall podium caps at two funds per category — a beginner's spread, not one shelf", () => {
    const f1 = fund({ id: "f1", schemeName: "Flexi Alpha — Direct Growth", fundScore: 85 });
    const f2 = fund({ id: "f2", schemeName: "Flexi Beta — Direct Growth", fundScore: 82 });
    const f3 = fund({ id: "f3", schemeName: "Flexi Gamma — Direct Growth", fundScore: 79 });
    const f4 = fund({ id: "f4", schemeName: "Flexi Delta — Direct Growth", fundScore: 76 });
    const l1 = fund({ id: "l1", schemeName: "Large One — Direct Growth", category: "Large Cap", fundScore: 84 });
    const l2 = fund({ id: "l2", schemeName: "Large Two — Direct Growth", category: "Large Cap", fundScore: 81 });
    const out = recommendBestFunds([f1, f2, f3, f4, l1, l2], { perCategory: 4, overallCount: 6 });
    expect(out.overall.length).toBe(4);
    const flexiPicks = out.overall.filter((p) => p.category === "Flexi Cap");
    const largePicks = out.overall.filter((p) => p.category === "Large Cap");
    expect(flexiPicks.length).toBe(2);
    expect(largePicks.length).toBe(2);
    expect(out.overall.map((p) => p.fundId).sort()).toEqual(["f1", "f2", "l1", "l2"]);
  });

  test("weights still renormalise with the Sortino leg missing (no sortino data at all)", () => {
    const noSortino = fund({ id: "no-sortino", schemeName: "No Sortino Fund — Direct Growth", riskMetrics: null });
    const out = recommendBestFunds([noSortino]);
    expect(out.categories[0]!.picks[0]!.compositeScore).not.toBeNull();
    expect(out.categories[0]!.picks[0]!.compositeScore).toBeGreaterThan(0);
  });
});
