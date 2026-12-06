import { GREENBLATT_CANON, type MasterCanonItem } from "./masters-canon";
import { GREENBLATT_ST_STRUCTURE_RULES } from "./shortterm-greenblatt-rules";
import { extractJson } from "./swing-ai-engine";
import {
  aiConfirmationContractFragment,
  automatedSignalBlock,
  parseAiConfirmation,
  type AiSignalConfirmation,
  type AutomatedSignalContext,
} from "./ai-signal-confirmation";

export type { AiSignalConfirmation, AutomatedSignalContext } from "./ai-signal-confirmation";

export interface ShortTermAiFinding {
  ruleId: string;
  family: string;
  verdict: "PASS" | "FAIL" | "WATCH" | "ABSTAIN";
  evidence: string;
}

export interface ShortTermAiVerdict {
  ticker: string;
  asOfKey: string | null;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  situationClassification: string | null;
  marginOfSafetyRead: string | null;
  insiderRead: string | null;
  longTermQualityRead: string | null;
  findings: ShortTermAiFinding[];
  confirmation: AiSignalConfirmation | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  generatedAt: string;
  degraded: boolean;
  degradedNote: string | null;
}

export interface ShortTermAiInput {
  ticker: string;
  companyName: string;
  asOfKey: string | null;
  lastClose: number | null;
  marketCapCr: number | null;
  deterministicNotes: string[];
  fundamentalsNote: string | null;
  eventsNote: string | null;
  longTermNote: string | null;
  automatedSignal: AutomatedSignalContext | null;
}

export interface GreenblattRulebookStats {
  totalItems: number;
  measuredItems: number;
  aiRequiredItems: number;
  families: Array<{ family: string; items: number }>;
}

export const GREENBLATT_ST_AI_FAMILIES: ReadonlyArray<{ family: string; sections: readonly string[] }> = [
  { family: "core-principles-mindset", sections: ["core_principles"] },
  {
    family: "spinoffs-parents-rights",
    sections: [
      "strategies/spinoff_overview",
      "strategies/spinoff_why",
      "strategies/spinoff_research",
      "strategies/spinoff_selection",
      "strategies/spinoff_valuation",
      "strategies/spinoff_buy",
      "strategies/spinoff_sell",
      "strategies/spinoff_risks",
      "strategies/parent_overview",
      "strategies/parent_rules",
      "strategies/partial_spinoff_overview",
      "strategies/partial_spinoff_formulas",
      "strategies/partial_spinoff_rules",
      "strategies/rights_overview",
      "strategies/rights_rules",
    ],
  },
  {
    family: "merger-arbitrage-securities",
    sections: [
      "strategies/merger_arb_overview",
      "strategies/merger_arb_formulas",
      "strategies/merger_arb_checklist",
      "strategies/merger_arb_risks",
      "strategies/merger_securities_overview",
      "strategies/merger_securities_rules",
    ],
  },
  {
    family: "bankruptcy-restructuring",
    sections: [
      "strategies/bankruptcy_overview",
      "strategies/bankruptcy_research",
      "strategies/bankruptcy_rules",
      "strategies/restructuring_overview",
      "strategies/restructuring_formulas",
      "strategies/restructuring_rules",
    ],
  },
  {
    family: "leverage-stubs-options",
    sections: [
      "strategies/recap_overview",
      "strategies/recap_formulas",
      "strategies/recap_rules",
      "strategies/leaps_overview",
      "strategies/leaps_formulas",
      "strategies/leaps_rules",
      "strategies/warrants_overview",
      "strategies/warrants_rules",
      "strategies/event_options_overview",
      "strategies/event_options_rules",
    ],
  },
  {
    family: "magic-formula-systematic-value",
    sections: [
      "strategies/graham_overview",
      "strategies/graham_rules",
      "strategies/magic_formula_overview",
      "strategies/magic_formula_concepts",
      "strategies/magic_formula_definitions",
      "strategies/magic_formula_ranking",
      "strategies/magic_formula_backtest",
      "strategies/magic_formula_implementation",
      "strategies/magic_formula_expectations",
      "strategies/mf_proxy_overview",
      "strategies/mf_proxy_screening",
      "strategies/individual_picking_overview",
      "strategies/individual_picking_rules",
      "strategies/compromise_overview",
      "strategies/compromise_rules",
      "formulas_reference",
    ],
  },
  {
    family: "value-weighted-index-allocation",
    sections: [
      "strategies/vwi_overview",
      "strategies/vwi_construction",
      "strategies/vwi_backtest",
      "strategies/vwi_rules",
      "strategies/fixed_allocation_overview",
      "strategies/fixed_allocation_rules",
    ],
  },
  { family: "portfolio-risk-discipline", sections: ["portfolio_construction", "risk_management"] },
  {
    family: "research-process-filings",
    sections: ["research_process/where", "research_process/filings", "research_process/reading", "research_process/accounting"],
  },
  { family: "evidence-case-studies-glossary", sections: ["study_results", "case_studies", "glossary"] },
];

