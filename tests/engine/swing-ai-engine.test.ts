import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { SwingAiInput } from "../../src/lib/engine/swing-ai-engine";

const {
  minerviniRulebookStats,
  buildSwingAiRulebook,
  buildSwingAiMessages,
  parseSwingAiResponse,
  runSwingAiDeepRead,
  isMinerviniRuleMeasured,
  MINERVINI_AI_FAMILIES,
  SWING_AI_CACHE_TTL_MS,
  resetSwingAiRulebookCacheForTests,
} = await import("../../src/lib/engine/swing-ai-engine");

const baseInput: SwingAiInput = {
  ticker: "TEST",
  companyName: "Test Industries Ltd",
  asOfKey: "2026-12-04",
  lastClose: 512.4,
  pctFrom52wHigh: -7.2,
  pctAbove52wLow: 34.1,
  deterministicNotes: [
    "Trend Template: 7/8 criteria pass — PASSED",
    "Stage analysis: Stage 2 — advancing (the ONLY stage to buy)",
    "52-week proximity: STRIKING_DISTANCE (7.2% below the high)",
  ],
  fundamentalsNote: "EPS 3-yr CAGR 18.4% · revenue 3-yr CAGR 21.0% · gross-margin trend +2.3pp",
  automatedSignal: { signal: "BUY", note: "swing-board engine: setup PULLBACK_TO_SUPPORT · signal BUY · conviction HIGH — probe note", source: "swing-board engine (probe)" },
};

function aiReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "MEDIUM",
    scorePct: 61,
    findings: [
      { ruleId: "SW-152", verdict: "PASS", evidence: "quarterly EPS growth above the 20-25% band per the supplied fundamentals" },
      { ruleId: "SW-189", verdict: "ABSTAIN", evidence: "not decidable from supplied data" },
      { ruleId: "SW-206", verdict: "PASS", evidence: "industry-group read consistent" },
      { ruleId: "SW-219", verdict: "WATCH", evidence: "valuation context unknown" },
      { ruleId: "SW-454", verdict: "PASS", evidence: "pre-trade checklist consistent" },
      { ruleId: "SW-999", verdict: "PASS", evidence: "invented id must be dropped" },
      { ruleId: "SW-322", verdict: "PASS", evidence: "measured rule — trusted the deterministic reading" },
      { ruleId: "SW-398", verdict: "ABSTAIN", evidence: "no closed-trade stats" },
      { ruleId: "SW-384", verdict: "PASS", evidence: "timing gate supplied" },
    ],
    catalyst: "new product ramp",
    earningsQuality: "clean, accelerating",
    riskFlags: ["thin float"],
    summary: "A constructive Stage 2 read with the catalyst unverified.",
    ...overrides,
  });
}

describe("SWING-AI-ENGINE · the rulebook classification", () => {
  test("the canon stats: 532 items, 44 code-measured, 488 AI-judgment, families partition the canon", () => {
    const stats = minerviniRulebookStats();
    expect(stats.totalItems).toBe(532);
    expect(stats.measuredItems).toBe(44);
    expect(stats.aiRequiredItems).toBe(488);
    expect(stats.measuredItems + stats.aiRequiredItems).toBe(stats.totalItems);
    expect(stats.families.reduce((s, f) => s + f.items, 0)).toBe(532);
    expect(stats.families.map((f) => f.family).sort()).toEqual([...MINERVINI_AI_FAMILIES].map((f) => f.family).sort());
  });

  test("isMinerviniRuleMeasured: the structure-cited ids are measured, the rest are AI-judgment", () => {
    expect(isMinerviniRuleMeasured("SW-02")).toBe(true);
    expect(isMinerviniRuleMeasured("SW-144")).toBe(true);
    expect(isMinerviniRuleMeasured("SW-152")).toBe(false);
    expect(isMinerviniRuleMeasured("SW-454")).toBe(false);
  });

  test("the rulebook block is byte-stable across calls (R21 cache discipline) and carries the measured markers", () => {
    resetSwingAiRulebookCacheForTests();
    const a = buildSwingAiRulebook();
    const b = buildSwingAiRulebook();
    expect(a).toBe(b);
    expect(a).toContain("[MEASURED-BY-CODE");
    expect(a).toContain("SW-02 ·");
    expect(a).toContain("<family name=\"fundamentals-earnings-quality\">");
    expect(a.length).toBeGreaterThan(50_000);
  });
});

