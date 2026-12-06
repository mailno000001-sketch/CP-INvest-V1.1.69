import { beforeEach, afterEach, describe, expect, mock, test } from "bun:test";
import {
  buildLongTermAiMessages,
  buildLongTermAiRulebook,
  buildLongTermAiBestPickMessages,
  isLongTermRuleMeasured,
  longTermRulebookStats,
  ltAiFamilyOf,
  LONGTERM_AI_CACHE_TTL_MS,
  parseLongTermAiResponse,
  parseLongTermAiBestPick,
  resetLongTermAiRulebookCacheForTests,
  runLongTermAiDeepRead,
  runLongTermAiBestPick,
  LT_AI_FAMILIES,
  type LongTermAiInput,
  type LongTermAiBestPickInput,
} from "../../src/lib/engine/longterm-ai-engine";

const baseInput: LongTermAiInput = {
  ticker: "TEST",
  companyName: "Test Compounders Ltd",
  asOfKey: "2026-12-05",
  lastClose: 1840.5,
  marketCapCr: 42000,
  deterministicNotes: [
    "Lynch engine: LYNCH-SOURCED PASS (74/100) — 21/28 measurable checks pass (6 data gaps); classified FAST GROWER (20–25% growth).",
    "Mukherjea engine: TEN-YEAR FILTER PORTFOLIO PASS (87/100) — 12/14 measurable checks pass; twin filter SAURABH MUKHERJEA PASS (10/10 testable years).",
    "Masters consensus: strong (78/100) over 3 scored master(s).",
    "Long-Term Investment Score (the 7-pillar ranker): 81/100; strict modes: STRICT SAURABH MUKHERJEA, QUALITY COMPOUNDER.",
    "Red flags: 0 high / 1 medium severity (42 rules checked, 5 data-unavailable).",
    "Valuation stage (8-method vote): REASONABLE.",
  ],
  fundamentalsNote:
    "Latest stored FY FY2025 of 11: revenue ₹5,200 Cr · EBITDA ₹1,300 Cr · PAT ₹900 Cr · FCF ₹780 Cr · total debt ₹400 Cr · cash ₹600 Cr · promoter 61.2% (pledge 0.0%) · historical P/E 32.4x",
  automatedSignal: {
    signal: "LONG-TERM SCORE 81/100",
    note: "Automated long-term engines: Long-Term Investment Score 81/100 · masters consensus 78/100 · twin filter SAURABH MUKHERJEA PASS",
    source: "long-term deterministic engines (7-pillar ranker + the three master engines + hard gates + red-flag scan)",
  },
};

function aiReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    aiSignal: "BUY",
    aiConviction: "HIGH",
    scorePct: 82,
    lynchCategoryRead: "a fast grower in a slow-growth industry — the land of the tenbaggers",
    mukherjeaFilterRead: "ten straight years above both twin-filter legs — the consistent-compounder signature",
    valuationRead: "PEG 1.1 under the fair-price rule with net cash on the balance sheet and a reasonable stage",
    findings: [
      { ruleId: "158", verdict: "PASS", evidence: "P/E 32x against 25% growth — the fair-price rule is satisfied" },
      { ruleId: "167", verdict: "PASS", evidence: "net cash position per the supplied balance sheet" },
      { ruleId: "102", verdict: "PASS", evidence: "fast grower with a solvent balance sheet per the supplied readings" },
      { ruleId: "LT-02", verdict: "PASS", evidence: "measured rule — trusted the supplied twin-filter reading" },
      { ruleId: "LT-34", verdict: "PASS", evidence: "the forensic CFO/EBITDA leg passed per the deterministic reading" },
      { ruleId: "SMB-06", verdict: "PASS", evidence: "the pricing-power question is supported by the margin trend supplied" },
      { ruleId: "PLB-18", verdict: "WATCH", evidence: "the silliest-saying discipline applies to the valuation debate" },
      { ruleId: "GB-057", verdict: "PASS", evidence: "wrong-canon id must drop" },
      { ruleId: "PLB-99", verdict: "PASS", evidence: "invented id must be dropped" },
      { ruleId: "LT-99", verdict: "PASS", evidence: "bogus Mukherjea id must be dropped too" },
    ],
    confirmation: {
      action: "CONFIRM",
      finalSignal: "BUY",
      reason: "The automated long-term read stands: the twin filter, the Lynch category and the fair-price rule all align on the supplied readings [LT-02 · 158].",
      ruleIds: ["LT-02", "158"],
    },
    riskFlags: ["valuation stage at the top of reasonable"],
    summary: "A decade-long holding case: consistent compounder economics with a fast-grower story at a fair price.",
    ...overrides,
  });
}