const MEASURED_IDS: ReadonlySet<string> = new Set(GREENBLATT_ST_STRUCTURE_RULES.flatMap((s) => s.rules));

export function isGreenblattStRuleMeasured(id: string): boolean {
  return MEASURED_IDS.has(id);
}

function familyForSection(section: string): string {
  const head = section.split("/")[0] ?? "";
  for (const f of GREENBLATT_ST_AI_FAMILIES) {
    if (f.sections.includes(head) || f.sections.includes(section)) return f.family;
  }
  return "evidence-case-studies-glossary";
}

export function greenblattRulebookStats(): GreenblattRulebookStats {
  const byFamily = new Map<string, number>();
  let measured = 0;
  for (const item of GREENBLATT_CANON) {
    if (item.category !== "ST") continue;
    const fam = familyForSection(item.section || item.id);
    byFamily.set(fam, (byFamily.get(fam) ?? 0) + 1);
    if (MEASURED_IDS.has(item.id)) measured++;
  }
  const total = GREENBLATT_CANON.filter((i) => i.category === "ST").length;
  return {
    totalItems: total,
    measuredItems: measured,
    aiRequiredItems: total - measured,
    families: [...byFamily.entries()].map(([family, items]) => ({ family, items })).sort((a, b) => b.items - a.items),
  };
}

const RULE_TEXT_MAX_CHARS = 220;

let rulebookCache: string | null = null;

