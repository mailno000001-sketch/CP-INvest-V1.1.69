import { LYNCH_CANON, MUKHERJEA_CANON, type MasterCanonItem } from "./masters-canon";
import { LYNCH_BOOKS_CANON, MUKHERJEA_BOOKS_CANON } from "./lt-books-canon";
import { extractJson } from "./swing-ai-engine";
import {
  aiConfirmationContractFragment,
  automatedSignalBlock,
  parseAiConfirmation,
  type AiSignalConfirmation,
  type AutomatedSignalContext,
} from "./ai-signal-confirmation";

export type { AiSignalConfirmation, AutomatedSignalContext } from "./ai-signal-confirmation";

export interface LongTermAiFinding {
  ruleId: string;
  family: string;
  verdict: "PASS" | "FAIL" | "WATCH" | "ABSTAIN";
  evidence: string;
}

export interface LongTermAiCandidateRead {
  ticker: string;
  aiRank: number | null;
  verdict: "STRONG" | "QUALIFIED" | "WATCH" | "AVOID" | "ABSTAIN";
  scorePct: number | null;
  keyStrengths: string[];
  keyConcerns: string[];
}

export interface LongTermAiVerdict {
  ticker: string;
  asOfKey: string | null;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  lynchCategoryRead: string | null;
  mukherjeaFilterRead: string | null;
  valuationRead: string | null;
  findings: LongTermAiFinding[];
  confirmation: AiSignalConfirmation | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  generatedAt: string;
  degraded: boolean;
  degradedNote: string | null;
}

export interface LongTermAiInput {
  ticker: string;
  companyName: string;
  asOfKey: string | null;
  lastClose: number | null;
  marketCapCr: number | null;
  deterministicNotes: string[];
  fundamentalsNote: string | null;
  automatedSignal: AutomatedSignalContext | null;
}

export interface LongTermAiBestPickCandidate {
  ticker: string;
  companyName: string;
  listName: string;
  rank: number;
  longTermScore: number | null;
  mastersCombinedScore: number | null;
  lynchScore: number | null;
  mukherjeaScore: number | null;
  greenblattScore: number | null;
  coffeeCanStatus: string;
  compounderScore: number | null;
  defensiveScore: number | null;
  gated: boolean;
  strictModesPassed: string[];
  redFlagCount: number;
  valuationStage: string | null;
  factsNote: string;
}

export interface LongTermAiBestPick {
  bestTicker: string | null;
  bestWhy: string | null;
  runnerUpTicker: string | null;
  candidates: LongTermAiCandidateRead[];
  automatedPick: { ticker: string; listName: string; rank: number; score: number | null } | null;
  confirmation: AiSignalConfirmation | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  generatedAt: string;
  degraded: boolean;
  degradedNote: string | null;
}

export interface LongTermRulebookStats {
  totalItems: number;
  measuredItems: number;
  aiRequiredItems: number;
  families: Array<{ family: string; items: number }>;
}

export const LT_AI_FAMILIES: ReadonlyArray<{ family: string; label: string }> = [
  { family: "lt_lynch_categories", label: "Lynch — the six-category system" },
  { family: "lt_lynch_valuation", label: "Lynch — the famous numbers (valuation formulas)" },
  { family: "lt_lynch_traits_avoid", label: "Lynch — perfect-stock traits and the avoid list" },
  { family: "lt_lynch_buying", label: "Lynch — buying discipline" },
  { family: "lt_lynch_selling", label: "Lynch — selling discipline" },
  { family: "lt_lynch_portfolio_psychology", label: "Lynch — portfolio rules and market psychology" },
  { family: "lt_lynch_research", label: "Lynch — research methods" },
  { family: "lt_lynch_sector_playbooks", label: "Lynch — sector playbooks and special situations" },
  { family: "lt_lynch_fund_tactics", label: "Lynch — fund tactics for the part-time investor" },
  { family: "lt_lynch_checklists", label: "Lynch — the book's own checklists" },
  { family: "lt_mukherjea_coffee_can", label: "Mukherjea — the Coffee Can twin filter" },
  { family: "lt_mukherjea_quality_moat", label: "Mukherjea — quality, moats, forensics, case studies" },
  { family: "lt_mukherjea_valuation", label: "Mukherjea — valuation rules" },
  { family: "lt_mukherjea_behavior_planning", label: "Mukherjea — behavior, planning and products" },
];