const baseBoard: LongTermAiBestPickInput = {
  asOfKey: "2026-12-05",
  automatedSource: "the automated best-stocks chain (probe)",
  candidates: [
    {
      ticker: "AAA", companyName: "A Compounders", listName: "BEST LONG-TERM INVESTMENT SCORES", rank: 1,
      longTermScore: 81, mastersCombinedScore: 78, lynchScore: 74, mukherjeaScore: 87, greenblattScore: 66,
      coffeeCanStatus: "SAURABH MUKHERJEA PASS", compounderScore: 72, defensiveScore: 76, gated: false,
      strictModesPassed: ["STRICT SAURABH MUKHERJEA"], redFlagCount: 0, valuationStage: "REASONABLE",
      factsNote: "probe facts AAA",
    },
    {
      ticker: "BBB", companyName: "B Cyclicals", listName: "BEST LONG-TERM INVESTMENT SCORES", rank: 2,
      longTermScore: 77, mastersCombinedScore: 69, lynchScore: 71, mukherjeaScore: 41, greenblattScore: 80,
      coffeeCanStatus: "FAIL", compounderScore: 52, defensiveScore: 60, gated: false,
      strictModesPassed: [], redFlagCount: 1, valuationStage: "CHEAP",
      factsNote: "probe facts BBB",
    },
    {
      ticker: "CCC", companyName: "C Gated", listName: "BEST LONG-TERM INVESTMENT SCORES", rank: 3,
      longTermScore: 75, mastersCombinedScore: 55, lynchScore: 48, mukherjeaScore: 33, greenblattScore: 61,
      coffeeCanStatus: "FAIL", compounderScore: 44, defensiveScore: 51, gated: true,
      strictModesPassed: [], redFlagCount: 2, valuationStage: "EXPENSIVE",
      factsNote: "probe facts CCC",
    },
  ],
};

function pickReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    bestTicker: "AAA",
    bestWhy:
      "AAA is the best long-term investment of the board: the only candidate that passes the Mukherjea twin filter on the supplied readings [LT-02], a fast grower priced under the fair-price rule [158], zero high-severity red flags and the top masters consensus (78/100) — the decade-long holding thesis both masters demand [SMB-09].",
    runnerUpTicker: "BBB",
    candidates: [
      { ticker: "AAA", aiRank: 1, verdict: "STRONG", scorePct: 82, keyStrengths: ["twin filter pass [LT-02]"], keyConcerns: ["valuation stage at the top of reasonable [PLB-18]"] },
      { ticker: "BBB", aiRank: 2, verdict: "QUALIFIED", scorePct: 61, keyStrengths: ["cheap stage [LT-20]"], keyConcerns: ["twin filter fail [LT-02]", "one high-severity red flag supplied"] },
      { ticker: "CCC", aiRank: 3, verdict: "AVOID", scorePct: 30, keyStrengths: [], keyConcerns: ["hard gates fired (supplied GATED)", "twin filter fail [LT-02]"] },
    ],
    confirmation: {
      action: "CONFIRM",
      finalSignal: "BUY",
      reason: "The automated #1 stands as the best long-term investment under the full rulebook [LT-02 · 158].",
      ruleIds: ["LT-02", "158"],
    },
    riskFlags: [],
    summary: "The board splits into one consistent compounder and two cheap-but-flawed alternatives.",
    ...overrides,
  });
}

