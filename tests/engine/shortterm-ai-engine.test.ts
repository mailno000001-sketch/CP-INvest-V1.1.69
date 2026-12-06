import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ShortTermAiInput } from "../../src/lib/engine/shortterm-ai-engine";

const {
  greenblattRulebookStats,
  buildShortTermAiRulebook,
  buildShortTermAiMessages,
  parseShortTermAiResponse,
  runShortTermAiDeepRead,
  isGreenblattStRuleMeasured,
  GREENBLATT_ST_AI_FAMILIES,
  SHORTTERM_AI_CACHE_TTL_MS,
  resetShortTermAiRulebookCacheForTests,
} = await import("../../src/lib/engine/shortterm-ai-engine");

const baseInput: ShortTermAiInput = {
  ticker: "TEST",
  companyName: "Test Industries Ltd",
  asOfKey: "2026-12-04",
  lastClose: 512.4,
  marketCapCr: 850,
  deterministicNotes: [
    "ST value legs: 5/7 measurable legs pass — the three-book canon's own math on the stored statements",
    "Situation screen: SITUATION_PRESENT — 2 stored special-situation flag(s): RIGHTS_ISSUE [GB-057] · INSIDER_CLUSTER [GB-026]",
    "Deterministic signal: CANDIDATE (score 78/100)",
  ],
  fundamentalsNote: "Latest stored FY FY2025: EBIT ₹90 Cr · PAT ₹60 Cr · FCF ₹40 Cr · market cap ₹850 Cr · P/E 12.0 · P/B 1.20",
  eventsNote: "- RIGHTS_ISSUE [GB-057] on 2026-11-02: Board approves rights issue\n- INSIDER_CLUSTER [GB-026] 4 insider BUY filings in the last 90 days",
  longTermNote: "Lynch engine: LYNCH-SOURCED PASS (72/100) — 20/28 measurable checks pass; classified FAST GROWER (20-25% growth)\nMukherjea twin filter: NEAR PASS (9/10 testable years)",
  automatedSignal: { signal: "CANDIDATE", note: "Greenblatt ST engine: CANDIDATE (score 78/100) — probe note", source: "short-term Greenblatt deterministic engine (probe)" },
};

function aiReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "MEDIUM",
    scorePct: 61,
    situationClassification: "rights offering",
    marginOfSafetyRead: "earnings yield 10% vs the 7% hurdle leaves a thin but positive margin",
    insiderRead: "four insider buys against one sell signals insiders want the stock",
    findings: [
      { ruleId: "GB-057", verdict: "PASS", evidence: "a stored rights issue is the drop-everything event per the supplied rows" },
      { ruleId: "GB-064", verdict: "ABSTAIN", evidence: "not decidable from supplied data" },
      { ruleId: "GB-077", verdict: "PASS", evidence: "merger-securities reading consistent with the supplied situation" },
      { ruleId: "GB-135", verdict: "WATCH", evidence: "the magic-formula rank needs the cross-sectional table" },
      { ruleId: "GB-218", verdict: "PASS", evidence: "measured rule — trusted the supplied deterministic reading" },
      { ruleId: "GB-241", verdict: "PASS", evidence: "P/B and P/CF supplied cheap on both measures" },
      { ruleId: "GB-999", verdict: "PASS", evidence: "invented id must be dropped" },
      { ruleId: "GB-281", verdict: "ABSTAIN", evidence: "study evidence, not a per-name rule" },
      { ruleId: "ST-RULE-18", verdict: "PASS", evidence: "the rights flag matches the legacy rare-event rule" },
    ],
    riskFlags: ["rights terms unread"],
    summary: "A rights-offering situation with insider confirmation and cheap value legs.",
    ...overrides,
  });
}

