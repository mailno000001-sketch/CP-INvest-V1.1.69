import { describe, expect, test } from "bun:test";
import {
  greenblattStValueLegs,
  greenblattStEventScreen,
  greenblattStSignal,
  rankGreenblattStCandidates,
  greenblattStHurdlePct,
  greenblattStRulesSelfTest,
  GREENBLATT_ST_STRUCTURE_RULES,
  GREENBLATT_ST_HURDLE_MIN_PCT,
  GREENBLATT_ST_ROA_PROXY_MIN_PCT,
  GREENBLATT_ST_PE_FLOOR,
  GREENBLATT_ST_SMALLCAP_ANCHOR_CR,
  GREENBLATT_ST_EVENT_WINDOW_DAYS,
  GREENBLATT_ST_INSIDER_CLUSTER_MIN,
  type GreenblattStValueInput,
  type GreenblattStEventInput,
} from "../../src/lib/engine/shortterm-greenblatt-rules";
import { GREENBLATT_CANON } from "../../src/lib/engine/masters-canon";

function valueInput(overrides: Partial<GreenblattStValueInput> = {}): GreenblattStValueInput {
  return {
    marketCapCr: 850,
    ebitCr: 90,
    totalDebtCr: 100,
    cashCr: 50,
    currentAssetsCr: 80,
    currentLiabilitiesCr: 30,
    fixedAssetsCr: 180,
    patCr: 60,
    totalAssetsCr: 600,
    fcfCr: 40,
    equityCr: 400,
    cfoCr: 100,
    pe: 12,
    pb: 1.2,
    gsec10yPct: 7,
    financial: false,
    utilityLike: false,
    ...overrides,
  };
}

function emptyEvents(overrides: Partial<GreenblattStEventInput> = {}): GreenblattStEventInput {
  return {
    rightsIssues: [],
    buybacks: [],
    demergers: [],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: 0,
    insiderSellCount90d: 0,
    recentIpo: null,
    ...overrides,
  };
}

