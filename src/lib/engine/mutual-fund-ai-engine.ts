import { HALAN_CANON, type MasterCanonItem } from "./masters-canon";
import { HALAN_MF_STRUCTURE_RULES } from "./mutual-fund-halan-rules";
import { extractJson } from "./swing-ai-engine";
import {
  aiConfirmationContractFragment,
  automatedSignalBlock,
  parseAiConfirmation,
  type AiSignalConfirmation,
  type AutomatedSignalContext,
} from "./ai-signal-confirmation";

export type { AiSignalConfirmation, AutomatedSignalContext } from "./ai-signal-confirmation";

export interface MutualFundAiFinding {
  ruleId: string;
  family: string;
  verdict: "PASS" | "FAIL" | "WATCH" | "ABSTAIN";
  evidence: string;
}

export interface MutualFundAiVerdict {
  fundId: string;
  schemeName: string;
  asOfKey: string | null;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  cellFitRead: string | null;
  costRead: string | null;
  riskRead: string | null;
  findings: MutualFundAiFinding[];
  confirmation: AiSignalConfirmation | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  generatedAt: string;
  degraded: boolean;
  degradedNote: string | null;
}

export interface MutualFundAiInput {
  fundId: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  asOfKey: string | null;
  fundFactsNote: string;
  shelfContextNote: string | null;
  deterministicNotes: string[];
  holdingsNote: string | null;
  riskMetricsNote: string | null;
  automatedSignal: AutomatedSignalContext | null;
}

export interface HalanMfRulebookStats {
  totalItems: number;
  measuredItems: number;
  aiRequiredItems: number;
  families: Array<{ family: string; items: number }>;
}

export const HALAN_MF_AI_FAMILIES: ReadonlyArray<{ family: string; sections: readonly string[]; legacyRanges?: ReadonlyArray<readonly [number, number]> }> = [
  {
    family: "money-box-foundations",
    sections: ["cash_flow_system", "emergency_fund", "investing_foundations", "money_box_cells"],
    legacyRanges: [[79, 88]],
  },
  { family: "protection-insurance-estate", sections: ["medical_insurance", "life_insurance", "estate_planning"] },
  {
    family: "allocation-goals-retirement",
    sections: [
      "asset_allocation",
      "retirement_planning",
      "goal_based_investing",
      "equity_principles",
      "equity_return",
      "compounding",
      "inflation",
      "real_return",
      "real_estate",
    ],
  },
  {
    family: "fund-mechanics",
    sections: ["mutual_fund_basics", "nav", "returns_calculation", "market_cap", "debt_funds"],
    legacyRanges: [[1, 13]],
  },
  { family: "categories-choice-set", sections: ["fund_categories"], legacyRanges: [[14, 18]] },
  {
    family: "costs-terms-benchmarks",
    sections: ["costs", "expense_ratio", "exit_load", "redemption", "holding_form", "returns_benchmarks"],
    legacyRanges: [[19, 25], [63, 64]],
  },
  {
    family: "risk-and-tax",
    sections: [
      "risk_management",
      "taxation",
      "tax_planning",
      "indexation",
      "standard_deviation",
      "sharpe_ratio",
      "sortino_ratio",
      "beta",
      "alpha",
      "interest_rate_risk",
      "tracking_error",
    ],
    legacyRanges: [[31, 50]],
  },
  {
    family: "selection-index-funnel",
    sections: ["scheme_selection", "index_investing"],
    legacyRanges: [[51, 62], [65, 72]],
  },
  { family: "portfolio-routes-rebalancing", sections: ["portfolio_construction", "portfolio_repair", "rebalancing", "sip", "stp", "swp"], legacyRanges: [[26, 30], [73, 78]] },
  { family: "buying-behaviour-discipline", sections: ["buying_execution", "behavioural_discipline"], legacyRanges: [[89, 96]] },
];

const MEASURED_IDS: ReadonlySet<string> = new Set(HALAN_MF_STRUCTURE_RULES.flatMap((s) => s.rules));

export function isHalanMfRuleMeasured(id: string): boolean {
  return MEASURED_IDS.has(id);
}

function legacyNum(id: string): number | null {
  const m = /^MFI-(\d{3})$/.exec(id);
  return m == null ? null : Number(m[1]);
}

function familyForItem(item: MasterCanonItem): string {
  const section = item.section ?? "";
  if (section !== "") {
    for (const f of HALAN_MF_AI_FAMILIES) {
      if (f.sections.includes(section)) return f.family;
    }
  }
  const n = legacyNum(item.id);
  if (n != null) {
    for (const f of HALAN_MF_AI_FAMILIES) {
      if (f.legacyRanges != null && f.legacyRanges.some(([lo, hi]) => n >= lo && n <= hi)) return f.family;
    }
  }
  return "fund-mechanics";
}