describe("LONGTERM-AI-ENGINE · the rulebook classification", () => {
  test("the canon stats: 320 LT items, 48 code-measured, 272 AI-judgment, families partition the canon", () => {
    const stats = longTermRulebookStats();
    expect(stats.totalItems).toBe(320);
    expect(stats.measuredItems).toBe(48);
    expect(stats.aiRequiredItems).toBe(272);
    expect(stats.measuredItems + stats.aiRequiredItems).toBe(stats.totalItems);
    expect(stats.families.reduce((s, f) => s + f.items, 0)).toBe(320);
    expect(stats.families.map((f) => f.family).sort()).toEqual([...LT_AI_FAMILIES].map((f) => f.family).sort());
  });

  test("isLongTermRuleMeasured: the engine-cited ids are measured, the rest are AI-judgment", () => {
    expect(isLongTermRuleMeasured("158")).toBe(true);
    expect(isLongTermRuleMeasured("243")).toBe(true);
    expect(isLongTermRuleMeasured("LT-02")).toBe(true);
    expect(isLongTermRuleMeasured("LT-34")).toBe(true);
    expect(isLongTermRuleMeasured("LT-42")).toBe(true);
    expect(isLongTermRuleMeasured("60")).toBe(false);
    expect(isLongTermRuleMeasured("PLB-01")).toBe(false);
    expect(isLongTermRuleMeasured("SMB-16")).toBe(false);
    expect(isLongTermRuleMeasured("LT-07")).toBe(false);
    expect(isLongTermRuleMeasured("GB-057")).toBe(false);
  });

  test("ltAiFamilyOf: the legacy id ranges and the books sections land in the right families", () => {
    expect(ltAiFamilyOf({ id: "60" } as never)).toBe("lt_lynch_portfolio_psychology");
    expect(ltAiFamilyOf({ id: "98" } as never)).toBe("lt_lynch_categories");
    expect(ltAiFamilyOf({ id: "158" } as never)).toBe("lt_lynch_valuation");
    expect(ltAiFamilyOf({ id: "243" } as never)).toBe("lt_lynch_selling");
    expect(ltAiFamilyOf({ id: "LT-02" } as never)).toBe("lt_mukherjea_coffee_can");
    expect(ltAiFamilyOf({ id: "LT-23" } as never)).toBe("lt_mukherjea_valuation");
    expect(ltAiFamilyOf({ id: "LT-33" } as never)).toBe("lt_mukherjea_quality_moat");
    expect(ltAiFamilyOf({ id: "LT-52" } as never)).toBe("lt_mukherjea_behavior_planning");
    expect(ltAiFamilyOf({ id: "PLB-01", section: "lt_lynch_fund_tactics" } as never)).toBe("lt_lynch_fund_tactics");
    expect(ltAiFamilyOf({ id: "SMB-16", section: "lt_mukherjea_quality_moat" } as never)).toBe("lt_mukherjea_quality_moat");
  });

  test("the rulebook block is byte-stable across calls (R21 cache discipline) and carries the measured markers", () => {
    resetLongTermAiRulebookCacheForTests();
    const a = buildLongTermAiRulebook();
    const b = buildLongTermAiRulebook();
    expect(a).toBe(b);
    expect(a).toContain("[MEASURED-BY-CODE");
    expect(a).toContain("60 ·");
    expect(a).toContain('<family name="lt_lynch_valuation"');
    expect(a).toContain('<family name="lt_mukherjea_coffee_can"');
    expect(a).toContain("PLB-18 ·");
    expect(a).toContain("SMB-08 ·");
    expect(a).not.toContain("GB-057");
    expect(a.length).toBeGreaterThan(35_000);
  });
});

describe("LONGTERM-AI-ENGINE · the deep-read prompt (R20 pinned format · R21 static-first)", () => {
  test("the messages pin the output contract, carry the rulebook in the system block and the data last", () => {
    const msgs = buildLongTermAiMessages(baseInput);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[1]!.role).toBe("user");
    expect(msgs[0]!.content).toContain("<long_term_rulebook>");
    expect(msgs[1]!.content).toContain("<stock>");
    expect(msgs[0]!.content).toContain("lt_mukherjea_quality_moat");
    expect(msgs[0]!.content).toContain('"aiSignal": "BUY" | "WATCH" | "NONE"');
    expect(msgs[1]!.content).toContain("<ticker>TEST</ticker>");
    expect(msgs[1]!.content).toContain("Mukherjea engine: TEN-YEAR FILTER PORTFOLIO PASS");
    expect(msgs[1]!.content).toContain("historical P/E 32.4x");
    expect(msgs[1]!.content.includes("pleasantries")).toBe(false);
  });

  test("an empty deterministic list forces ABSTAIN discipline into the prompt", () => {
    const msgs = buildLongTermAiMessages({ ...baseInput, deterministicNotes: [], fundamentalsNote: null });
    expect(msgs[1]!.content).toContain("none supplied — the deterministic engines abstained");
    expect(msgs[1]!.content).toContain("every fundamentals finding must be ABSTAIN");
  });

  test("the automated signal rides in the user block and the confirmation contract rides in the system block", () => {
    const msgs = buildLongTermAiMessages(baseInput);
    expect(msgs[1]!.content).toContain("<automated_signal>");
    expect(msgs[1]!.content).toContain("signal: LONG-TERM SCORE 81/100");
    expect(msgs[0]!.content).toContain('"confirmation"');
    expect(msgs[0]!.content).toContain("the confirmation block is MANDATORY");
  });

  test("no automated signal → the ABSTAIN instruction block", () => {
    const msgs = buildLongTermAiMessages({ ...baseInput, automatedSignal: null });
    expect(msgs[1]!.content).toContain("no automated-engine signal is published");
  });
});