describe("SHORTTERM-GREENBLATT-RULES · the value legs (the three-book math on stored statements)", () => {
  test("earnings yield EBIT 90 ÷ EV (850+100−50=900) = 10.00% clears the 7% live-G-sec hurdle [GB-218 · GB-003]", () => {
    const r = greenblattStValueLegs(valueInput());
    expect(r.earningsYieldPct).not.toBeNull();
    expect(Math.abs((r.earningsYieldPct ?? 0) - 10)).toBeLessThan(1e-9);
    expect(r.hurdlePct).toBe(7);
    expect(r.earningsYieldPass).toBe(true);
  });

  test("return on capital EBIT 90 ÷ (NWC 0 + NFA 180) = 50.00% clears the 15% anchor [GB-217]", () => {
    const r = greenblattStValueLegs(valueInput());
    expect(Math.abs((r.returnOnCapitalPct ?? 0) - 50)).toBeLessThan(1e-9);
    expect(r.rocPass).toBe(true);
    expect(r.combinedPass).toBe(true);
  });

  test("the 6% floor holds below it: G-sec 4% ⇒ hurdle 6% (P-03: the minimum, never lower) [GB-003]", () => {
    expect(greenblattStHurdlePct(4)).toBe(GREENBLATT_ST_HURDLE_MIN_PCT);
    expect(greenblattStHurdlePct(null)).toBe(GREENBLATT_ST_HURDLE_MIN_PCT);
    expect(greenblattStHurdlePct(7.4)).toBe(7.4);
  });

  test("a below-hurdle earnings yield is a measured FAIL, never a hidden number [GB-218]", () => {
    const r = greenblattStValueLegs(valueInput({ ebitCr: 18 }));
    expect(Math.abs((r.earningsYieldPct ?? 0) - 2)).toBeLessThan(1e-9);
    expect(r.earningsYieldPass).toBe(false);
    expect(r.combinedPass).toBe(false);
  });

  test("the MF proxy leg: ROA 10% < the 25% proxy minimum is a FAIL; P/E ≤ 5 is eliminated as unusual [GB-175 · GB-179]", () => {
    const r = greenblattStValueLegs(valueInput());
    expect(Math.abs((r.roaPct ?? 0) - 10)).toBeLessThan(1e-9);
    expect(r.mfProxyPass).toBe(false);
    const r2 = greenblattStValueLegs(valueInput({ patCr: 300, totalAssetsCr: 600, pe: 4 }));
    expect(Math.abs((r2.roaPct ?? 0) - 50)).toBeLessThan(1e-9);
    expect(r2.mfProxyPass).toBe(false);
    expect(GREENBLATT_ST_ROA_PROXY_MIN_PCT).toBe(25);
    expect(GREENBLATT_ST_PE_FLOOR).toBe(5);
  });

  test("the statistical bargain: P/B 1.2 ≤ 2 and P/CF 8.5 ≤ 10 both pass [GB-241, PR-11]", () => {
    const r = greenblattStValueLegs(valueInput());
    expect(r.statisticalBargainPass).toBe(true);
    const r2 = greenblattStValueLegs(valueInput({ cfoCr: 40 }));
    expect(r2.statisticalBargainPass).toBe(false);
  });

  test("FCF 40 on mcap 850 ⇒ 4.71% positive yield [GB-220]", () => {
    const r = greenblattStValueLegs(valueInput());
    expect(Math.abs((r.fcfYieldPct ?? 0) - 4000 / 850)).toBeLessThan(1e-9);
    expect(r.legs.find((l) => l.id === "GB-220")?.pass).toBe(true);
  });

  test("the institutional-radar gate: mcap 850 ≤ 5000 anchor passes; 9000 fails [GB-010, P-10]", () => {
    expect(greenblattStValueLegs(valueInput()).smallCapPass).toBe(true);
    expect(greenblattStValueLegs(valueInput({ marketCapCr: 9000 })).smallCapPass).toBe(false);
    expect(GREENBLATT_ST_SMALLCAP_ANCHOR_CR).toBe(5000);
  });

  test("a thin record abstains on every leg — 0 measurable, no score guessed", () => {
    const r = greenblattStValueLegs(
      valueInput({
        marketCapCr: null,
        ebitCr: null,
        totalDebtCr: null,
        cashCr: null,
        currentAssetsCr: null,
        currentLiabilitiesCr: null,
        fixedAssetsCr: null,
        patCr: null,
        totalAssetsCr: null,
        fcfCr: null,
        equityCr: null,
        cfoCr: null,
        pe: null,
        pb: null,
        gsec10yPct: null,
      }),
    );
    expect(r.measurableLegs).toBe(0);
    expect(r.legs.every((l) => l.pass === null)).toBe(true);
    expect(r.note).toContain("abstain");
  });

  test("a financial or utility company is excluded by the gates before any leg [GB-177, ST-15/R3]", () => {
    const bank = greenblattStValueLegs(valueInput({ financial: true }));
    expect(bank.excludedByGates).toBe(true);
    expect(bank.measurableLegs).toBe(0);
    expect(bank.legs[0]!.id).toBe("GB-177");
    const utility = greenblattStValueLegs(valueInput({ utilityLike: true }));
    expect(utility.excludedByGates).toBe(true);
  });

  test("determinism: two runs are byte-identical", () => {
    const a = greenblattStValueLegs(valueInput());
    const b = greenblattStValueLegs(valueInput());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("SHORTTERM-GREENBLATT-RULES · the event screen (stored corporate-change flags)", () => {
  test("a stored rights issue trips the drop-everything flag [GB-057, R-RO1]", () => {
    const r = greenblattStEventScreen(emptyEvents({ rightsIssues: [{ dateKey: "2026-11-02", title: "Board approves rights issue" }] }));
    expect(r.verdict).toBe("SITUATION_PRESENT");
    expect(r.situationCount).toBe(1);
    expect(r.flags[0]!.kind).toBe("RIGHTS_ISSUE");
    expect(r.flags[0]!.cite).toBe("GB-057");
  });

  test("a buyback carries the stored tendered share into the note [GB-099, R-R4]", () => {
    const r = greenblattStEventScreen(emptyEvents({ buybacks: [{ dateKey: "2026-10-01", title: "Buyback opens", tenderedPct: 41.5 }] }));
    expect(r.situationCount).toBe(1);
    expect(r.flags[0]!.note).toContain("41.5%");
  });

  test("a 4-vs-1 insider cluster in 90 days trips the insiders-want-it flag [GB-026, R-S2]", () => {
    const r = greenblattStEventScreen(emptyEvents({ insiderBuyCount90d: 4, insiderSellCount90d: 1 }));
    expect(r.situationCount).toBe(1);
    expect(r.flags[0]!.kind).toBe("INSIDER_CLUSTER");
    expect(GREENBLATT_ST_INSIDER_CLUSTER_MIN).toBe(3);
  });

  test("insider sells outweighing buys do NOT trip the cluster flag", () => {
    const r = greenblattStEventScreen(emptyEvents({ insiderBuyCount90d: 2, insiderSellCount90d: 3 }));
    expect(r.situationCount).toBe(0);
    expect(r.verdict).toBe("NO_STORED_SITUATION");
  });

  test("an insider count of null (no stored rows) ⇒ ABSTAINS, never a false NO_SITUATION", () => {
    const r = greenblattStEventScreen(emptyEvents({ insiderBuyCount90d: null, insiderSellCount90d: null }));
    expect(r.verdict).toBe("ABSTAINS");
  });

  test("a recent listing flags the partial-spinoff subtraction entry point [GB-049, ST-03]", () => {
    const r = greenblattStEventScreen(emptyEvents({ recentIpo: { listingDateKey: "2026-06-12", title: "Listed 2026-06-12" } }));
    expect(r.situationCount).toBe(1);
    expect(r.flags[0]!.kind).toBe("RECENT_IPO");
    expect(r.flags[0]!.cite).toBe("GB-049");
  });

  test("every flag kind carries its canon cite and the 365-day window constant", () => {
    const r = greenblattStEventScreen(
      emptyEvents({
        rightsIssues: [{ dateKey: "d", title: "rights" }],
        buybacks: [{ dateKey: "d", title: "buyback", tenderedPct: null }],
        demergers: [{ dateKey: "d", title: "demerger" }],
        divestments: [{ dateKey: "d", title: "divestment" }],
        delistings: [{ dateKey: "d", title: "delisting" }],
      }),
    );
    expect(r.situationCount).toBe(5);
    const cites = r.flags.map((f) => f.cite).sort();
    expect(cites).toEqual(["GB-016", "GB-057", "GB-080", "GB-096", "GB-099"]);
    expect(GREENBLATT_ST_EVENT_WINDOW_DAYS).toBe(365);
  });
});

describe("SHORTTERM-GREENBLATT-RULES · the per-name signal and the board rank", () => {
  test("healthy value legs + a rights flag ⇒ CANDIDATE with a numeric score", () => {
    const v = greenblattStValueLegs(valueInput());
    const e = greenblattStEventScreen(emptyEvents({ rightsIssues: [{ dateKey: "2026-11-02", title: "rights" }] }));
    const s = greenblattStSignal(v, e);
    expect(s.verdict).toBe("CANDIDATE");
    expect(s.scorePct).not.toBeNull();
    expect(s.scorePct!).toBeGreaterThan(60);
    expect(s.cites).toContain("GB-057");
  });

  test("nothing measurable ⇒ ABSTAINS with a null score", () => {
    const v = greenblattStValueLegs(valueInput({ marketCapCr: null, ebitCr: null, totalDebtCr: null, cashCr: null, currentAssetsCr: null, currentLiabilitiesCr: null, fixedAssetsCr: null, patCr: null, totalAssetsCr: null, fcfCr: null, equityCr: null, cfoCr: null, pe: null, pb: null }));
    const e = greenblattStEventScreen(emptyEvents({ insiderBuyCount90d: null, insiderSellCount90d: null }));
    const s = greenblattStSignal(v, e);
    expect(s.verdict).toBe("ABSTAINS");
    expect(s.scorePct).toBeNull();
  });

  test("no situation and failing value legs ⇒ NONE (a measured no, not a punishment)", () => {
    const v = greenblattStValueLegs(valueInput({ ebitCr: 5 }));
    const e = greenblattStEventScreen(emptyEvents());
    const s = greenblattStSignal(v, e);
    expect(s.verdict).toBe("NONE");
  });

  test("the board ranks CANDIDATE first, then situation count, then score; the note names the counts", () => {
    const board = rankGreenblattStCandidates([
      { ticker: "AAA", name: "A", situationCount: 0, valuePassed: 1, valueMeasurable: 6, signal: "WATCH", scorePct: 40, flagKinds: [] },
      { ticker: "BBB", name: "B", situationCount: 2, valuePassed: 5, valueMeasurable: 6, signal: "CANDIDATE", scorePct: 82, flagKinds: ["RIGHTS_ISSUE"] },
      { ticker: "CCC", name: "C", situationCount: 1, valuePassed: 2, valueMeasurable: 6, signal: "WATCH", scorePct: 55, flagKinds: ["BUYBACK"] },
    ]);
    expect(board.rows.map((r) => r.ticker)).toEqual(["BBB", "CCC", "AAA"]);
    expect(board.scanned).toBe(3);
    expect(board.withSituation).toBe(2);
    expect(board.candidates).toBe(1);
    expect(board.watch).toBe(2);
    expect(board.note).toContain("3 names scanned");
  });
});

describe("SHORTTERM-GREENBLATT-RULES · the measured-coverage map (the AI engine's contract)", () => {
  test("every structure id exists in the ST slice of GREENBLATT_CANON", () => {
    const stIds = new Set(GREENBLATT_CANON.filter((i) => i.category === "ST").map((i) => i.id));
    const structureIds = GREENBLATT_ST_STRUCTURE_RULES.flatMap((s) => s.rules);
    for (const id of structureIds) expect(stIds.has(id)).toBe(true);
  });

  test("the map carries 21 distinct ids across 5 structures (value legs · gates · proxy/bargains · event flags · legacy bridge)", () => {
    const structureIds = GREENBLATT_ST_STRUCTURE_RULES.flatMap((s) => s.rules);
    expect(structureIds.length).toBe(21);
    expect(new Set(structureIds).size).toBe(21);
    expect(GREENBLATT_ST_STRUCTURE_RULES.map((s) => s.name)).toEqual([
      "value-legs",
      "hurdle-and-gates",
      "proxy-screen-and-bargains",
      "event-flags",
      "legacy-st-bridge",
    ]);
  });

  test("the self-test: 16/16 hand-derived checks green", () => {
    const r = greenblattStRulesSelfTest();
    expect(r.passed).toBe(r.total);
    expect(r.total).toBe(16);
    for (const c of r.checks) expect(c.pass).toBe(true);
  });
});