describe("SWING-AI-ENGINE · the prompt (R20 pinned format · R21 static-first)", () => {
  test("the messages pin the output contract, carry the rulebook in the system block and the data last", () => {
    const msgs = buildSwingAiMessages(baseInput);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[1]!.role).toBe("user");
    expect(msgs[0]!.content).toContain("<minervini_rulebook>");
    expect(msgs[1]!.content).toContain("<stock>");
    expect(msgs[0]!.content).toContain("fundamentals-earnings-quality");
    expect(msgs[0]!.content).toContain('"aiSignal": "BUY" | "WATCH" | "NONE"');
    expect(msgs[1]!.content).toContain("<ticker>TEST</ticker>");
    expect(msgs[1]!.content).toContain("Stage 2 — advancing");
    expect(msgs[1]!.content).toContain("EPS 3-yr CAGR 18.4%");
    expect(msgs[1]!.content.includes("pleasantries")).toBe(false);
  });

  test("an empty deterministic list forces ABSTAIN discipline into the prompt", () => {
    const msgs = buildSwingAiMessages({ ...baseInput, deterministicNotes: [], fundamentalsNote: null });
    expect(msgs[1]!.content).toContain("none supplied — the deterministic engines abstained");
    expect(msgs[1]!.content).toContain("every fundamentals finding must be ABSTAIN");
  });

  test("the automated signal rides in the user block and the confirmation contract rides in the system block", () => {
    const msgs = buildSwingAiMessages(baseInput);
    expect(msgs[1]!.content).toContain("<automated_signal>");
    expect(msgs[1]!.content).toContain("signal: BUY");
    expect(msgs[1]!.content).toContain("source: swing-board engine");
    expect(msgs[0]!.content).toContain('"confirmation"');
    expect(msgs[0]!.content).toContain("CONFIRM");
    expect(msgs[0]!.content).toContain("the confirmation block is MANDATORY");
  });

  test("no automated signal → the ABSTAIN instruction block", () => {
    const msgs = buildSwingAiMessages({ ...baseInput, automatedSignal: null });
    expect(msgs[1]!.content).toContain("no automated-engine signal is published");
  });
});

describe("SWING-AI-ENGINE · the confirmation layer over the automated signal", () => {
  test("a compliant confirmation parses with reason and rule ids", () => {
    const v = parseSwingAiResponse(
      aiReply({
        confirmation: {
          action: "CONFIRM",
          finalSignal: "BUY",
          reason: "The supplied Stage 2 read and the volume confirmation stand with the automated BUY [SW-42, SW-201].",
          ruleIds: ["SW-42", "SW-201"],
        },
      }),
      baseInput,
      null,
    )!;
    expect(v.confirmation).not.toBeNull();
    expect(v.confirmation!.action).toBe("CONFIRM");
    expect(v.confirmation!.automatedSignal).toBe("BUY");
    expect(v.confirmation!.finalSignal).toBe("BUY");
    expect(v.confirmation!.reason).toContain("SW-42");
    expect(v.confirmation!.ruleIds).toEqual(["SW-42", "SW-201"]);
  });

  test("an UPGRADE to SELL (the exit side) parses — the swing module allows SELL finals", () => {
    const v = parseSwingAiResponse(
      aiReply({
        confirmation: { action: "REJECT", finalSignal: "SELL", reason: "The breakdown is decisive [SW-330].", ruleIds: ["SW-330"] },
      }),
      { ...baseInput, automatedSignal: { signal: "HOLD", note: "exit-signals engine: HOLD", source: "exit-signals engine" } },
      null,
    )!;
    expect(v.confirmation!.action).toBe("REJECT");
    expect(v.confirmation!.finalSignal).toBe("SELL");
    expect(v.confirmation!.automatedSignal).toBe("HOLD");
  });

  test("a malformed confirmation is dropped (null) but the verdict itself still stands", () => {
    const v = parseSwingAiResponse(aiReply({ confirmation: { action: "MAYBE", finalSignal: "SHORT", reason: "", ruleIds: [] } }), baseInput, null)!;
    expect(v.aiSignal).toBe("WATCH");
    expect(v.confirmation).toBeNull();
  });

  test("a degraded verdict carries a null confirmation", async () => {
    const { runSwingAiDeepRead, resetSwingAiRulebookCacheForTests } = await import("../../src/lib/engine/swing-ai-engine");
    resetSwingAiRulebookCacheForTests();
    const v = await runSwingAiDeepRead({ ...baseInput, ticker: "CONFDEG", asOfKey: "2026-12-05" });
    expect(v.degraded).toBe(true);
    expect(v.confirmation).toBeNull();
  });
});