describe("LONGTERM-AI-ENGINE · the best-pick crosscheck prompt", () => {
  test("every candidate rides the automated board with its gates and red flags named", () => {
    const msgs = buildLongTermAiBestPickMessages(baseBoard);
    expect(msgs[0]!.content).toContain("<long_term_rulebook>");
    expect(msgs[0]!.content).toContain('"bestTicker"');
    expect(msgs[1]!.content).toContain('<candidate ticker="AAA"');
    expect(msgs[1]!.content).toContain("automated rank #1");
    expect(msgs[1]!.content).toContain("GATED (hard gates fired");
    expect(msgs[1]!.content).toContain("1 high-severity red flag(s)");
    expect(msgs[1]!.content).toContain("twin filter: FAIL");
  });

  test("the best-pick contract demands both masters cited and forbids rubber-stamping", () => {
    const msgs = buildLongTermAiBestPickMessages(baseBoard);
    expect(msgs[0]!.content).toContain("at least one Lynch id and at least one Mukherjea id");
    expect(msgs[0]!.content).toContain("never rubber-stamp");
    expect(msgs[0]!.content).toContain("judges the AUTOMATED #1 PICK");
  });
});

describe("LONGTERM-AI-ENGINE · the parser", () => {
  test("a compliant reply parses; invented and wrong-canon rule ids are dropped; families attach from the canon", () => {
    const v = parseLongTermAiResponse(aiReply(), baseInput, "glm-4.6")!;
    expect(v).not.toBeNull();
    expect(v.aiSignal).toBe("BUY");
    expect(v.aiConviction).toBe("HIGH");
    expect(v.scorePct).toBe(82);
    expect(v.findings).toHaveLength(7);
    expect(v.findings.every((f) => f.ruleId !== "GB-057" && f.ruleId !== "PLB-99" && f.ruleId !== "LT-99")).toBe(true);
    expect(v.findings.find((f) => f.ruleId === "158")!.family).toBe("lt_lynch_valuation");
    expect(v.findings.find((f) => f.ruleId === "LT-02")!.family).toBe("lt_mukherjea_coffee_can");
    expect(v.findings.find((f) => f.ruleId === "SMB-06")!.family).toBe("lt_mukherjea_quality_moat");
    expect(v.findings.find((f) => f.ruleId === "PLB-18")!.family).toBe("lt_lynch_traits_avoid");
    expect(v.lynchCategoryRead).toContain("fast grower");
    expect(v.mukherjeaFilterRead).toContain("twin-filter");
    expect(v.valuationRead).toContain("PEG");
    expect(v.riskFlags).toEqual(["valuation stage at the top of reasonable"]);
    expect(v.model).toBe("glm-4.6");
    expect(v.degraded).toBe(false);
  });

  test("ST ids from the Greenblatt canon are rejected in findings (the LT rulebook cites only the two LT masters)", () => {
    const v = parseLongTermAiResponse(aiReply({ findings: [{ ruleId: "GB-057", verdict: "PASS", evidence: "st id" }] }), baseInput, null)!;
    expect(v.findings).toHaveLength(0);
  });

  test("a fenced markdown reply still parses; garbage → null; out-of-range score → null score", () => {
    expect(parseLongTermAiResponse("```json\n" + aiReply() + "\n```", baseInput, null)).not.toBeNull();
    expect(parseLongTermAiResponse("not json at all", baseInput, null)).toBeNull();
    expect(parseLongTermAiResponse('{"aiConviction":"HIGH","scorePct":80}', baseInput, null)).toBeNull();
    const v = parseLongTermAiResponse(aiReply({ scorePct: 140, findings: [{ ruleId: "158", verdict: "PASS", evidence: "x".repeat(900) }] }), baseInput, null)!;
    expect(v.scorePct).toBeNull();
    expect(v.findings[0]!.evidence.length).toBeLessThanOrEqual(400);
  });

  test("a SELL final is NOT allowed in the long-term module (dropped to null)", () => {
    const v = parseLongTermAiResponse(aiReply({ confirmation: { action: "CONFIRM", finalSignal: "SELL", reason: "x [158].", ruleIds: ["158"] } }), baseInput, null)!;
    expect(v.confirmation).toBeNull();
    expect(v.aiSignal).toBe("BUY");
  });

  test("a compliant CONFIRM over the automated signal parses with reason and rule ids", () => {
    const v = parseLongTermAiResponse(aiReply(), baseInput, null)!;
    expect(v.confirmation!.action).toBe("CONFIRM");
    expect(v.confirmation!.automatedSignal).toBe("LONG-TERM SCORE 81/100");
    expect(v.confirmation!.finalSignal).toBe("BUY");
    expect(v.confirmation!.ruleIds).toEqual(["LT-02", "158"]);
  });
});

