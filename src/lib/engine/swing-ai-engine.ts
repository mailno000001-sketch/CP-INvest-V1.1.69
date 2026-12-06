import { MINERVINI_CANON, type MasterCanonItem } from "./masters-canon";
import { MINERVINI_STRUCTURE_RULES } from "./swing-patterns";
import {
  aiConfirmationContractFragment,
  automatedSignalBlock,
  parseAiConfirmation,
  type AiSignalConfirmation,
  type AutomatedSignalContext,
} from "./ai-signal-confirmation";

export type { AiSignalConfirmation, AutomatedSignalContext } from "./ai-signal-confirmation";

export interface SwingAiFinding {
  ruleId: string;
  family: string;
  verdict: "PASS" | "FAIL" | "WATCH" | "ABSTAIN";
  evidence: string;
}

export interface SwingAiVerdict {
  ticker: string;
  asOfKey: string | null;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  findings: SwingAiFinding[];
  confirmation: AiSignalConfirmation | null;
  catalyst: string | null;
  earningsQuality: string | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  generatedAt: string;
  degraded: boolean;
  degradedNote: string | null;
}

export interface SwingAiInput {
  ticker: string;
  companyName: string;
  asOfKey: string | null;
  lastClose: number | null;
  pctFrom52wHigh: number | null;
  pctAbove52wLow: number | null;
  deterministicNotes: string[];
  fundamentalsNote: string | null;
  automatedSignal: AutomatedSignalContext | null;
}

export interface MinerviniRulebookStats {
  totalItems: number;
  measuredItems: number;
  aiRequiredItems: number;
  families: Array<{ family: string; items: number }>;
}

export const MINERVINI_AI_FAMILIES: ReadonlyArray<{ family: string; sections: readonly string[] }> = [
  { family: "fundamentals-earnings-quality", sections: ["fundamental_criteria", "earnings_quality"] },
  { family: "category-catalyst-industry", sections: ["categories"] },
  { family: "valuation", sections: ["valuation"] },
  { family: "patterns-entry-exits", sections: ["chart_patterns", "entry_rules", "post_breakout", "stop_loss", "exit_rules"] },
  { family: "risk-portfolio-sizing", sections: ["risk_management", "portfolio_construction", "position_sizing"] },
  { family: "market-timing-stage", sections: ["market_timing", "trend_template", "stage_analysis"] },
  { family: "process-discipline-checklists", sections: ["psychology", "trading_plan", "master_checklists", "strategy_overview", "swing_trading_profile", "formulas", "quick_reference"] },
];

const MEASURED_IDS: ReadonlySet<string> = new Set(MINERVINI_STRUCTURE_RULES.flatMap((s) => s.rules));

export function isMinerviniRuleMeasured(id: string): boolean {
  return MEASURED_IDS.has(id);
}

function familyForSection(section: string): string {
  const head = section.split("/")[0] ?? "";
  for (const f of MINERVINI_AI_FAMILIES) {
    if (f.sections.includes(head)) return f.family;
  }
  return "process-discipline-checklists";
}

export function minerviniRulebookStats(): MinerviniRulebookStats {
  const byFamily = new Map<string, number>();
  let measured = 0;
  for (const item of MINERVINI_CANON) {
    const fam = familyForSection(item.section || item.id);
    byFamily.set(fam, (byFamily.get(fam) ?? 0) + 1);
    if (MEASURED_IDS.has(item.id)) measured++;
  }
  return {
    totalItems: MINERVINI_CANON.length,
    measuredItems: measured,
    aiRequiredItems: MINERVINI_CANON.length - measured,
    families: [...byFamily.entries()].map(([family, items]) => ({ family, items })).sort((a, b) => b.items - a.items),
  };
}

const RULE_TEXT_MAX_CHARS = 220;

let rulebookCache: string | null = null;