export function buildShortTermAiRulebook(): string {
  if (rulebookCache != null) return rulebookCache;
  const lines: string[] = [];
  for (const fam of GREENBLATT_ST_AI_FAMILIES) {
    lines.push(`<family name="${fam.family}">`);
    for (const item of GREENBLATT_CANON) {
      if (item.category !== "ST") continue;
      if (familyForSection(item.section || item.id) !== fam.family) continue;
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

export function resetShortTermAiRulebookCacheForTests(): void {
  rulebookCache = null;
}

export const SHORTTERM_AI_OUTPUT_CONTRACT = `Reply with ONE JSON object and NOTHING else (no prose, no markdown fences):
{
  "aiSignal": "BUY" | "WATCH" | "NONE",
  "aiConviction": "HIGH" | "MEDIUM" | "LOW",
  "scorePct": 0-100,
  "situationClassification": "the Greenblatt situation type you can identify from the supplied data (spinoff/demerger, parent, partial spinoff, rights offering, merger arbitrage, merger securities, bankruptcy orphan, restructuring, recap/stub, LEAPS/warrants, event options, statistical bargain, magic-formula rank, none), or null",
  "marginOfSafetyRead": "one sentence: value vs price on the supplied numbers, or null",
  "insiderRead": "one sentence: what the insiders' economics imply from the supplied data, or null",
  "longTermQualityRead": "one sentence: what the supplied long-term overlay implies for holding this name beyond the trade window (quality supports, accounting/governance flags warn), or null",
  "findings": [ { "ruleId": "GB-xxx or ST-xxx", "verdict": "PASS" | "FAIL" | "WATCH" | "ABSTAIN", "evidence": "one sentence tied to the supplied data" } ],
  ${aiConfirmationContractFragment('"BUY" | "WATCH" | "NONE"')},
  "riskFlags": ["short strings"],
  "summary": "3-5 sentences: the special-situations case for or against studying this name further"
}
Rules for the reply:
- findings MUST cite between 8 and 20 DISTINCT rule ids from the rulebook above, drawn from at least 3 different families.
- Every finding's evidence must reference the supplied deterministic readings, the supplied fundamentals or the supplied event rows — never invented numbers.
- When the supplied data cannot decide a rule, use verdict ABSTAIN with evidence "not decidable from supplied data".
- aiSignal BUY requires: a stored special-situation flag supplied (or a situation you can classify from the supplied event rows) AND no FAIL finding in the portfolio-risk-discipline family AND scorePct >= 70.
- The long_term_quality_overlay block is context, not a gate: a strong long-term compounder profile may support a BUY's holding period, but high-severity red flags, hard gates or a forensic failure in the overlay MUST temper the verdict (prefer WATCH) and be named in riskFlags — a special situation on a broken business is a trap.
- scorePct is the share of cited decidable findings that PASS, weighted by your conviction.
- When the automated_signal block publishes a signal, the confirmation block is MANDATORY — it is the layer that confirms or updates that automated signal under the full rulebook.`;

export function buildShortTermAiMessages(input: ShortTermAiInput): Array<{ role: string; content: string }> {
  const system = `You are the CP INvest Short-Term AI Rulebook Engine — a strict practitioner of Joel Greenblatt's special-situations methodology (You Can Be a Stock Market Genius 1997 + The Little Book That Beats the Market 2005 + The Big Secret for the Small Investor 2011).
Your job: study the COMPLETE Greenblatt short-term rulebook below, then apply it to ONE Indian stock's supplied readings and emit a special-situations verdict.
The deterministic engines have already measured part of the rulebook from stored statements and stored corporate-event rows; those readings are supplied to you as ground truth — never contradict them.
Your added value is the judgment layer: deal-spread and rights arithmetic on the terms you are given, spinoff/parent selection checklists, merger-securities reading, insider economics, margin-of-safety reasoning, research-process discipline — the rules that cannot be automated from the stored rows alone.
The universe is Indian stocks only. When a rule presupposes data you were not given (US deal proxies, Form 10 texts, option chains, LEAPS quotes), mark that finding ABSTAIN — an abstention is honest, a guess is not. The author's own verdicts stand: risk arbitrage NO for individuals [GB-064 area], merger securities YES, bankruptcy bonds specialists-only.

<greenblatt_st_rulebook>
${buildShortTermAiRulebook()}
</greenblatt_st_rulebook>

${SHORTTERM_AI_OUTPUT_CONTRACT}`;
  const user = `<stock>
<ticker>${input.ticker}</ticker>
<company>${input.companyName}</company>
<asOfKey>${input.asOfKey ?? "unknown"}</asOfKey>
<lastClose>${input.lastClose ?? "unknown"}</lastClose>
<marketCapCr>${input.marketCapCr ?? "unknown"}</marketCapCr>
</stock>

<deterministic_readings>
${input.deterministicNotes.length > 0 ? input.deterministicNotes.map((n) => `- ${n}`).join("\n") : "- none supplied — the deterministic engines abstained on this name; every technical finding must be ABSTAIN"}
</deterministic_readings>

<fundamentals>
${input.fundamentalsNote ?? "no stored fundamental record — every fundamentals finding must be ABSTAIN (never guessed)"}
</fundamentals>

<stored_events>
${input.eventsNote ?? "no stored corporate-event rows — situationClassification must reflect that honestly (a 'statistical bargain' or 'magic-formula' classification may still be decidable from the fundamentals block)"}
</stored_events>

<long_term_quality_overlay>
${input.longTermNote ?? "no long-term overlay supplied for this name — judge the trade on the short-term rulebook alone"}
</long_term_quality_overlay>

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

export function parseShortTermAiResponse(raw: string, input: ShortTermAiInput, model: string | null): ShortTermAiVerdict | null {
  const parsed = extractJson(raw) as Record<string, unknown> | null;
  if (parsed == null || typeof parsed !== "object") return null;
  const aiSignal = typeof parsed.aiSignal === "string" && SIGNALS.has(parsed.aiSignal) ? (parsed.aiSignal as ShortTermAiVerdict["aiSignal"]) : null;
  if (aiSignal == null) return null;
  const aiConviction =
    typeof parsed.aiConviction === "string" && CONVICTIONS.has(parsed.aiConviction)
      ? (parsed.aiConviction as ShortTermAiVerdict["aiConviction"])
      : null;
  const canonIds = new Set(GREENBLATT_CANON.filter((i: MasterCanonItem) => i.category === "ST").map((i) => i.id));
  const findings: ShortTermAiFinding[] = [];
  if (Array.isArray(parsed.findings)) {
    for (const f of parsed.findings) {
      if (f == null || typeof f !== "object") continue;
      const ruleId = (f as Record<string, unknown>).ruleId;
      const verdict = (f as Record<string, unknown>).verdict;
      const evidence = (f as Record<string, unknown>).evidence;
      if (typeof ruleId !== "string" || !canonIds.has(ruleId)) continue;
      if (typeof verdict !== "string" || !FINDING_VERDICTS.has(verdict)) continue;
      const item = GREENBLATT_CANON.find((i) => i.id === ruleId);
      if (item == null) continue;
      findings.push({
        ruleId,
        family: familyForSection(item.section || item.id),
        verdict: verdict as ShortTermAiFinding["verdict"],
        evidence: typeof evidence === "string" ? evidence.slice(0, 400) : "",
      });
    }
  }
  const scoreRaw = parsed.scorePct;
  const scorePct = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 100 ? Math.round(scoreRaw) : null;
  const confirmation = parseAiConfirmation(parsed, input.automatedSignal, aiSignal, aiConviction, [
    "BUY",
    "WATCH",
    "NONE",
  ]);
  const riskFlags = Array.isArray(parsed.riskFlags)
    ? parsed.riskFlags.filter((r): r is string => typeof r === "string" && r.length > 0).slice(0, 10)
    : [];
  return {
    ticker: input.ticker,
    asOfKey: input.asOfKey,
    aiSignal,
    aiConviction,
    scorePct,
    situationClassification:
      typeof parsed.situationClassification === "string" && parsed.situationClassification.length > 0
        ? parsed.situationClassification.slice(0, 200)
        : null,
    marginOfSafetyRead:
      typeof parsed.marginOfSafetyRead === "string" && parsed.marginOfSafetyRead.length > 0 ? parsed.marginOfSafetyRead.slice(0, 400) : null,
    insiderRead: typeof parsed.insiderRead === "string" && parsed.insiderRead.length > 0 ? parsed.insiderRead.slice(0, 400) : null,
    longTermQualityRead: typeof parsed.longTermQualityRead === "string" && parsed.longTermQualityRead.length > 0 ? parsed.longTermQualityRead.slice(0, 400) : null,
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

export const SHORTTERM_AI_CACHE_TTL_MS = 12 * 60 * 60_000;

export const SHORTTERM_AI_NOT_CONFIGURED_NOTE =
  "Short-term AI rulebook engine not configured — paste ANY provider's API key in Settings → AI API key. The deterministic Greenblatt engines keep running (value legs + event flags + the situations board); only the judgment layer (deal-spread arithmetic, selection checklists, insider economics, margin-of-safety reasoning) waits for the key.";

function degradedVerdict(input: ShortTermAiInput, note: string): ShortTermAiVerdict {
  return {
    ticker: input.ticker,
    asOfKey: input.asOfKey,
    aiSignal: "NONE",
    aiConviction: null,
    scorePct: null,
    situationClassification: null,
    marginOfSafetyRead: null,
    insiderRead: null,
    longTermQualityRead: null,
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

export async function runShortTermAiDeepRead(input: ShortTermAiInput): Promise<ShortTermAiVerdict> {
  const { cacheGet, cacheSet } = await import("@/lib/market-data/cache");
  const cacheKey = `shortterm-ai:${input.ticker.toUpperCase()}:${input.asOfKey ?? "na"}`;
  const hit = cacheGet<ShortTermAiVerdict>(cacheKey);
  if (hit != null && !hit.value.degraded && Date.now() - hit.fetchedAt < SHORTTERM_AI_CACHE_TTL_MS) {
    return hit.value;
  }
  try {
    const { aiClient } = await import("@/lib/ai/universal");
    const client = await aiClient();
    const messages = buildShortTermAiMessages(input);
    const completion = await client.chat.completions.create({
      messages,
      temperature: 0.2,
      maxTokens: 4096,
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const verdict = parseShortTermAiResponse(raw, input, client.model);
    if (verdict == null) {
      return degradedVerdict(input, `The AI reply could not be parsed into the pinned JSON contract (reply length ${raw.length} chars) — no verdict is issued rather than a guessed one.`);
    }
    cacheSet(cacheKey, verdict, SHORTTERM_AI_CACHE_TTL_MS);
    return verdict;
  } catch (err) {
    const { isAiNotConfigured } = await import("@/lib/ai/universal");
    if (isAiNotConfigured(err)) {
      return degradedVerdict(input, SHORTTERM_AI_NOT_CONFIGURED_NOTE);
    }
    const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
    return degradedVerdict(input, `The Short-term AI deep read failed: ${msg.slice(0, 300)}`);
  }
}