describe("LONGTERM-AI-ENGINE · the best-pick parser", () => {
  test("a compliant pick parses; unknown candidates drop; the automated #1 is judged", () => {
    const base = JSON.parse(pickReply()) as Record<string, unknown>;
    const pick = parseLongTermAiBestPick(
      pickReply({
        candidates: [
          ...(base.candidates as unknown[]),
          { ticker: "ZZZ", aiRank: 1, verdict: "STRONG", scorePct: 99, keyStrengths: [], keyConcerns: [] },
        ],
      }),
      baseBoard,
      "glm-4.6",
    )!;
    expect(pick.bestTicker).toBe("AAA");
    expect(pick.runnerUpTicker).toBe("BBB");
    expect(pick.bestWhy).toContain("[LT-02");
    expect(pick.candidates).toHaveLength(3);
    expect(pick.candidates.every((c) => c.ticker !== "ZZZ")).toBe(true);
    expect(pick.automatedPick).toEqual({ ticker: "AAA", listName: "BEST LONG-TERM INVESTMENT SCORES", rank: 1, score: 81 });
    expect(pick.confirmation!.action).toBe("CONFIRM");
    expect(pick.confirmation!.finalSignal).toBe("BUY");
    expect(pick.degraded).toBe(false);
  });

  test("an out-of-board bestTicker drops to null — the engine never invents a winner", () => {
    const pick = parseLongTermAiBestPick(pickReply({ bestTicker: "ZZZ" }), baseBoard, null)!;
    expect(pick.bestTicker).toBeNull();
    expect(pick.bestWhy).not.toBeNull();
  });

  test("garbage → null (no pick is issued rather than a guessed one)", () => {
    expect(parseLongTermAiBestPick("not json", baseBoard, null)).toBeNull();
  });
});

let llmRaw = aiReply();
let llmCalls = 0;
const originalFetchConfig = process.env.CC_AI_CONFIG_FILE;

beforeEach(() => {
  llmCalls = 0;
  llmRaw = aiReply();
});

afterEach(() => {
  if (originalFetchConfig === undefined) delete process.env.CC_AI_CONFIG_FILE;
  else process.env.CC_AI_CONFIG_FILE = originalFetchConfig;
});

describe("LONGTERM-AI-ENGINE · the mocked LLM gateway", () => {
  mock.module("z-ai-web-dev-sdk", () => ({
    default: {
      create: async () => ({
        chat: {
          completions: {
            create: async () => {
              llmCalls++;
              return { choices: [{ message: { content: llmRaw } }] };
            },
          },
        },
        functions: { invoke: async () => [] },
      }),
    },
  }));
});