export function buildSwingAiRulebook(): string {
  if (rulebookCache != null) return rulebookCache;
  const lines: string[] = [];
  for (const fam of MINERVINI_AI_FAMILIES) {
    lines.push(`<family name="${fam.family}">`);
    for (const item of MINERVINI_CANON) {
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

export function resetSwingAiRulebookCacheForTests(): void {
  rulebookCache = null;
}

export const SWING_AI_OUTPUT_CONTRACT = `Reply with ONE JSON object and NOTHING else (no prose, no markdown fences):
{
  "aiSignal": "BUY" | "WATCH" | "NONE",
  "aiConviction": "HIGH" | "MEDIUM" | "LOW",
  "scorePct": 0-100,
  "findings": [ { "ruleId": "SW-xxx", "verdict": "PASS" | "FAIL" | "WATCH" | "ABSTAIN", "evidence": "one sentence tied to the supplied data" } ],
  ${aiConfirmationContractFragment('"BUY" | "WATCH" | "NONE" | "SELL"')},
  "catalyst": "the SEPA catalyst you can identify from the supplied data, or null",
  "earningsQuality": "one-sentence earnings-quality read, or null",
  "riskFlags": ["short strings"],
  "summary": "3-5 sentences: the probability-convergence case for or against a swing entry"
}
Rules for the reply:
- findings MUST cite between 8 and 20 DISTINCT rule ids from the rulebook above, drawn from at least 3 different families.
- Every finding's evidence must reference the supplied deterministic readings or the supplied fundamentals — never invented numbers.
- When the supplied data cannot decide a rule, use verdict ABSTAIN with evidence "not decidable from supplied data".
- aiSignal BUY requires: Stage 2 read supplied or a constructive template read AND no FAIL finding in the fundamentals-earnings-quality family AND scorePct >= 70.
- scorePct is the share of cited decidable findings that PASS, weighted by your conviction.
- When the automated_signal block publishes a signal, the confirmation block is MANDATORY — it is the layer that confirms or updates that automated signal under the full rulebook.`;

export function buildSwingAiMessages(input: SwingAiInput): Array<{ role: string; content: string }> {
  const system = `You are the CP INvest Swing AI Rulebook Engine — a strict practitioner of Mark Minervini's SEPA methodology (Trade Like a Stock Market Wizard 2013 + Think & Trade Like a Champion 2017).
Your job: study the COMPLETE Minervini rulebook below, then apply it to ONE Indian stock's supplied readings and emit a swing-signal verdict.
The deterministic engines have already measured part of the rulebook from stored price/volume bars; those readings are supplied to you as ground truth — never contradict them.
Your added value is the judgment layer: fundamentals quality, earnings quality, catalyst, company category, industry-group position, valuation context, entry/exit process checks, risk discipline — the rules that cannot be automated from price bars alone.
The universe is Indian stocks only. When a rule presupposes data you were not given (consensus estimates, analyst revisions, US-style RS rankings), mark that finding ABSTAIN — an abstention is honest, a guess is not.

<minervini_rulebook>
${buildSwingAiRulebook()}
</minervini_rulebook>

${SWING_AI_OUTPUT_CONTRACT}`;
  const user = `<stock>
<ticker>${input.ticker}</ticker>
<company>${input.companyName}</company>
<asOfKey>${input.asOfKey ?? "unknown"}</asOfKey>
<lastClose>${input.lastClose ?? "unknown"}</lastClose>
<pctFrom52wHigh>${input.pctFrom52wHigh ?? "unknown"}</pctFrom52wHigh>
<pctAbove52wLow>${input.pctAbove52wLow ?? "unknown"}</pctAbove52wLow>
</stock>

<deterministic_readings>
${input.deterministicNotes.length > 0 ? input.deterministicNotes.map((n) => `- ${n}`).join("\n") : "- none supplied — the deterministic engines abstained on this name; every technical finding must be ABSTAIN"}
</deterministic_readings>

<fundamentals>
${input.fundamentalsNote ?? "no stored fundamental record — every fundamentals finding must be ABSTAIN (never guessed)"}
</fundamentals>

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

export function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced != null ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseSwingAiResponse(raw: string, input: SwingAiInput, model: string | null): SwingAiVerdict | null {
  const parsed = extractJson(raw) as Record<string, unknown> | null;
  if (parsed == null || typeof parsed !== "object") return null;
  const aiSignal = typeof parsed.aiSignal === "string" && SIGNALS.has(parsed.aiSignal) ? (parsed.aiSignal as SwingAiVerdict["aiSignal"]) : null;
  if (aiSignal == null) return null;
  const aiConviction =
    typeof parsed.aiConviction === "string" && CONVICTIONS.has(parsed.aiConviction)
      ? (parsed.aiConviction as SwingAiVerdict["aiConviction"])
      : null;
  const canonIds = new Set(MINERVINI_CANON.map((i: MasterCanonItem) => i.id));
  const findings: SwingAiFinding[] = [];
  if (Array.isArray(parsed.findings)) {
    for (const f of parsed.findings) {
      if (f == null || typeof f !== "object") continue;
      const ruleId = (f as Record<string, unknown>).ruleId;
      const verdict = (f as Record<string, unknown>).verdict;
      const evidence = (f as Record<string, unknown>).evidence;
      if (typeof ruleId !== "string" || !canonIds.has(ruleId)) continue;
      if (typeof verdict !== "string" || !FINDING_VERDICTS.has(verdict)) continue;
      const item = MINERVINI_CANON.find((i) => i.id === ruleId)!;
      findings.push({
        ruleId,
        family: familyForSection(item.section || item.id),
        verdict: verdict as SwingAiFinding["verdict"],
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
    "SELL",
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
    findings,
    confirmation,
    catalyst: typeof parsed.catalyst === "string" && parsed.catalyst.length > 0 ? parsed.catalyst.slice(0, 400) : null,
    earningsQuality:
      typeof parsed.earningsQuality === "string" && parsed.earningsQuality.length > 0 ? parsed.earningsQuality.slice(0, 600) : null,
    riskFlags,
    summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 1500) : "",
    model,
    generatedAt: new Date().toISOString(),
    degraded: false,
    degradedNote: null,
  };
}

export const SWING_AI_CACHE_TTL_MS = 12 * 60 * 60_000;

export const SWING_AI_NOT_CONFIGURED_NOTE =
  "Swing AI rulebook engine not configured — paste ANY provider's API key in Settings → AI API key. The deterministic Minervini engines keep running; only the judgment layer (fundamentals quality, catalyst, category, valuation context) waits for the key.";

function degradedVerdict(input: SwingAiInput, note: string): SwingAiVerdict {
  return {
    ticker: input.ticker,
    asOfKey: input.asOfKey,
    aiSignal: "NONE",
    aiConviction: null,
    scorePct: null,
    findings: [],
    confirmation: null,
    catalyst: null,
    earningsQuality: null,
    riskFlags: [],
    summary: note,
    model: null,
    generatedAt: new Date().toISOString(),
    degraded: true,
    degradedNote: note,
  };
}

export async function runSwingAiDeepRead(input: SwingAiInput): Promise<SwingAiVerdict> {
  const { cacheGet, cacheSet } = await import("@/lib/market-data/cache");
  const cacheKey = `swing-ai:${input.ticker.toUpperCase()}:${input.asOfKey ?? "na"}`;
  const hit = cacheGet<SwingAiVerdict>(cacheKey);
  if (hit != null && !hit.value.degraded && Date.now() - hit.fetchedAt < SWING_AI_CACHE_TTL_MS) {
    return hit.value;
  }
  try {
    const { aiClient } = await import("@/lib/ai/universal");
    const client = await aiClient();
    const messages = buildSwingAiMessages(input);
    const completion = await client.chat.completions.create({
      messages,
      temperature: 0.2,
      maxTokens: 4096,
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const verdict = parseSwingAiResponse(raw, input, client.model);
    if (verdict == null) {
      return degradedVerdict(input, `The AI reply could not be parsed into the pinned JSON contract (reply length ${raw.length} chars) — no verdict is issued rather than a guessed one.`);
    }
    cacheSet(cacheKey, verdict, SWING_AI_CACHE_TTL_MS);
    return verdict;
  } catch (err) {
    const { isAiNotConfigured } = await import("@/lib/ai/universal");
    if (isAiNotConfigured(err)) {
      return degradedVerdict(input, SWING_AI_NOT_CONFIGURED_NOTE);
    }
    const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
    return degradedVerdict(input, `The Swing AI deep read failed: ${msg.slice(0, 300)}`);
  }
}