export function halanMfRulebookStats(): HalanMfRulebookStats {
  const byFamily = new Map<string, number>();
  let measured = 0;
  for (const item of HALAN_CANON) {
    if (item.category !== "MF") continue;
    const fam = familyForItem(item);
    byFamily.set(fam, (byFamily.get(fam) ?? 0) + 1);
    if (MEASURED_IDS.has(item.id)) measured++;
  }
  const total = HALAN_CANON.filter((i) => i.category === "MF").length;
  return {
    totalItems: total,
    measuredItems: measured,
    aiRequiredItems: total - measured,
    families: [...byFamily.entries()].map(([family, items]) => ({ family, items })).sort((a, b) => b.items - a.items),
  };
}

const RULE_TEXT_MAX_CHARS = 220;

let rulebookCache: string | null = null;

export function buildMutualFundAiRulebook(): string {
  if (rulebookCache != null) return rulebookCache;
  const lines: string[] = [];
  for (const fam of HALAN_MF_AI_FAMILIES) {
    lines.push(`<family name="${fam.family}">`);
    for (const item of HALAN_CANON) {
      if (item.category !== "MF") continue;
      if (familyForItem(item) !== fam.family) continue;
      const body = item.conditions.length > 0 ? item.conditions : item.text;
      const trimmed = body.length > RULE_TEXT_MAX_CHARS ? `${body.slice(0, RULE_TEXT_MAX_CHARS)}…` : body;
      const status = MEASURED_IDS.has(item.id) ? " [MEASURED-BY-CODE — trust the supplied deterministic reading, do not re-derive]" : "";
      lines.push(`${item.id} · ${item.conceptName}: ${trimmed.replace(/\s+/g, " ")}${status}`);
    }
    lines.push("</family>");
  }
  rulebookCache = lines.join("\n");
  return rulebookCache;
}

export function resetMutualFundAiRulebookCacheForTests(): void {
  rulebookCache = null;
}

export const MUTUAL_FUND_AI_OUTPUT_CONTRACT = `Reply with ONE JSON object and NOTHING else (no prose, no markdown fences):
{
  "aiSignal": "BUY" | "WATCH" | "NONE",
  "aiConviction": "HIGH" | "MEDIUM" | "LOW",
  "scorePct": 0-100,
  "cellFitRead": "one sentence: which money-box cell(s) this scheme may serve and for what holding period, per the rulebook and the supplied cell map, or null",
  "costRead": "one sentence: the cost verdict per the rulebook on the supplied expense ratio, or null",
  "riskRead": "one sentence: the risk verdict per the rulebook on the supplied Risk-o-Meter and risk metrics, or null",
  "findings": [ { "ruleId": "MH-xxx or MFI-xxx", "verdict": "PASS" | "FAIL" | "WATCH" | "ABSTAIN", "evidence": "one sentence tied to the supplied data" } ],
  ${aiConfirmationContractFragment('"BUY" | "WATCH" | "NONE"')},
  "riskFlags": ["short strings"],
  "summary": "3-5 sentences: the rulebook case for or against this scheme entering a money box"
}
Rules for the reply:
- findings MUST cite between 8 and 20 DISTINCT rule ids from the rulebook above, drawn from at least 3 different families.
- Every finding's evidence must reference the supplied deterministic readings, the supplied fund facts, the shelf context or the supplied holdings/risk metrics — never invented numbers.
- When the supplied data cannot decide a rule, use verdict ABSTAIN with evidence "not decidable from supplied data".
- aiSignal BUY requires: no FAIL finding in the buy-form family or the costs-terms-benchmarks family AND the scheme fits at least one money-box cell per the supplied cell map AND scorePct >= 70.
- scorePct is the share of cited decidable findings that PASS, weighted by your conviction.
- The foundation rules (cash flow, emergency fund, insurance, estate) frame the money box this scheme must serve — judge the scheme as a cell filler, never as advice to buy a product.
- When the automated_signal block publishes a signal (a best-fund podium place or a fit verdict), the confirmation block is MANDATORY — it is the layer that confirms or updates that automated signal under the full rulebook.`;

