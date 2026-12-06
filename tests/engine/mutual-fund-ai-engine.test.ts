import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { MutualFundAiInput } from "../../src/lib/engine/mutual-fund-ai-engine";

const {
  halanMfRulebookStats,
  buildMutualFundAiRulebook,
  buildMutualFundAiMessages,
  parseMutualFundAiResponse,
  runMutualFundAiDeepRead,
  isHalanMfRuleMeasured,
  HALAN_MF_AI_FAMILIES,
  MUTUAL_FUND_AI_CACHE_TTL_MS,
  MUTUAL_FUND_AI_NOT_CONFIGURED_NOTE,
  resetMutualFundAiRulebookCacheForTests,
} = await import("../../src/lib/engine/mutual-fund-ai-engine");

const baseInput: MutualFundAiInput = {
  fundId: "fund-probe-1",
  schemeName: "Test Nifty 50 Index Fund · Direct Plan · Growth",
  fundHouse: "Probe AMC",
  category: "Index",
  asOfKey: "2026-12-04",
  fundFactsNote: "AUM ₹5,200 Cr · expense ratio 0.18% · Risk-o-Meter \"Very High\" · 3Y CAGR 14.0% · 5Y SIP XIRR 12.5% · 50 holdings",
  shelfContextNote: "terminal four-pillar fund score 82/100 · category \"Index\" has 12 stored deep scheme(s)",
  deterministicNotes: [
    "Halan fit legs: 16/16 measurable legs pass",
    "Money-box cell map: EMERGENCY:NOT FIT · NEAR:NOT FIT · MEDIUM:WATCH · LONG:STRONG",
    "Halan fit verdict: STRONG FIT (score 100/100)",
  ],
  holdingsNote: "top holdings: Reliance Industries 12.3% · HDFC Bank 9.8% · ICICI Bank 8.1%",
  riskMetricsNote: "volatility 14.2% p.a. · Sharpe 1.10 · tracking error 0.050%",
  automatedSignal: { signal: "STRONG FIT", note: "Halan rulebook engine: STRONG FIT (score 100/100)", source: "the deterministic Halan money-box engine (probe)" },
};

function aiReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    aiSignal: "BUY",
    aiConviction: "HIGH",
    scorePct: 82,
    cellFitRead: "the scheme fills the Far Away (7-year-plus) cell as a bellwether index filler",
    costRead: "the 0.18% expense ratio sits inside the index excellent band",
    riskRead: "the very-high label is right for a 100% equity scheme held 7 years or more",
    findings: [
      { ruleId: "MH-163", verdict: "PASS", evidence: "the direct plan is named on the scheme" },
      { ruleId: "MH-164", verdict: "PASS", evidence: "the growth option keeps payouts compounding" },
      { ruleId: "MH-252", verdict: "PASS", evidence: "the scheme tracks the Nifty 50 bellwether" },
      { ruleId: "MH-272", verdict: "PASS", evidence: "the supplied cell map places it STRONG in the Far Away cell" },
      { ruleId: "MH-247", verdict: "PASS", evidence: "an 11-year track record clears the five-year bar" },
      { ruleId: "MFI-067", verdict: "PASS", evidence: "the legacy bellwether rule agrees with the measured reading" },
      { ruleId: "MH-208", verdict: "ABSTAIN", evidence: "not a debt scheme — out of scope" },
      { ruleId: "MH-999", verdict: "PASS", evidence: "invented id must be dropped" },
      { ruleId: "GB-057", verdict: "PASS", evidence: "wrong-canon id must be dropped too" },
      { ruleId: "SW-142", verdict: "PASS", evidence: "swing-canon id must be dropped too" },
    ],
    confirmation: {
      action: "CONFIRM",
      finalSignal: "BUY",
      reason: "the direct-growth form, the bellwether index, the honest cost band and the 11-year record keep the automated STRONG FIT standing [MH-163 · MH-252 · MH-272]",
      ruleIds: ["MH-163", "MH-252", "MH-272"],
    },
    riskFlags: ["equity risk for a 7-year-plus holding only"],
    summary: "A bellwether index filler for the Far Away cell under the two-book rulebook.",
    ...overrides,
  });
}

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=mutual-fund-ai-engine-test-real"
)) as typeof import("../../src/lib/ai/universal");