const LYNCH_MEASURED_IDS: ReadonlySet<string> = new Set([
  "98", "100", "102", "105", "115", "122", "123", "130", "156", "157", "158", "159", "161", "166", "167",
  "168", "170", "171", "172", "173", "174", "176", "177", "178", "179", "181", "183", "215", "218", "220",
  "240", "241", "242", "243",
]);

const MUKHERJEA_MEASURED_IDS: ReadonlySet<string> = new Set([
  "LT-01", "LT-02", "LT-03", "LT-04", "LT-05", "LT-23", "LT-25", "LT-29", "LT-30", "LT-32", "LT-33", "LT-34",
  "LT-41", "LT-42",
]);

const MEASURED_IDS: ReadonlySet<string> = new Set([...LYNCH_MEASURED_IDS, ...MUKHERJEA_MEASURED_IDS]);

function isNumericLynchId(id: string): boolean {
  return /^\d+$/.test(id);
}

function lynchLegacyFamily(id: string): string {
  const n = Number(id);
  if (n >= 60 && n <= 73) return "lt_lynch_portfolio_psychology";
  if (n >= 74 && n <= 97) return "lt_lynch_research";
  if (n >= 98 && n <= 110) return "lt_lynch_categories";
  if (n >= 111 && n <= 134) return "lt_lynch_traits_avoid";
  if (n >= 135 && n <= 155) return "lt_lynch_research";
  if (n >= 156 && n <= 188) return "lt_lynch_valuation";
  if (n === 196 || n === 202) return "lt_lynch_buying";
  if (n === 197 || n === 198) return "lt_lynch_selling";
  if (n === 200) return "lt_lynch_categories";
  if (n === 201) return "lt_lynch_research";
  if (n >= 189 && n <= 202) return "lt_lynch_portfolio_psychology";
  if (n === 231 || n === 232) return "lt_lynch_buying";
  if (n >= 203 && n <= 210) return "lt_lynch_buying";
  if (n >= 211 && n <= 238) return "lt_lynch_sector_playbooks";
  if (n >= 239 && n <= 253) return "lt_lynch_selling";
  return "lt_lynch_portfolio_psychology";
}

function mukherjeaLegacyFamily(id: string): string {
  const n = Number(id.replace("LT-", ""));
  if (!Number.isFinite(n)) return "lt_mukherjea_behavior_planning";
  if (n >= 1 && n <= 11) return "lt_mukherjea_coffee_can";
  if (n >= 12 && n <= 22) return "lt_mukherjea_behavior_planning";
  if (n >= 23 && n <= 30) return "lt_mukherjea_valuation";
  if (n >= 31 && n <= 48) return "lt_mukherjea_quality_moat";
  return "lt_mukherjea_behavior_planning";
}

export function ltAiFamilyOf(item: MasterCanonItem): string {
  if (typeof item.section === "string" && item.section.length > 0) return item.section;
  if (isNumericLynchId(item.id)) return lynchLegacyFamily(item.id);
  if (item.id.startsWith("LT-")) return mukherjeaLegacyFamily(item.id);
  return "lt_lynch_portfolio_psychology";
}

export function isLongTermRuleMeasured(id: string): boolean {
  return MEASURED_IDS.has(id);
}

export function fullLtCanon(): MasterCanonItem[] {
  return [...LYNCH_CANON, ...LYNCH_BOOKS_CANON, ...MUKHERJEA_CANON, ...MUKHERJEA_BOOKS_CANON];
}

export function longTermRulebookStats(): LongTermRulebookStats {
  const byFamily = new Map<string, number>();
  let measured = 0;
  const canon = fullLtCanon();
  for (const item of canon) {
    if (item.category !== "LT") continue;
    const fam = ltAiFamilyOf(item);
    byFamily.set(fam, (byFamily.get(fam) ?? 0) + 1);
    if (MEASURED_IDS.has(item.id)) measured++;
  }
  const total = canon.filter((i) => i.category === "LT").length;
  return {
    totalItems: total,
    measuredItems: measured,
    aiRequiredItems: total - measured,
    families: LT_AI_FAMILIES.map((f) => ({ family: f.family, items: byFamily.get(f.family) ?? 0 })).filter((f) => f.items > 0),
  };
}