export function buildMutualFundAiMessages(input: MutualFundAiInput): Array<{ role: string; content: string }> {
  const system = `You are the CP INvest Mutual Fund AI Rulebook Engine — a strict practitioner of Monika Halan's money-box methodology (Let's Talk Money 2018 + Let's Talk Mutual Funds 2023).
Your job: study the COMPLETE Halan rulebook below, then apply it to ONE Indian mutual fund scheme's supplied readings and emit a money-box verdict.
The deterministic engines have already measured part of the rulebook from the stored fund facts (the buy-form legs, the TER-slab cost ceiling, the index funnel, the debt Risk-o-Meter band, the five-year record, the consistency windows, the diversification count and the four-cell money-box map); those readings are supplied to you as ground truth — never contradict them.
Your added value is the judgment layer: the category-first choice set, the quartile/consistency funnel beyond the stored medians, the risk-metric shortlist reading, the debt-scheme credit and duration reasoning, the tax framing (growth vs IDCW, SWP over payout, slab vs LTCG), the two-schemes-per-cell and six-to-ten-schemes portfolio discipline, the SIP/STP/SWP route logic, and the behavioural rules that keep an investor from churning.
The universe is Indian mutual fund schemes only. When a rule presupposes data you were not given (portfolio credit ratings, quartile tables, the investor's own age, goals and tax slab), mark that finding ABSTAIN or frame it conditionally — an abstention is honest, a guess is not.
This is a rulebook read of a published methodology for education — never investment advice; signals advise, the human decides.

<halan_mf_rulebook>
${buildMutualFundAiRulebook()}
</halan_mf_rulebook>

${MUTUAL_FUND_AI_OUTPUT_CONTRACT}`;
  const user = `<scheme>
<fundId>${input.fundId}</fundId>
<schemeName>${input.schemeName}</schemeName>
<fundHouse>${input.fundHouse ?? "unknown"}</fundHouse>
<category>${input.category ?? "unknown"}</category>
<asOfKey>${input.asOfKey ?? "unknown"}</asOfKey>
</scheme>

<fund_facts>
${input.fundFactsNote}
</fund_facts>

<shelf_context>
${input.shelfContextNote ?? "no shelf context supplied — the scheme's rank among stored peers is not measurable, judge it on its own facts"}
</shelf_context>

<deterministic_readings>
${input.deterministicNotes.length > 0 ? input.deterministicNotes.map((n) => `- ${n}`).join("\n") : "- none supplied — the deterministic engines abstained on this scheme; every measured-leg finding must be ABSTAIN"}
</deterministic_readings>

<holdings>
${input.holdingsNote ?? "no disclosed holdings stored for this scheme — holdings findings must be ABSTAIN (never guessed)"}
</holdings>

<risk_metrics>
${input.riskMetricsNote ?? "no stored risk metrics (volatility, Sharpe, Sortino, beta, alpha, tracking error) — risk-metric findings must be ABSTAIN"}
</risk_metrics>

${automatedSignalBlock(input.automatedSignal)}

Apply the full rulebook now. Reply with the JSON object only.`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const SIGNALS: ReadonlySet<string> = new Set(["BUY", "WATCH", "NONE"]);
const CONVICTIONS: ReadonlySet<string> = new Set(["HIGH", "MEDIUM", "LOW"]);
const FINDING_VERDICTS: ReadonlySet<string> = new Set(["PASS", "FAIL", "WATCH", "ABSTAIN"]);

export function parseMutualFundAiResponse(raw: string, input: MutualFundAiInput, model: string | null): MutualFundAiVerdict | null {
  const parsed = extractJson(raw) as Record<string, unknown> | null;
  if (parsed == null || typeof parsed !== "object") return null;
  const aiSignal = typeof parsed.aiSignal === "string" && SIGNALS.has(parsed.aiSignal) ? (parsed.aiSignal as MutualFundAiVerdict["aiSignal"]) : null;
  if (aiSignal == null) return null;
  const aiConviction =
    typeof parsed.aiConviction === "string" && CONVICTIONS.has(parsed.aiConviction)
      ? (parsed.aiConviction as MutualFundAiVerdict["aiConviction"])
      : null;
  const canonIds = new Set(HALAN_CANON.filter((i: MasterCanonItem) => i.category === "MF").map((i) => i.id));
  const findings: MutualFundAiFinding[] = [];
  if (Array.isArray(parsed.findings)) {
    for (const f of parsed.findings) {
      if (f == null || typeof f !== "object") continue;
      const ruleId = (f as Record<string, unknown>).ruleId;
      const verdict = (f as Record<string, unknown>).verdict;
      const evidence = (f as Record<string, unknown>).evidence;
      if (typeof ruleId !== "string" || !canonIds.has(ruleId)) continue;
      if (typeof verdict !== "string" || !FINDING_VERDICTS.has(verdict)) continue;
      const item = HALAN_CANON.find((i) => i.id === ruleId);
      if (item == null) continue;
      findings.push({
        ruleId,
        family: familyForItem(item),
        verdict: verdict as MutualFundAiFinding["verdict"],
        evidence: typeof evidence === "string" ? evidence.slice(0, 400) : "",
      });
    }
  }
  const scoreRaw = parsed.scorePct;
  const scorePct = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 100 ? Math.round(scoreRaw) : null;
  const confirmation = parseAiConfirmation(parsed, input.automatedSignal, aiSignal, aiConviction, ["BUY", "WATCH", "NONE"]);
  const riskFlags = Array.isArray(parsed.riskFlags)
    ? parsed.riskFlags.filter((r): r is string => typeof r === "string" && r.length > 0).slice(0, 10)
    : [];
  return {
    fundId: input.fundId,
    schemeName: input.schemeName,
    asOfKey: input.asOfKey,
    aiSignal,
    aiConviction,
    scorePct,
    cellFitRead: typeof parsed.cellFitRead === "string" && parsed.cellFitRead.length > 0 ? parsed.cellFitRead.slice(0, 400) : null,
    costRead: typeof parsed.costRead === "string" && parsed.costRead.length > 0 ? parsed.costRead.slice(0, 400) : null,
    riskRead: typeof parsed.riskRead === "string" && parsed.riskRead.length > 0 ? parsed.riskRead.slice(0, 400) : null,
    findings,
    confirmation,
    riskFlags,
    summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 1500) : "",
    model,
    generatedAt: new Date().toISOString(),
    degraded: false,
    degradedNote: null,
  };
}