describe("SWING-AI-ENGINE · the parser", () => {
  test("a compliant reply parses; invented rule ids are dropped; families attach from the canon", () => {
    const v = parseSwingAiResponse(aiReply(), baseInput, "glm-4.6")!;
    expect(v).not.toBeNull();
    expect(v.aiSignal).toBe("WATCH");
    expect(v.aiConviction).toBe("MEDIUM");
    expect(v.scorePct).toBe(61);
    expect(v.findings).toHaveLength(8);
    expect(v.findings.every((f) => f.ruleId !== "SW-999")).toBe(true);
    expect(v.findings.find((f) => f.ruleId === "SW-152")!.family).toBe("fundamentals-earnings-quality");
    expect(v.catalyst).toBe("new product ramp");
    expect(v.riskFlags).toEqual(["thin float"]);
    expect(v.model).toBe("glm-4.6");
    expect(v.degraded).toBe(false);
  });

  test("a fenced markdown reply still parses (the fence is stripped)", () => {
    const v = parseSwingAiResponse("```json\n" + aiReply() + "\n```", baseInput, null);
    expect(v).not.toBeNull();
    expect(v!.aiSignal).toBe("WATCH");
  });

  test("a missing aiSignal → null (no verdict is issued rather than a guessed one)", () => {
    expect(parseSwingAiResponse('{"aiConviction":"HIGH","scorePct":80}', baseInput, null)).toBeNull();
  });

  test("garbage → null; out-of-range score → null score; long evidence is clamped", () => {
    expect(parseSwingAiResponse("not json at all", baseInput, null)).toBeNull();
    const v = parseSwingAiResponse(aiReply({ scorePct: 140, findings: [{ ruleId: "SW-152", verdict: "PASS", evidence: "x".repeat(900) }] }), baseInput, null)!;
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

describe("SWING-AI-ENGINE · the mocked LLM gateway", () => {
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
const realUniversal = (await import(universalPath + "?iso=swing-ai-engine-test-real")) as typeof import("../../src/lib/ai/universal");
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

describe("SWING-AI-ENGINE · runSwingAiDeepRead (mocked gateway)", () => {
  test("a configured key + compliant reply → the full verdict with model + cached second call", async () => {
    const arm = armAiTestConfig("cc-test-key");
    try {
      const v1 = await runSwingAiDeepRead(baseInput);
      expect(v1.degraded).toBe(false);
      expect(v1.aiSignal).toBe("WATCH");
      expect(v1.model ?? null).toBeNull();
      expect(llmCalls).toBe(1);
      const v2 = await runSwingAiDeepRead(baseInput);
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
      const v = await runSwingAiDeepRead({ ...baseInput, ticker: "ROGUE" });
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
    const v = await runSwingAiDeepRead({ ...baseInput, ticker: "NOKEY" });
    expect(v.degraded).toBe(true);
    expect(v.degradedNote).toContain("not configured");
  }, 20_000);

  test("the cache TTL is 12h", () => {
    expect(SWING_AI_CACHE_TTL_MS).toBe(12 * 60 * 60_000);
  });
});