describe("SHORTTERM-AI-ENGINE · the rulebook classification", () => {
  test("the canon stats: 366 ST items, 21 code-measured, 345 AI-judgment, families partition the canon", () => {
    const stats = greenblattRulebookStats();
    expect(stats.totalItems).toBe(366);
    expect(stats.measuredItems).toBe(21);
    expect(stats.aiRequiredItems).toBe(345);
    expect(stats.measuredItems + stats.aiRequiredItems).toBe(stats.totalItems);
    expect(stats.families.reduce((s, f) => s + f.items, 0)).toBe(366);
    expect(stats.families.map((f) => f.family).sort()).toEqual([...GREENBLATT_ST_AI_FAMILIES].map((f) => f.family).sort());
  });

  test("isGreenblattStRuleMeasured: the structure-cited ids are measured, the rest are AI-judgment", () => {
    expect(isGreenblattStRuleMeasured("GB-218")).toBe(true);
    expect(isGreenblattStRuleMeasured("GB-057")).toBe(true);
    expect(isGreenblattStRuleMeasured("ST-RULE-18")).toBe(true);
    expect(isGreenblattStRuleMeasured("GB-001")).toBe(false);
    expect(isGreenblattStRuleMeasured("GB-135")).toBe(false);
    expect(isGreenblattStRuleMeasured("LT-FORMULA-05")).toBe(false);
  });

  test("the rulebook block is byte-stable across calls (R21 cache discipline) and carries the measured markers", () => {
    resetShortTermAiRulebookCacheForTests();
    const a = buildShortTermAiRulebook();
    const b = buildShortTermAiRulebook();
    expect(a).toBe(b);
    expect(a).toContain("[MEASURED-BY-CODE");
    expect(a).toContain("GB-001 ·");
    expect(a).toContain('<family name="core-principles-mindset">');
    expect(a).toContain('<family name="magic-formula-systematic-value">');
    expect(a).toContain('<family name="merger-arbitrage-securities">');
    expect(a).not.toContain("LT-FORMULA-05");
    expect(a.length).toBeGreaterThan(60_000);
  });
});

describe("SHORTTERM-AI-ENGINE · the prompt (R20 pinned format · R21 static-first)", () => {
  test("the messages pin the output contract, carry the rulebook in the system block and the data last", () => {
    const msgs = buildShortTermAiMessages(baseInput);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[1]!.role).toBe("user");
    expect(msgs[0]!.content).toContain("<greenblatt_st_rulebook>");
    expect(msgs[1]!.content).toContain("<stock>");
    expect(msgs[0]!.content).toContain("spinoffs-parents-rights");
    expect(msgs[0]!.content).toContain('"aiSignal": "BUY" | "WATCH" | "NONE"');
    expect(msgs[1]!.content).toContain("<ticker>TEST</ticker>");
    expect(msgs[1]!.content).toContain("Situation screen: SITUATION_PRESENT");
    expect(msgs[1]!.content).toContain("P/E 12.0");
    expect(msgs[1]!.content).toContain("RIGHTS_ISSUE [GB-057]");
    expect(msgs[1]!.content.includes("pleasantries")).toBe(false);
  });

  test("an empty deterministic list forces ABSTAIN discipline into the prompt", () => {
    const msgs = buildShortTermAiMessages({ ...baseInput, deterministicNotes: [], fundamentalsNote: null, eventsNote: null });
    expect(msgs[1]!.content).toContain("none supplied — the deterministic engines abstained");
    expect(msgs[1]!.content).toContain("every fundamentals finding must be ABSTAIN");
    expect(msgs[1]!.content).toContain("no stored corporate-event rows");
  });

  test("the automated signal rides in the user block and the confirmation contract rides in the system block", () => {
    const msgs = buildShortTermAiMessages(baseInput);
    expect(msgs[1]!.content).toContain("<automated_signal>");
    expect(msgs[1]!.content).toContain("signal: CANDIDATE");
    expect(msgs[1]!.content).toContain("source: short-term Greenblatt deterministic engine");
    expect(msgs[0]!.content).toContain('"confirmation"');
    expect(msgs[0]!.content).toContain("the confirmation block is MANDATORY");
  });

  test("no automated signal → the ABSTAIN instruction block", () => {
    const msgs = buildShortTermAiMessages({ ...baseInput, automatedSignal: null });
    expect(msgs[1]!.content).toContain("no automated-engine signal is published");
  });
});

describe("SHORTTERM-AI-ENGINE · the confirmation layer over the automated signal", () => {
  test("a compliant UPGRADE parses with reason and rule ids", () => {
    const v = parseShortTermAiResponse(
      aiReply({
        confirmation: {
          action: "UPGRADE",
          finalSignal: "BUY",
          reason: "The rights terms clear the selection checklist and the insider cluster leans constructive [GB-057, GB-026].",
          ruleIds: ["GB-057", "GB-026"],
        },
      }),
      baseInput,
      null,
    )!;
    expect(v.confirmation).not.toBeNull();
    expect(v.confirmation!.action).toBe("UPGRADE");
    expect(v.confirmation!.automatedSignal).toBe("CANDIDATE");
    expect(v.confirmation!.finalSignal).toBe("BUY");
    expect(v.confirmation!.ruleIds).toEqual(["GB-057", "GB-026"]);
  });

  test("a SELL final is NOT allowed in the short-term module (dropped to null)", () => {
    const v = parseShortTermAiResponse(
      aiReply({ confirmation: { action: "CONFIRM", finalSignal: "SELL", reason: "x [GB-057].", ruleIds: ["GB-057"] } }),
      baseInput,
      null,
    )!;
    expect(v.confirmation).toBeNull();
    expect(v.aiSignal).toBe("WATCH");
  });

  test("a malformed confirmation is dropped but the verdict stands", () => {
    const v = parseShortTermAiResponse(aiReply({ confirmation: { action: "MAYBE", finalSignal: "BUY", reason: "", ruleIds: [] } }), baseInput, null)!;
    expect(v.aiSignal).toBe("WATCH");
    expect(v.confirmation).toBeNull();
  });

  test("a degraded verdict carries a null confirmation", async () => {
    const { runShortTermAiDeepRead } = await import("../../src/lib/engine/shortterm-ai-engine");
    const v = await runShortTermAiDeepRead({ ...baseInput, ticker: "CONFDEG", asOfKey: "2026-12-05" });
    expect(v.degraded).toBe(true);
    expect(v.confirmation).toBeNull();
  });
});