export const MUTUAL_FUND_AI_CACHE_TTL_MS = 12 * 60 * 60_000;

export const MUTUAL_FUND_AI_NOT_CONFIGURED_NOTE =
  "Mutual fund AI rulebook engine not configured — paste ANY provider's API key in Settings → AI API key. The deterministic Halan engines keep running (the buy-form legs, the cost ceiling, the index funnel, the debt risk band, the four-cell money-box map and the board); only the judgment layer (the category-first choice set, the quartile funnel, the debt credit/duration reasoning, the tax framing, the portfolio discipline) waits for the key.";

function degradedVerdict(input: MutualFundAiInput, note: string): MutualFundAiVerdict {
  return {
    fundId: input.fundId,
    schemeName: input.schemeName,
    asOfKey: input.asOfKey,
    aiSignal: "NONE",
    aiConviction: null,
    scorePct: null,
    cellFitRead: null,
    costRead: null,
    riskRead: null,
    findings: [],
    confirmation: null,
    riskFlags: [],
    summary: note,
    model: null,
    generatedAt: new Date().toISOString(),
    degraded: true,
    degradedNote: note,
  };
}

export async function runMutualFundAiDeepRead(input: MutualFundAiInput): Promise<MutualFundAiVerdict> {
  const { cacheGet, cacheSet } = await import("@/lib/market-data/cache");
  const cacheKey = `mf-ai:${input.fundId}:${input.asOfKey ?? "na"}`;
  const hit = cacheGet<MutualFundAiVerdict>(cacheKey);
  if (hit != null && !hit.value.degraded && Date.now() - hit.fetchedAt < MUTUAL_FUND_AI_CACHE_TTL_MS) {
    return hit.value;
  }
  try {
    const { aiClient } = await import("@/lib/ai/universal");
    const client = await aiClient();
    const messages = buildMutualFundAiMessages(input);
    const completion = await client.chat.completions.create({
      messages,
      temperature: 0.2,
      maxTokens: 4096,
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const verdict = parseMutualFundAiResponse(raw, input, client.model);
    if (verdict == null) {
      return degradedVerdict(input, `The AI reply could not be parsed into the pinned JSON contract (reply length ${raw.length} chars) — no verdict is issued rather than a guessed one.`);
    }
    cacheSet(cacheKey, verdict, MUTUAL_FUND_AI_CACHE_TTL_MS);
    return verdict;
  } catch (err) {
    const { isAiNotConfigured } = await import("@/lib/ai/universal");
    if (isAiNotConfigured(err)) {
      return degradedVerdict(input, MUTUAL_FUND_AI_NOT_CONFIGURED_NOTE);
    }
    const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
    return degradedVerdict(input, `The Mutual fund AI deep read failed: ${msg.slice(0, 300)}`);
  }
}