const universalMaskFactory = () => ({
  ...realUniversal,
  aiClient: async () => {
    if (!process.env.CC_AI_CONFIG_FILE) {
      throw new Error(realUniversal.AI_NOT_CONFIGURED_ERROR);
    }
    return {
      provider: realUniversal.AI_PROVIDERS[0]!,
      model: "glm-test",
      modelAuto: false,
      baseUrl: null,
      chat: { completions: { create: async () => ({ choices: [{ message: { content: aiReply() } }] }) } },
      functions: { invoke: async () => [] },
    } as unknown as Awaited<ReturnType<typeof realUniversal.aiClient>>;
  },
});
mock.module(require.resolve("../../src/lib/ai/universal"), universalMaskFactory);
mock.module("../../src/lib/ai/universal", universalMaskFactory);

beforeEach(() => {
  resetMutualFundAiRulebookCacheForTests();
  delete process.env.CC_AI_CONFIG_FILE;
  realUniversal.invalidateAiClientCache();
});

afterEach(() => {
  resetMutualFundAiRulebookCacheForTests();
});

describe("MUTUAL-FUND-AI-ENGINE · the rulebook classification", () => {
  test("the canon stats: 485 MF items, 49 code-measured, 436 AI-judgment, families partition the canon", () => {
    const stats = halanMfRulebookStats();
    expect(stats.totalItems).toBe(485);
    expect(stats.measuredItems).toBe(49);
    expect(stats.aiRequiredItems).toBe(436);
    expect(stats.measuredItems + stats.aiRequiredItems).toBe(stats.totalItems);
    expect(stats.families.reduce((s, f) => s + f.items, 0)).toBe(485);
    expect(HALAN_MF_AI_FAMILIES.length).toBe(10);
    expect(stats.families.map((f) => f.family).sort()).toEqual(
      [
        "money-box-foundations",
        "protection-insurance-estate",
        "allocation-goals-retirement",
        "fund-mechanics",
        "categories-choice-set",
        "costs-terms-benchmarks",
        "risk-and-tax",
        "selection-index-funnel",
        "portfolio-routes-rebalancing",
        "buying-behaviour-discipline",
      ].sort(),
    );
  });

  test("the measured flag marks exactly the structure-map ids", () => {
    expect(isHalanMfRuleMeasured("MH-163")).toBe(true);
    expect(isHalanMfRuleMeasured("MH-272")).toBe(true);
    expect(isHalanMfRuleMeasured("MFI-070")).toBe(true);
    expect(isHalanMfRuleMeasured("MH-001")).toBe(false);
    expect(isHalanMfRuleMeasured("MFI-002")).toBe(false);
  });

  test("the rulebook is byte-stable, family-tagged, and marks the measured ids", () => {
    const a = buildMutualFundAiRulebook();
    const b = buildMutualFundAiRulebook();
    expect(a).toBe(b);
    expect(a).toContain('<family name="money-box-foundations">');
    expect(a).toContain('<family name="selection-index-funnel">');
    expect(a).toContain("MH-001 ·");
    expect(a).toContain("MFI-001 ·");
    expect(a).toContain("[MEASURED-BY-CODE — trust the supplied deterministic reading, do not re-derive]");
    expect(a.length).toBeGreaterThan(50_000);
  });
});

describe("MUTUAL-FUND-AI-ENGINE · the prompt", () => {
  test("the messages carry the rulebook, the contract, the fund facts and the automated-signal block", () => {
    const messages = buildMutualFundAiMessages(baseInput);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("<halan_mf_rulebook>");
    expect(messages[0]?.content).toContain('"aiSignal": "BUY" | "WATCH" | "NONE"');
    expect(messages[0]?.content).toContain("Let's Talk Money 2018 + Let's Talk Mutual Funds 2023");
    const user = messages[1]?.content;
    expect(user).toContain("<scheme>");
    expect(user).toContain("Test Nifty 50 Index Fund · Direct Plan · Growth");
    expect(user).toContain("AUM ₹5,200 Cr");
    expect(user).toContain("<automated_signal>");
    expect(user).toContain("signal: STRONG FIT");
    expect(user).toContain("Halan fit legs: 16/16 measurable legs pass");
  });

  test("without an automated signal the prompt demands an ABSTAIN confirmation", () => {
    const messages = buildMutualFundAiMessages({ ...baseInput, automatedSignal: null });
    expect(messages[1]?.content).toContain("no automated-engine signal is published");
  });
});