describe("SHORTTERM-AI-ENGINE · the parser", () => {
  test("a compliant reply parses; invented rule ids are dropped; families attach from the canon", () => {
    const v = parseShortTermAiResponse(aiReply(), baseInput, "glm-4.6")!;
    expect(v).not.toBeNull();
    expect(v.aiSignal).toBe("WATCH");
    expect(v.aiConviction).toBe("MEDIUM");
    expect(v.scorePct).toBe(61);
    expect(v.findings).toHaveLength(8);
    expect(v.findings.every((f) => f.ruleId !== "GB-999")).toBe(true);
    expect(v.findings.find((f) => f.ruleId === "GB-057")!.family).toBe("spinoffs-parents-rights");
    expect(v.findings.find((f) => f.ruleId === "GB-218")!.family).toBe("magic-formula-systematic-value");
    expect(v.findings.find((f) => f.ruleId === "ST-RULE-18")!.family).toBe("spinoffs-parents-rights");
    expect(v.situationClassification).toBe("rights offering");
    expect(v.marginOfSafetyRead).toContain("margin");
    expect(v.insiderRead).toContain("insiders want");
    expect(v.riskFlags).toEqual(["rights terms unread"]);
    expect(v.model).toBe("glm-4.6");
    expect(v.degraded).toBe(false);
  });

  test("LT ids from the dossier slice are rejected in findings (the ST rulebook cites only the ST slice)", () => {
    const v = parseShortTermAiResponse(aiReply({ findings: [{ ruleId: "LT-FORMULA-05", verdict: "PASS", evidence: "dossier id" }] }), baseInput, null)!;
    expect(v.findings).toHaveLength(0);
  });

  test("a fenced markdown reply still parses (the fence is stripped)", () => {
    const v = parseShortTermAiResponse("```json\n" + aiReply() + "\n```", baseInput, null);
    expect(v).not.toBeNull();
    expect(v!.aiSignal).toBe("WATCH");
  });

  test("a missing aiSignal → null (no verdict is issued rather than a guessed one)", () => {
    expect(parseShortTermAiResponse('{"aiConviction":"HIGH","scorePct":80}', baseInput, null)).toBeNull();
  });

  test("garbage → null; out-of-range score → null score; long evidence is clamped", () => {
    expect(parseShortTermAiResponse("not json at all", baseInput, null)).toBeNull();
    const v = parseShortTermAiResponse(aiReply({ scorePct: 140, findings: [{ ruleId: "GB-057", verdict: "PASS", evidence: "x".repeat(900) }] }), baseInput, null)!;
    expect(v.scorePct).toBeNull();
    expect(v.findings[0]!.evidence.length).toBeLessThanOrEqual(400);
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

describe("SHORTTERM-AI-ENGINE · the mocked LLM gateway", () => {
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
const realUniversal = (await import(universalPath + "?iso=shortterm-ai-engine-test-real")) as typeof import("../../src/lib/ai/universal");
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

describe("SHORTTERM-AI-ENGINE · runShortTermAiDeepRead (mocked gateway)", () => {
  test("a configured key + compliant reply → the full verdict with model + cached second call", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const v1 = await runShortTermAiDeepRead(baseInput);
      expect(v1.degraded).toBe(false);
      expect(v1.aiSignal).toBe("WATCH");
      expect(v1.model ?? null).toBeNull();
      expect(llmCalls).toBe(1);
      const v2 = await runShortTermAiDeepRead(baseInput);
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
      const v = await runShortTermAiDeepRead({ ...baseInput, ticker: "ROGUE" });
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
    const v = await runShortTermAiDeepRead({ ...baseInput, ticker: "NOKEY" });
    expect(v.degraded).toBe(true);
    expect(v.degradedNote).toContain("not configured");
  }, 20_000);

  test("the cache TTL is 12h", () => {
    expect(SHORTTERM_AI_CACHE_TTL_MS).toBe(12 * 60 * 60_000);
  });
});