const universalPath = require.resolve("../../src/lib/ai/universal");
const realUniversal = (await import(universalPath + "?iso=longterm-ai-engine-test-real")) as typeof import("../../src/lib/ai/universal");
const universalMaskFactory = () => ({
  ...realUniversal,
  aiClient: async () => {
    if (!process.env.CC_AI_CONFIG_FILE) {
      throw new Error(realUniversal.AI_NOT_CONFIGURED_ERROR);
    }
    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    return (await ZAI.create()) as unknown as Awaited<ReturnType<typeof realUniversal.aiClient>>;
  },
});
mock.module(universalPath, universalMaskFactory);
mock.module("../../src/lib/ai/universal", universalMaskFactory);

const { armAiTestConfig } = await import("../helpers/ai-config-fixture");

describe("LONGTERM-AI-ENGINE · runLongTermAiDeepRead (mocked gateway)", () => {
  test("a configured key + compliant reply → the full verdict, cached second call", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const v1 = await runLongTermAiDeepRead(baseInput);
      expect(v1.degraded).toBe(false);
      expect(v1.aiSignal).toBe("BUY");
      expect(llmCalls).toBe(1);
      const v2 = await runLongTermAiDeepRead(baseInput);
      expect(llmCalls).toBe(1);
      expect(v2.aiSignal).toBe(v1.aiSignal);
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("an unparseable reply → the honest degraded verdict, never a guessed signal", async () => {
    const arm = armAiTestConfig("cc-test-key");
    llmRaw = "the model went rogue and wrote prose";
    try {
      const v = await runLongTermAiDeepRead({ ...baseInput, ticker: "ROGUE" });
      expect(v.degraded).toBe(true);
      expect(v.aiSignal).toBe("NONE");
      expect(v.degradedNote).toContain("could not be parsed");
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("no key configured → the not-configured degraded verdict", async () => {
    delete process.env.CC_AI_CONFIG_FILE;
    realUniversal.invalidateAiClientCache();
    const v = await runLongTermAiDeepRead({ ...baseInput, ticker: "NOKEY" });
    expect(v.degraded).toBe(true);
    expect(v.degradedNote).toContain("not configured");
  }, 20_000);

  test("the cache TTL is 12h", () => {
    expect(LONGTERM_AI_CACHE_TTL_MS).toBe(12 * 60 * 60_000);
  });
});

describe("LONGTERM-AI-ENGINE · runLongTermAiBestPick (mocked gateway)", () => {
  test("a configured key + compliant pick → the crosscheck with the automated #1 judged and cached second call", async () => {
    const arm = armAiTestConfig("cc-test-key");
    llmRaw = pickReply();
    try {
      const p1 = await runLongTermAiBestPick(baseBoard);
      expect(p1.degraded).toBe(false);
      expect(p1.bestTicker).toBe("AAA");
      expect(p1.automatedPick!.ticker).toBe("AAA");
      expect(p1.confirmation!.action).toBe("CONFIRM");
      expect(llmCalls).toBe(1);
      const p2 = await runLongTermAiBestPick(baseBoard);
      expect(llmCalls).toBe(1);
      expect(p2.bestTicker).toBe(p1.bestTicker);
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("an unparseable pick reply → the degraded board with per-candidate ABSTAIN", async () => {
    const arm = armAiTestConfig("cc-test-key");
    llmRaw = "rogue prose pick";
    try {
      const p = await runLongTermAiBestPick({ ...baseBoard, asOfKey: "2026-12-06-rogue" });
      expect(p.degraded).toBe(true);
      expect(p.bestTicker).toBeNull();
      expect(p.candidates).toHaveLength(3);
      expect(p.candidates.every((c) => c.verdict === "ABSTAIN")).toBe(true);
    } finally {
      arm.restore();
    }
  }, 20_000);

  test("an empty board → the honest degraded note (no candidates to crosscheck)", async () => {
    const p = await runLongTermAiBestPick({ asOfKey: null, automatedSource: "probe", candidates: [] });
    expect(p.degraded).toBe(true);
    expect(p.degradedNote).toContain("No automated-engine candidates supplied");
  }, 20_000);

  test("no key configured → the not-configured degraded pick", async () => {
    delete process.env.CC_AI_CONFIG_FILE;
    realUniversal.invalidateAiClientCache();
    const p = await runLongTermAiBestPick({ ...baseBoard, asOfKey: "2026-12-06-nokey" });
    expect(p.degraded).toBe(true);
    expect(p.degradedNote).toContain("not configured");
  }, 20_000);
});