describe("MUTUAL-FUND-AI-ENGINE · the pinned-JSON parser", () => {
  test("a valid reply parses: verdict, reads, findings (bogus + wrong-canon ids dropped), confirmation", () => {
    const v = parseMutualFundAiResponse(aiReply(), baseInput, "glm-test");
    expect(v).not.toBeNull();
    expect(v?.aiSignal).toBe("BUY");
    expect(v?.aiConviction).toBe("HIGH");
    expect(v?.scorePct).toBe(82);
    expect(v?.cellFitRead).toContain("Far Away");
    expect(v?.costRead).toContain("0.18%");
    expect(v?.findings).toHaveLength(7);
    expect(v?.findings.every((f) => f.ruleId.startsWith("MH-") || f.ruleId.startsWith("MFI-"))).toBe(true);
    expect(v?.findings.find((f) => f.ruleId === "MH-999")).toBeUndefined();
    expect(v?.findings.find((f) => f.ruleId === "GB-057")).toBeUndefined();
    expect(v?.findings.find((f) => f.ruleId === "SW-142")).toBeUndefined();
    expect(v?.confirmation).not.toBeNull();
    expect(v?.confirmation?.action).toBe("CONFIRM");
    expect(v?.confirmation?.finalSignal).toBe("BUY");
    expect(v?.confirmation?.ruleIds).toEqual(["MH-163", "MH-252", "MH-272"]);
    expect(v?.model).toBe("glm-test");
    expect(v?.degraded).toBe(false);
  });

  test("a non-ABSTAIN confirmation without a reason is dropped (the mandatory-reason law)", () => {
    const raw = aiReply({ confirmation: { action: "DOWNGRADE", finalSignal: "WATCH", reason: "", ruleIds: [] } });
    const v = parseMutualFundAiResponse(raw, baseInput, null);
    expect(v).not.toBeNull();
    expect(v?.confirmation).toBeNull();
  });

  test("an invalid aiSignal or a non-object reply returns null, never a guessed verdict", () => {
    expect(parseMutualFundAiResponse("not json at all", baseInput, null)).toBeNull();
    expect(parseMutualFundAiResponse('{"aiSignal":"HODL","scorePct":50}', baseInput, null)).toBeNull();
    expect(parseMutualFundAiResponse("{}", baseInput, null)).toBeNull();
  });

  test("scorePct outside 0-100 is dropped to null; riskFlags are capped at 10", () => {
    const raw = aiReply({ scorePct: 140, riskFlags: Array.from({ length: 15 }, (_, i) => `flag ${i}`) });
    const v = parseMutualFundAiResponse(raw, baseInput, null);
    expect(v?.scorePct).toBeNull();
    expect(v?.riskFlags).toHaveLength(10);
  });
});

describe("MUTUAL-FUND-AI-ENGINE · the deep read and the honest degrade", () => {
  test("the cache TTL is 12h", () => {
    expect(MUTUAL_FUND_AI_CACHE_TTL_MS).toBe(12 * 60 * 60_000);
  });

  test("without an AI key the deep read degrades honestly with the not-configured note", async () => {
    const v = await runMutualFundAiDeepRead(baseInput);
    expect(v.degraded).toBe(true);
    expect(v.aiSignal).toBe("NONE");
    expect(v.degradedNote).toContain("not configured");
    expect(v.degradedNote).toContain("Settings");
    expect(v.findings).toHaveLength(0);
    expect(MUTUAL_FUND_AI_NOT_CONFIGURED_NOTE).toContain("deterministic Halan engines keep running");
  });
});