const RULE_TEXT_MAX_CHARS = 220;

let rulebookCache: string | null = null;

export function buildLongTermAiRulebook(): string {
  if (rulebookCache != null) return rulebookCache;
  const lines: string[] = [];
  const canon = fullLtCanon();
  for (const fam of LT_AI_FAMILIES) {
    lines.push(`<family name="${fam.family}" label="${fam.label}">`);
    for (const item of canon) {
      if (item.category !== "LT") continue;
      if (ltAiFamilyOf(item) !== fam.family) continue;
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

export function resetLongTermAiRulebookCacheForTests(): void {
  rulebookCache = null;
}

export const LONGTERM_AI_OUTPUT_CONTRACT = `Reply with ONE JSON object and NOTHING else (no prose, no markdown fences):
{
  "aiSignal": "BUY" | "WATCH" | "NONE",
  "aiConviction": "HIGH" | "MEDIUM" | "LOW",
  "scorePct": 0-100,
  "lynchCategoryRead": "which of Lynch's six categories this company fits and what that category demands, one sentence, or null",
  "mukherjeaFilterRead": "one sentence on the ten-year-consistency question the twin filter asks of this name, or null",
  "valuationRead": "one sentence: value vs price through the Lynch formulas (PEG logic, net cash, cash-flow ratio) AND the Mukherjea basis (FCF, marginal ROC, entry-PE capacity), or null",
  "findings": [ { "ruleId": "a rulebook id (Lynch numeric ids, PLB-xx, LT-xx or SMB-xx)", "verdict": "PASS" | "FAIL" | "WATCH" | "ABSTAIN", "evidence": "one sentence tied to the supplied data" } ],
  ${aiConfirmationContractFragment('"BUY" | "WATCH" | "NONE"')},
  "riskFlags": ["short strings"],
  "summary": "3-5 sentences: the long-term case for or against owning this company for a decade"
}
Rules for the reply:
- findings MUST cite between 8 and 20 DISTINCT rule ids from the rulebook above, drawn from at least 3 different families, and from BOTH masters (at least one Lynch id and at least one Mukherjea id).
- Every finding's evidence must reference the supplied deterministic readings or the supplied fundamentals — never invented numbers.
- When the supplied data cannot decide a rule, use verdict ABSTAIN with evidence "not decidable from supplied data".
- aiSignal BUY requires: no FAIL finding in the mukherjea_quality_moat family on accounting or governance AND scorePct >= 70 AND the mukherjeaFilterRead or lynchCategoryRead must support a decade-long holding thesis.
- scorePct is the share of cited decidable findings that PASS, weighted by your conviction.
- When the automated_signal block publishes a signal, the confirmation block is MANDATORY — it is the layer that confirms or updates that automated signal under the full rulebook.`;

export function buildLongTermAiMessages(input: LongTermAiInput): Array<{ role: string; content: string }> {
  const system = `You are the CP INvest Long-Term AI Rulebook Engine — a strict practitioner of the two whitelisted long-term masters: Peter Lynch (One Up on Wall Street 1989 + Beating the Street 1993) and Saurabh Mukherjea (Coffee Can Investing 2018 + The Unusual Billionaires 2016).
Your job: study the COMPLETE long-term rulebook below — every rule, formula and strategy of BOTH masters, including the items the deterministic engines cannot measure (the judgment-layer items: category stories, moat quality, sector playbooks, checklists, psychology, red flags, case-study analogues) — then apply it to ONE Indian stock's supplied readings and emit a long-term verdict.
The deterministic engines have already measured 48 rulebook items from stored statements (the Lynch famous numbers, the Mukherjea twin filter and its legs); those readings are supplied to you as ground truth — never contradict them.
Your added value is the judgment layer: which Lynch category the story fits and what that category demands, the two-minute-drill quality of the thesis, moat and management quality through the Mukherjea checklist and case-study analogues, working-capital and bank-moat reading, the red-flag scan, valuation through BOTH masters' lenses, and the behavioral rules that keep a decade-long holding rational.
The universe is Indian stocks only. When a rule presupposes data you were not given (store visits, channel checks, promoter interviews, industry-level data), mark that finding ABSTAIN — an abstention is honest, a guess is not.

<long_term_rulebook>
${buildLongTermAiRulebook()}
</long_term_rulebook>

${LONGTERM_AI_OUTPUT_CONTRACT}`;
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

function canonIdsSet(): Set<string> {
  return new Set(fullLtCanon().filter((i) => i.category === "LT").map((i) => i.id));
}

export function parseLongTermAiResponse(raw: string, input: LongTermAiInput, model: string | null): LongTermAiVerdict | null {
  const parsed = extractJson(raw) as Record<string, unknown> | null;
  if (parsed == null || typeof parsed !== "object") return null;
  const aiSignal = typeof parsed.aiSignal === "string" && SIGNALS.has(parsed.aiSignal) ? (parsed.aiSignal as LongTermAiVerdict["aiSignal"]) : null;
  if (aiSignal == null) return null;
  const aiConviction =
    typeof parsed.aiConviction === "string" && CONVICTIONS.has(parsed.aiConviction)
      ? (parsed.aiConviction as LongTermAiVerdict["aiConviction"])
      : null;
  const canonIds = canonIdsSet();
  const findings: LongTermAiFinding[] = [];
  if (Array.isArray(parsed.findings)) {
    for (const f of parsed.findings) {
      if (f == null || typeof f !== "object") continue;
      const ruleId = (f as Record<string, unknown>).ruleId;
      const verdict = (f as Record<string, unknown>).verdict;
      const evidence = (f as Record<string, unknown>).evidence;
      if (typeof ruleId !== "string" || !canonIds.has(ruleId)) continue;
      if (typeof verdict !== "string" || !FINDING_VERDICTS.has(verdict)) continue;
      const item = fullLtCanon().find((i) => i.id === ruleId);
      if (item == null) continue;
      findings.push({
        ruleId,
        family: ltAiFamilyOf(item),
        verdict: verdict as LongTermAiFinding["verdict"],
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
  const read = (key: string, cap: number): string | null => {
    const v = parsed[key];
    return typeof v === "string" && v.length > 0 ? v.slice(0, cap) : null;
  };
  return {
    ticker: input.ticker,
    asOfKey: input.asOfKey,
    aiSignal,
    aiConviction,
    scorePct,
    lynchCategoryRead: read("lynchCategoryRead", 400),
    mukherjeaFilterRead: read("mukherjeaFilterRead", 400),
    valuationRead: read("valuationRead", 400),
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

export const LONGTERM_AI_CACHE_TTL_MS = 12 * 60 * 60_000;

export const LONGTERM_AI_NOT_CONFIGURED_NOTE =
  "Long-term AI rulebook engine not configured — paste ANY provider's API key in Settings → AI API key. The deterministic engines keep running (the Lynch checks, the Mukherjea twin filter, the ranker and the best-stocks lists); only the judgment layer (category stories, moat quality, case-study analogues, the best-stock crosscheck) waits for the key.";

function degradedVerdict(input: LongTermAiInput, note: string): LongTermAiVerdict {
  return {
    ticker: input.ticker,
    asOfKey: input.asOfKey,
    aiSignal: "NONE",
    aiConviction: null,
    scorePct: null,
    lynchCategoryRead: null,
    mukherjeaFilterRead: null,
    valuationRead: null,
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

export async function runLongTermAiDeepRead(input: LongTermAiInput): Promise<LongTermAiVerdict> {
  const { cacheGet, cacheSet } = await import("@/lib/market-data/cache");
  const cacheKey = `longterm-ai:${input.ticker.toUpperCase()}:${input.asOfKey ?? "na"}`;
  const hit = cacheGet<LongTermAiVerdict>(cacheKey);
  if (hit != null && !hit.value.degraded && Date.now() - hit.fetchedAt < LONGTERM_AI_CACHE_TTL_MS) {
    return hit.value;
  }
  try {
    const { aiClient } = await import("@/lib/ai/universal");
    const client = await aiClient();
    const messages = buildLongTermAiMessages(input);
    const completion = await client.chat.completions.create({
      messages,
      temperature: 0.2,
      maxTokens: 4096,
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const verdict = parseLongTermAiResponse(raw, input, client.model);
    if (verdict == null) {
      return degradedVerdict(input, `The AI reply could not be parsed into the pinned JSON contract (reply length ${raw.length} chars) — no verdict is issued rather than a guessed one.`);
    }
    cacheSet(cacheKey, verdict, LONGTERM_AI_CACHE_TTL_MS);
    return verdict;
  } catch (err) {
    const { isAiNotConfigured } = await import("@/lib/ai/universal");
    if (isAiNotConfigured(err)) {
      return degradedVerdict(input, LONGTERM_AI_NOT_CONFIGURED_NOTE);
    }
    const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
    return degradedVerdict(input, `The Long-term AI deep read failed: ${msg.slice(0, 300)}`);
  }
}

export const LONGTERM_AI_BEST_PICK_CONTRACT = `Reply with ONE JSON object and NOTHING else (no prose, no markdown fences):
{
  "bestTicker": "the ticker of the single best long-term investment from the supplied candidates, or null when no candidate deserves the label",
  "bestWhy": "4-8 sentences: exactly WHY that stock is the best long-term investment — name the decisive rulebook items by id (at least one Lynch id and at least one Mukherjea id), tie every number to the supplied deterministic readings, and state what would break the thesis",
  "runnerUpTicker": "the second-best ticker or null",
  "candidates": [ { "ticker": "...", "aiRank": 1..N, "verdict": "STRONG" | "QUALIFIED" | "WATCH" | "AVOID" | "ABSTAIN", "scorePct": 0-100, "keyStrengths": ["one sentence each, rule id in brackets"], "keyConcerns": ["one sentence each, rule id in brackets"] } ],
  "confirmation": { "action": "CONFIRM" | "UPGRADE" | "DOWNGRADE" | "REJECT" | "ABSTAIN", "finalSignal": "BUY" | "WATCH" | "NONE", "reason": "2-4 sentences: whether the automated #1 pick stands as the best long-term investment under the full rulebook — cite the decisive rule ids", "ruleIds": ["the 2-6 decisive rule ids"] },
  "riskFlags": ["short strings"],
  "summary": "3-6 sentences on the crosscheck as a whole"
}
Rules for the reply:
- Every candidate supplied MUST appear exactly once in the candidates array.
- keyStrengths and keyConcerns must cite rulebook ids (Lynch numeric ids, PLB-xx, LT-xx or SMB-xx) that exist in the rulebook; never invent ids or numbers.
- bestTicker requires: no unresolved accounting/governance FAIL from the mukherjea_quality_moat family, a decidable decade-long thesis from at least one master, and honest treatment of the supplied gates and red flags. When the automated #1 is gated or the readings are too thin, choose a different candidate or null — never rubber-stamp.
- The confirmation block judges the AUTOMATED #1 PICK (the first candidate by automated rank): CONFIRM when the rulebook agrees it is the best, DOWNGRADE/REJECT when a better candidate exists or the pick fails a rulebook gate, ABSTAIN only when the supplied readings cannot decide.`;

export function buildLongTermAiBestPickMessages(board: LongTermAiBestPickInput): Array<{ role: string; content: string }> {
  const system = `You are the CP INvest Long-Term AI Rulebook Engine — the best-stock crosscheck layer.
The automated engines (the Long-Term Investment Score ranker, the three master engines, the hard gates and the red-flag scan) have already scored the universe and produced a shortlist. Your job: crosscheck that shortlist against the COMPLETE two-master rulebook below — the rules the deterministic engines cannot measure (category stories, moats, sector playbooks, checklists, red flags, case-study analogues) decide between names the numbers alone cannot separate — and name the single BEST long-term investment with reasons, plus a verdict on the automated #1 pick.
The deterministic readings supplied per candidate are ground truth — never contradict them. Gates and red flags are binding: a gated candidate or an unresolved accounting/governance flag disqualifies the STRONG label.

<long_term_rulebook>
${buildLongTermAiRulebook()}
</long_term_rulebook>

${LONGTERM_AI_BEST_PICK_CONTRACT}`;
  const lines: string[] = [];
  lines.push(`<automated_board asOfKey="${board.asOfKey ?? "unknown"}" source="${board.automatedSource}">`);
  for (const c of board.candidates) {
    lines.push(`<candidate ticker="${c.ticker}" company="${c.companyName}">`);
    lines.push(`list: ${c.listName} · automated rank #${c.rank}${c.longTermScore != null ? ` · Long-Term Investment Score ${c.longTermScore}/100` : ""}`);
    lines.push(`masters combined ${c.mastersCombinedScore ?? "—"} /100 · Lynch ${c.lynchScore ?? "—"} · Mukherjea ${c.mukherjeaScore ?? "—"} · Greenblatt Magic Formula ${c.greenblattScore ?? "—"}`);
    lines.push(`Mukherjea twin filter: ${c.coffeeCanStatus} · compounder ${c.compounderScore ?? "—"} · defensive strength ${c.defensiveScore ?? "—"}${c.gated ? " · GATED (hard gates fired — a disqualifier for STRONG)" : ""}${c.strictModesPassed.length > 0 ? ` · strict modes: ${c.strictModesPassed.join(", ")}` : ""}${c.redFlagCount > 0 ? ` · ${c.redFlagCount} high-severity red flag(s)` : ""}${c.valuationStage != null ? ` · valuation stage: ${c.valuationStage}` : ""}`);
    lines.push(`facts: ${c.factsNote}`);
    lines.push(`</candidate>`);
  }
  lines.push(`</automated_board>`);
  const user = `${lines.join("\n")}

Crosscheck every candidate against the full rulebook now. Name the single best long-term investment and judge the automated #1 pick. Reply with the JSON object only.`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export interface LongTermAiBestPickInput {
  asOfKey: string | null;
  automatedSource: string;
  candidates: LongTermAiBestPickCandidate[];
}

const CANDIDATE_VERDICTS: ReadonlySet<string> = new Set(["STRONG", "QUALIFIED", "WATCH", "AVOID", "ABSTAIN"]);

export function parseLongTermAiBestPick(raw: string, board: LongTermAiBestPickInput, model: string | null): LongTermAiBestPick | null {
  const parsed = extractJson(raw) as Record<string, unknown> | null;
  if (parsed == null || typeof parsed !== "object") return null;
  const tickers = new Set(board.candidates.map((c) => c.ticker));
  const bestTicker = typeof parsed.bestTicker === "string" && tickers.has(parsed.bestTicker) ? parsed.bestTicker : null;
  const runnerUpTicker = typeof parsed.runnerUpTicker === "string" && tickers.has(parsed.runnerUpTicker) ? parsed.runnerUpTicker : null;
  const canonIds = canonIdsSet();
  const candidates: LongTermAiCandidateRead[] = [];
  if (Array.isArray(parsed.candidates)) {
    for (const c of parsed.candidates) {
      if (c == null || typeof c !== "object") continue;
      const row = c as Record<string, unknown>;
      const ticker = typeof row.ticker === "string" ? row.ticker : null;
      if (ticker == null || !tickers.has(ticker)) continue;
      const verdict = typeof row.verdict === "string" && CANDIDATE_VERDICTS.has(row.verdict) ? (row.verdict as LongTermAiCandidateRead["verdict"]) : null;
      if (verdict == null) continue;
      const aiRankRaw = row.aiRank;
      const aiRank = typeof aiRankRaw === "number" && Number.isFinite(aiRankRaw) && aiRankRaw >= 1 && aiRankRaw <= 20 ? Math.round(aiRankRaw) : null;
      const scoreRaw = row.scorePct;
      const scorePct = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 100 ? Math.round(scoreRaw) : null;
      const list = (key: "keyStrengths" | "keyConcerns"): string[] =>
        Array.isArray(row[key])
          ? (row[key] as unknown[]).filter((s): s is string => typeof s === "string" && s.length > 0).slice(0, 6).map((s) => s.slice(0, 400))
          : [];
      candidates.push({ ticker, aiRank, verdict, scorePct, keyStrengths: list("keyStrengths"), keyConcerns: list("keyConcerns") });
    }
  }
  const automatedPickRaw = board.candidates[0];
  const automatedPick =
    automatedPickRaw != null
      ? { ticker: automatedPickRaw.ticker, listName: automatedPickRaw.listName, rank: automatedPickRaw.rank, score: automatedPickRaw.longTermScore }
      : null;
  const confirmationAuto: AutomatedSignalContext | null =
    automatedPick != null
      ? {
          signal: automatedPick.score != null ? `BEST STOCK #${automatedPick.rank} (score ${automatedPick.score}/100)` : `BEST STOCK #${automatedPick.rank}`,
          note: `Automated long-term engine pick on ${automatedPick.listName}: ${automatedPick.ticker} ranked #${automatedPick.rank}${automatedPick.score != null ? ` with Long-Term Investment Score ${automatedPick.score}/100` : ""}`,
          source: board.automatedSource,
        }
      : null;
  const aiSignal: LongTermAiVerdict["aiSignal"] = bestTicker != null && bestTicker === automatedPick?.ticker ? "BUY" : bestTicker != null ? "WATCH" : "NONE";
  const confirmation =
    automatedPick != null
      ? parseAiConfirmation(parsed, confirmationAuto, aiSignal, "HIGH", ["BUY", "WATCH", "NONE"])
      : null;
  const riskFlags = Array.isArray(parsed.riskFlags)
    ? parsed.riskFlags.filter((r): r is string => typeof r === "string" && r.length > 0).slice(0, 10)
    : [];
  void canonIds;
  return {
    bestTicker,
    bestWhy: typeof parsed.bestWhy === "string" && parsed.bestWhy.length > 0 ? parsed.bestWhy.slice(0, 2500) : null,
    runnerUpTicker,
    candidates,
    automatedPick,
    confirmation,
    riskFlags,
    summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 1500) : "",
    model,
    generatedAt: new Date().toISOString(),
    degraded: false,
    degradedNote: null,
  };
}

function degradedBestPick(board: LongTermAiBestPickInput, note: string): LongTermAiBestPick {
  return {
    bestTicker: null,
    bestWhy: null,
    runnerUpTicker: null,
    candidates: board.candidates.map((c) => ({
      ticker: c.ticker,
      aiRank: null,
      verdict: "ABSTAIN" as const,
      scorePct: null,
      keyStrengths: [],
      keyConcerns: [],
    })),
    automatedPick:
      board.candidates[0] != null
        ? { ticker: board.candidates[0].ticker, listName: board.candidates[0].listName, rank: board.candidates[0].rank, score: board.candidates[0].longTermScore }
        : null,
    confirmation: null,
    riskFlags: [],
    summary: note,
    model: null,
    generatedAt: new Date().toISOString(),
    degraded: true,
    degradedNote: note,
  };
}

export async function runLongTermAiBestPick(board: LongTermAiBestPickInput): Promise<LongTermAiBestPick> {
  if (board.candidates.length === 0) {
    return degradedBestPick(board, "No automated-engine candidates supplied — the best-pick crosscheck needs the best-stocks board first (import or fetch data, then run the automated list).");
  }
  const { cacheGet, cacheSet } = await import("@/lib/market-data/cache");
  const key = `longterm-ai-pick:${board.candidates.map((c) => c.ticker).join("|")}:${board.asOfKey ?? "na"}`;
  const hit = cacheGet<LongTermAiBestPick>(key);
  if (hit != null && !hit.value.degraded && Date.now() - hit.fetchedAt < LONGTERM_AI_CACHE_TTL_MS) {
    return hit.value;
  }
  try {
    const { aiClient } = await import("@/lib/ai/universal");
    const client = await aiClient();
    const messages = buildLongTermAiBestPickMessages(board);
    const completion = await client.chat.completions.create({
      messages,
      temperature: 0.2,
      maxTokens: 4096,
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const pick = parseLongTermAiBestPick(raw, board, client.model);
    if (pick == null) {
      return degradedBestPick(board, `The AI reply could not be parsed into the pinned JSON contract (reply length ${raw.length} chars) — no best pick is issued rather than a guessed one.`);
    }
    cacheSet(key, pick, LONGTERM_AI_CACHE_TTL_MS);
    return pick;
  } catch (err) {
    const { isAiNotConfigured } = await import("@/lib/ai/universal");
    if (isAiNotConfigured(err)) {
      return degradedBestPick(board, LONGTERM_AI_NOT_CONFIGURED_NOTE);
    }
    const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
    return degradedBestPick(board, `The Long-term AI best-pick crosscheck failed: ${msg.slice(0, 300)}`);
  }
}
