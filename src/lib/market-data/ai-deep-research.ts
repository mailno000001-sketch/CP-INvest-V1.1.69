import { aiClient, sdkWebSearch, isAiNotConfigured, type SearchHit } from "@/lib/ai/universal";
import { logFetchFailure } from "./http";
import { db } from "@/lib/db";

import { logVerificationBatchForKind } from "@/lib/market-data/verification-service";
import { cached, cacheGet, cacheSet, cacheDelete } from "./cache";
import { mergeDeepResearchDelta, type DeepResearchLite } from "@/lib/engine/delta";

import { getStockFetchPlan, recordStockResearchSources } from "@/lib/market-data/stock-source-flags";

import {
  applyLenderSanity,
  llmExtractLenderMetrics,
  mergeLenderSnapshot,
  LENDER_METRIC_FIELDS,
  LENDER_SEARCH_RECENCY_DAYS,
  lenderMetricRejectEntries,
  type LenderMetricReject,
} from "@/lib/market-data/lender-metrics";

export interface DeepResearchQuote {
  text: string;
  who: string | null;
  source: string;
  url: string;
}

export interface DeepResearchSource {
  title: string;
  url: string;
}

export interface DeepResearchRefresh {
  mode: "full" | "delta" | "cached" | "no-change";
  newSources: number;
  deltaApplied: boolean;
}

export interface DeepResearchGovernance {

  fyLabel: string | null;

  auditor: string | null;

  auditorQualification: string | null;

  relatedPartySharePct: number | null;
}

export interface DeepResearchGuidance {

  direction: "positive" | "neutral" | "negative";

  summary: string;

  statedGrowthPct: number | null;
}

export interface DeepResearchAuditorChange {
  changed: boolean;

  note: string | null;
}

export interface DeepResearchSecondSourceFills {

  promoterPledgePct: number | null;

  gnpaPct: number | null;

  nnpaPct: number | null;

  clientTopPct: number | null;

  fyLabel: string | null;

  sourceUrl: string | null;
}

export interface DeepResearchKmpPay {

  promoterRemunerationCr: number | null;

  kmpTotalPayCr: number | null;

  fyLabel: string | null;

  sourceUrl: string | null;
}

export interface TranscriptExtraction {
  quarterLabel: string | null;
  transcriptSummary: string | null;
  transcriptTone: "positive" | "neutral" | "negative" | null;
  toneEvidence: string | null;
  nextResultsDate: string | null;
  sourceUrl: string | null;
}

export interface DeepResearch {
  ticker: string;
  companyName: string;
  generatedAt: string;
  degraded: string | null;
  moat: string | null;
  risks: string[];
  outlook: string | null;
  growthDrivers: string[];
  quotes: DeepResearchQuote[];
  sources: DeepResearchSource[];
  confidence: "LOW" | "MEDIUM" | "HIGH";

  refresh?: DeepResearchRefresh;

  governance?: DeepResearchGovernance | null;

  moatScore?: number | null;

  moatScoreRationale?: string | null;

  guidance?: DeepResearchGuidance | null;

  auditorChange?: DeepResearchAuditorChange | null;

  secondSourceFills?: DeepResearchSecondSourceFills | null;

  kmpPay?: DeepResearchKmpPay | null;
}

async function zai() {
  return aiClient();
}

export const ZAI_NOT_CONFIGURED_NOTE =
  "AI deep-research not configured — paste ANY provider's API key in Settings → AI API key (Z.AI, OpenRouter, OpenAI, Groq, DeepSeek and any OpenAI-compatible provider).";

const DEEP_TTL_MS = 18 * 3600_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[deep-research]", propagateNotConfigured: true });

function latestFyLabel(): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const month = ist.getUTCMonth();
  const year = ist.getUTCFullYear();
  return `FY${month >= 3 ? year : year - 1}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

function degrade(ticker: string, companyName: string, note: string, sources: DeepResearchSource[]): DeepResearch {
  return {
    ticker,
    companyName,
    generatedAt: new Date().toISOString(),
    degraded: note,
    moat: null,
    risks: [],
    outlook: null,
    growthDrivers: [],
    quotes: [],
    sources,
    confidence: "LOW",
  };
}

function normalizeConfidence(raw: unknown): "LOW" | "MEDIUM" | "HIGH" {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return s === "HIGH" || s === "MEDIUM" || s === "LOW" ? s : "LOW";
}

function cleanList(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.trim().slice(0, 240))
    .slice(0, max);
}

export function normalizeFyLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  let year: number | null = null;
  const direct = s.match(/fy\s*(\d{4})/i);
  const range = s.match(/(\d{4})\s*[-/]\s*(\d{2,4})/);
  if (direct) year = Number(direct[1]);
  else if (range) {

    year = range[2]!.length === 2 ? 2000 + Number(range[2]) : Number(range[2]);
  } else {
    const solo = s.match(/\d{4}/);
    if (solo) year = Number(solo[0]);
  }
  return year != null && year >= 1990 && year <= 2099 ? `FY${year}` : null;
}

const NO_QUALIFICATION_RE =
  /^(none|nil|clean|clean report|unmodified|unqualified|no qualifications?|no adverse remarks?|not available|unknown|n\/?a|na|-|—|_)$/i;

export function normalizeAuditorName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || /^(not available|unknown|n\/?a|na|null|-|—)$/i.test(s)) return null;
  return s.slice(0, 200);
}

export function normalizeAuditorQualification(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || NO_QUALIFICATION_RE.test(s)) return null;
  return s.slice(0, 500);
}

export function normalizeRelatedPartySharePct(raw: unknown): number | null {
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

export function normalizeGovernance(raw: unknown): DeepResearchGovernance | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const gov: DeepResearchGovernance = {
    fyLabel: normalizeFyLabel(g.fyLabel),
    auditor: normalizeAuditorName(g.auditor),
    auditorQualification: normalizeAuditorQualification(g.auditorQualification),
    relatedPartySharePct: normalizeRelatedPartySharePct(g.relatedPartySharePct),
  };
  const anyFact =
    gov.auditor != null || gov.auditorQualification != null || gov.relatedPartySharePct != null;
  return anyFact ? gov : null;
}

export function normalizeMoatAssessment(
  scoreRaw: unknown,
  rationaleRaw: unknown,
): { score: number; rationale: string } | null {
  const n =
    typeof scoreRaw === "number" ? scoreRaw : typeof scoreRaw === "string" && scoreRaw.trim() ? Number(scoreRaw) : NaN;
  if (!Number.isFinite(n)) return null;
  const score = Math.round(n);
  if (score < 0 || score > 10) return null;
  const rationale =
    typeof rationaleRaw === "string" && rationaleRaw.trim()
      ? rationaleRaw.trim().replace(/\s+/g, " ").slice(0, 400)
      : "";
  if (!rationale) return null;
  return { score, rationale };
}

export function normalizeGuidanceDirection(raw: unknown): "positive" | "neutral" | "negative" | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  return s === "positive" || s === "neutral" || s === "negative" ? s : null;
}

const NO_GUIDANCE_SUMMARY_RE =
  /^(none|nil|not available|unknown|no guidance|nothing stated|n\/?a|na|null|-|—|_)$/i;

export function normalizeGuidanceSummary(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || NO_GUIDANCE_SUMMARY_RE.test(s)) return null;
  return s.slice(0, 400);
}

export function normalizeStatedGrowthPct(raw: unknown): number | null {
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw.replace(/[%,]/g, "")) : NaN;
  if (!Number.isFinite(n) || n < -100 || n > 500) return null;
  return Math.round(n * 100) / 100;
}

export function normalizeGuidance(raw: unknown): DeepResearchGuidance | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const direction = normalizeGuidanceDirection(g.direction);
  const summary = normalizeGuidanceSummary(g.summary);
  if (direction == null || summary == null) return null;
  return { direction, summary, statedGrowthPct: normalizeStatedGrowthPct(g.statedGrowthPct) };
}

export function latestAnnouncedQuarterLabel(nowMs: number = Date.now()): string {
  const cutoff = new Date(nowMs - 30 * 86_400_000);
  const y = cutoff.getUTCFullYear();
  const m = cutoff.getUTCMonth() + 1;
  const fy2 = String(y % 100).padStart(2, "0");
  const fy2Next = String((y + 1) % 100).padStart(2, "0");
  if (m <= 3) return `Q3 FY${fy2}`;
  if (m <= 6) return `Q4 FY${fy2}`;
  if (m <= 9) return `Q1 FY${fy2Next}`;
  return `Q2 FY${fy2Next}`;
}

const NO_TRANSCRIPT_SUMMARY_RE =
  /^(none|nil|not available|unknown|no highlights|nothing stated|no transcript|n\/?a|na|null|-|—|_)$/i;

export function normalizeTranscriptSummary(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || NO_TRANSCRIPT_SUMMARY_RE.test(s)) return null;
  return s.slice(0, 280);
}

export function normalizeTranscriptTone(raw: unknown): "positive" | "neutral" | "negative" | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  return s === "positive" || s === "neutral" || s === "negative" ? s : null;
}

export function normalizeToneEvidence(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || NO_TRANSCRIPT_SUMMARY_RE.test(s)) return null;
  return s.slice(0, 300);
}

export function normalizeNextResultsDate(raw: unknown, nowMs: number = Date.now()): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [, ys, ms, ds] = m;
  const month = Number(ms);
  const day = Number(ds);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const t = Date.parse(`${ys}-${ms}-${ds}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  if (t < Date.parse("2020-01-01T00:00:00Z") || t > nowMs + 3 * 365.25 * 86_400_000) return null;
  return `${ys}-${ms}-${ds}`;
}

export function normalizeTranscriptBlock(raw: unknown): TranscriptExtraction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const summary = normalizeTranscriptSummary(g.transcriptSummary);
  const tone = normalizeTranscriptTone(g.transcriptTone);
  const evidence = normalizeToneEvidence(g.toneEvidence);
  const nextResultsDate = normalizeNextResultsDate(g.nextResultsDate);
  const quarterLabel =
    typeof g.quarterLabel === "string" && g.quarterLabel.trim() ? g.quarterLabel.trim().slice(0, 40) : null;
  const sourceUrl =
    typeof g.sourceUrl === "string" && /^https?:\/\//i.test(g.sourceUrl.trim()) ? g.sourceUrl.trim().slice(0, 500) : null;
  if (summary == null && nextResultsDate == null && (tone == null || evidence == null)) return null;
  return {
    quarterLabel,
    transcriptSummary: summary,
    transcriptTone: tone != null && evidence != null ? tone : null,
    toneEvidence: tone != null && evidence != null ? evidence : null,
    nextResultsDate,
    sourceUrl,
  };
}

export function normalizeAuditorChange(raw: unknown): DeepResearchAuditorChange | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  let changed: boolean | null = null;
  if (typeof g.changed === "boolean") changed = g.changed;
  else if (typeof g.changed === "string") {
    const s = g.changed.trim().toLowerCase();
    if (s === "true") changed = true;
    else if (s === "false") changed = false;
  }
  if (changed == null) return null;
  const note =
    typeof g.note === "string" && g.note.trim() && !NO_QUALIFICATION_RE.test(g.note.trim())
      ? g.note.trim().replace(/\s+/g, " ").slice(0, 400)
      : null;
  if (changed && note == null) return null;
  return { changed, note };
}

export interface SecondSourceReject {
  field: "promoterPledgePct" | "gnpaPct" | "nnpaPct" | "clientTopPct" | "promoterRemunerationCr" | "kmpTotalPayCr";
  value: number;
  band: string;
  reason: string;
}

const SECOND_SOURCE_BANDS = {
  promoterPledgePct: { min: 0, max: 100, label: "Promoter pledge %" },
  gnpaPct: { min: 0, max: 50, label: "Gross NPA %" },
  nnpaPct: { min: 0, max: 50, label: "Net NPA %" },
  clientTopPct: { min: 0, max: 100, label: "Top client % of revenue" },
} as const;

export function normalizeSecondSourceFills(
  raw: unknown,
): { fills: DeepResearchSecondSourceFills; rejects: SecondSourceReject[] } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const num = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim()) {
      const n = Number(v.replace(/[%,]/g, ""));
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const rejects: SecondSourceReject[] = [];
  const gate = (field: keyof typeof SECOND_SOURCE_BANDS): number | null => {
    const v = num(g[field]);
    if (v == null) return null;
    const band = SECOND_SOURCE_BANDS[field];
    if (v >= band.min && v <= band.max) return Math.round(v * 100) / 100;
    rejects.push({
      field,
      value: v,
      band: `${band.label} band ${band.min}–${band.max}`,
      reason: `${band.label} band ${band.min}–${band.max} — the extracted ${v} is outside it (likely a unit/hallucination error); rejected, not written`,
    });
    return null;
  };
  const fills: DeepResearchSecondSourceFills = {
    promoterPledgePct: gate("promoterPledgePct"),
    gnpaPct: gate("gnpaPct"),
    nnpaPct: gate("nnpaPct"),
    clientTopPct: gate("clientTopPct"),
    fyLabel: normalizeFyLabel(g.fyLabel),
    sourceUrl:
      typeof g.sourceUrl === "string" && /^https?:\/\//i.test(g.sourceUrl.trim()) ? g.sourceUrl.trim().slice(0, 500) : null,
  };
  const anyValue =
    fills.promoterPledgePct != null || fills.gnpaPct != null || fills.nnpaPct != null || fills.clientTopPct != null;
  if (!anyValue && rejects.length === 0) return null;
  return { fills, rejects };
}

const KMP_PAY_BANDS = {
  promoterRemunerationCr: { min: 0, max: 5000, label: "Promoter remuneration (₹ cr)" },
  kmpTotalPayCr: { min: 0, max: 5000, label: "KMP total pay (₹ cr)" },
} as const;

export function normalizeKmpPay(
  raw: unknown,
): { pay: DeepResearchKmpPay; rejects: SecondSourceReject[] } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const num = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim()) {
      const n = Number(v.replace(/[%,]/g, ""));
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const rejects: SecondSourceReject[] = [];
  const gate = (field: keyof typeof KMP_PAY_BANDS): number | null => {
    const v = num(g[field]);
    if (v == null) return null;
    const band = KMP_PAY_BANDS[field];
    if (v >= band.min && v <= band.max) return Math.round(v * 100) / 100;
    rejects.push({
      field,
      value: v,
      band: `${band.label} band ${band.min}–${band.max}`,
      reason: `${band.label} band ${band.min}–${band.max} — the extracted ${v} is outside it (likely a lakh/crore unit or hallucination error); rejected, not written`,
    });
    return null;
  };
  const pay: DeepResearchKmpPay = {
    promoterRemunerationCr: gate("promoterRemunerationCr"),
    kmpTotalPayCr: gate("kmpTotalPayCr"),
    fyLabel: normalizeFyLabel(g.fyLabel),
    sourceUrl:
      typeof g.sourceUrl === "string" && /^https?:\/\//i.test(g.sourceUrl.trim()) ? g.sourceUrl.trim().slice(0, 500) : null,
  };
  if (pay.promoterRemunerationCr == null && pay.kmpTotalPayCr == null && rejects.length === 0) {
    return null;
  }
  return { pay, rejects };
}

function deepResearchQueries(company: string, fy: string): string[] {
  return [
    `${company} annual report ${fy} analysis highlights`,
    `${company} annual report MD&A key points`,
    `${company} earnings call transcript quotes management`,
    `${company} earnings call Q&A management commentary`,
    `${company} analyst coverage target price`,
    `${company} site:annualreports.com`,
    `${company} concall transcript site:alphastreet.com OR site:researchbytes.com OR site:goindiastocks.com`,
    `${company} broker target price consensus site:trendlyne.com`,
    `${company} management discussion valuepickr site:forum.valuepickr.com`,
    `${company} employee reviews culture site:ambitionbox.com`,
  ];
}

const ROTATING_SITE_ANGLES: Array<(company: string) => string> = [
  (c) => `${c} industry production IIP statistics site:mospi.gov.in`,
  (c) => `${c} GST rate change impact site:gstcouncil.gov.in`,
  (c) => `${c} sector credit growth site:dbie.rbi.org.in OR site:rbi.org.in`,
  (c) => `${c} India macro rates outlook site:tradingeconomics.com`,
  (c) => `${c} technical screener chartink.com`,
  (c) => `${c} technical analysis site:in.investing.com`,
  (c) => `${c} fundamental ratios screener site:topstockresearch.com`,
  (c) => `${c} directors charges signatories site:mca.gov.in`,

  (c) => `${c} annual report remuneration KMP key managerial personnel pay promoter directors disclosure`,
  (c) => `${c} import export data site:cybex.in`,
  (c) => `${c} litigation insolvency default site:ibbi.gov.in OR site:suit.cibil.com OR site:nclt.gov.in`,
];

function rotatingAngles(company: string, count = 5): string[] {
  let h = 0;
  for (const ch of company) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const start = h % ROTATING_SITE_ANGLES.length;
  return Array.from({ length: Math.min(count, ROTATING_SITE_ANGLES.length) }, (_, i) =>
    ROTATING_SITE_ANGLES[(start + i) % ROTATING_SITE_ANGLES.length](company),
  );
}

async function runSixSearches(queries: string[], recencyDays?: number): Promise<{
  sources: DeepResearchSource[];
  seenUrls: Set<string>;
  allHits: SearchHit[];
}> {
  const allHits: SearchHit[] = [];
  for (let i = 0; i < queries.length; i++) {
    const hits = await webSearch(queries[i], 8, recencyDays);
    allHits.push(...hits);
    if (i < queries.length - 1) await sleep(300);
  }
  const sources: DeepResearchSource[] = [];
  const seenUrls = new Set<string>();
  for (const h of allHits) {
    if (!h.url || seenUrls.has(h.url)) continue;
    seenUrls.add(h.url);
    sources.push({ title: (h.name ?? "").slice(0, 200), url: h.url });
    if (sources.length >= 30) break;
  }
  return { sources, seenUrls, allHits };
}

interface ParsedSynthesis {
  moat?: unknown;
  risks?: unknown;
  outlook?: unknown;
  growthDrivers?: unknown;
  quotes?: Array<{ text?: unknown; who?: unknown; sourceUrl?: unknown }>;
  confidence?: unknown;

  governance?: unknown;

  moatScore?: unknown;
  moatScoreRationale?: unknown;

  guidance?: unknown;

  auditorChange?: unknown;

  secondSourceFills?: unknown;

  kmpPay?: unknown;
}

async function synthesizeStrictJson(
  company: string,
  fy: string,
  ctx: string,
  incremental: boolean,
): Promise<ParsedSynthesis | null> {
  const client = await zai();
  const completion = await client.chat.completions.create({
    messages: [
      {
        role: "system",
        content:
          "You are a careful equity research analyst for Indian markets (NSE/BSE) reading annual " +
          "reports and earnings-call transcripts. You ONLY use the provided search snippets — " +
          "you NEVER invent facts, numbers, dates, or quotes. If the snippets lack information, " +
          "you say so explicitly instead of guessing. Respond with STRICT JSON only — no markdown " +
          "fences, no commentary.",
      },
      {
        role: "user",
        content:
          `Company: ${company}\nLatest fiscal year: ${fy}\n` +
          (incremental
            ? "This is an INCREMENTAL update: a research dossier already exists for this company from " +
              "earlier sources — synthesize ONLY what these NEWLY found snippets add (fresh evidence, " +
              "updated guidance, new quotes); do not restate generic company background.\n"
            : "") +
          `Search snippets (JSON):\n${ctx}\n\n` +
          "Return JSON with this EXACT shape:\n" +
          '{"moat": "2-4 sentences on the competitive moat ONLY if the snippets discuss one, else null", ' +
          '"risks": ["2-5 key risks strictly grounded in the snippets, each <=140 chars"], ' +
          '"outlook": "2-4 sentences on outlook/guidance from the snippets, else null", ' +
          '"growthDrivers": ["2-6 growth drivers strictly from the snippets, each <=120 chars"], ' +
          '"quotes": [{"text": "a SHORT verbatim management quote or close paraphrase found in a snippet (<=240 chars)", ' +
          '"who": "the speaker/role if the snippet names one, else null", ' +
          '"sourceUrl": "the exact source URL from the snippets this quote came from"}], ' +

          '"governance": {"fyLabel": "the fiscal-year label (e.g. FY2026) the audit facts in this object refer to, taken from the snippets, else null", ' +
          '"auditor": "the statutory auditor firm for that fiscal year, ONLY when a snippet names it, else null", ' +
          '"auditorQualification": "any audit qualification / emphasis of matter / adverse remark the snippets report; null when the report is clean or nothing is discussed", ' +
          '"relatedPartySharePct": "related-party transactions as a % of revenue — look for related-party transaction (RPT) schedules and related-party disclosures in the annual-report snippets; ONLY when a snippet states the figure, else null"}, ' +
          '"moatScore": "an integer 0-10 rating the competitive moat strictly from the snippet evidence (margins, pricing power, market share, switching costs, brand, scale); null when the snippets give no basis", ' +
          '"moatScoreRationale": "1-2 lines grounding the moat score in that evidence; null when moatScore is null", ' +

          '"guidance": {"direction": "positive | neutral | negative — the tone of management\'s STATED outlook/guidance in the snippets, else null", ' +
          '"summary": "1-2 lines of what management actually said about the outlook (from results calls, interviews, annual reports in the snippets); null when the snippets state no outlook", ' +
          '"statedGrowthPct": "a growth % management explicitly stated (e.g. 15 for \'we expect 15% revenue growth\'); ONLY when a snippet states the number, else null"}, ' +

          '"auditorChange": {"changed": "true when a snippet states the statutory auditor was changed/switched/re-signed/re-appointed within the last ~2 years, false ONLY when a snippet explicitly states there was no recent change, null when the snippets do not discuss it", ' +
          '"note": "1 line on what the snippet says about the auditor situation (which firm, what changed, when); null when changed is null or false"}, ' +

          '"secondSourceFills": {"promoterPledgePct": "% of promoter holding pledged — ONLY when a snippet states the figure (shareholding pattern / pledge data), else null", ' +
          '"gnpaPct": "gross NPA as % of gross advances — ONLY when a snippet states it, else null", ' +
          '"nnpaPct": "net NPA as % of net advances — ONLY when a snippet states it, else null", ' +
          '"clientTopPct": "largest client / customer concentration as % of revenue (client concentration, top-client share) — ONLY when a snippet states the figure, else null", ' +
          '"fyLabel": "the fiscal year these four figures refer to (e.g. FY2026), else null", ' +
          '"sourceUrl": "the URL of the snippet these figures came from, else null"}, ' +

          '"kmpPay": {"promoterRemunerationCr": "total remuneration of the promoter / promoter-group directors as stated in annual-report remuneration disclosures, in ₹ CRORE — ONLY when a snippet states the figure (watch the lakh/crore unit), else null", ' +
          '"kmpTotalPayCr": "total pay of ALL key managerial personnel (KMP: whole-time directors + CEO/CFO/CS) as disclosed, in ₹ CRORE — ONLY when a snippet states the figure, else null", ' +
          '"fyLabel": "the fiscal year these pay figures refer to (e.g. FY2026), else null", ' +
          '"sourceUrl": "the URL of the snippet these figures came from, else null"}, ' +
          '"confidence": "LOW | MEDIUM | HIGH — how well the snippets support the analysis"}\n\n' +
          "RULES: quote.sourceUrl MUST be one of the provided source URLs verbatim — never a URL you invented. " +
          "If a snippet contains no management quote, return an empty quotes array. Never fabricate numbers. " +
          "Auditor, audit-qualification, related-party, moat-score and guidance facts must come from the snippets — never " +
          "from your prior knowledge; return null for any field the snippets do not state. " +
          "Auditor-change and second-source figures (promoter pledge, gross NPA, net NPA) must ALSO come from the snippets — " +
          "return null for any the snippets do not state. " +
          "KMP-pay and promoter-remuneration figures (kmpPay) must come from the annual-report / remuneration-disclosure " +
          "snippets, stated in ₹ crore — return null for any the snippets do not state.",
      },
    ],
    temperature: 0.2,
    thinking: { type: "disabled" },
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  return jsonMatch ? (JSON.parse(jsonMatch[0]) as ParsedSynthesis) : null;
}

function validateQuotes(
  rawQuotes: Array<{ text?: unknown; who?: unknown; sourceUrl?: unknown }>,
  seenUrls: Set<string>,
  allHits: SearchHit[],
): DeepResearchQuote[] {
  const quotes: DeepResearchQuote[] = [];
  for (const rq of rawQuotes.slice(0, 12)) {
    const text = typeof rq?.text === "string" ? rq.text.trim().slice(0, 400) : "";
    if (!text) continue;
    const who = typeof rq?.who === "string" && rq.who.trim() ? rq.who.trim().slice(0, 120) : null;
    let url = typeof rq?.sourceUrl === "string" ? rq.sourceUrl.trim() : "";
    if (!seenUrls.has(url)) {

      const hit = allHits.find((h) => h.snippet && text.slice(0, 80) && h.snippet.includes(text.slice(0, 80)));
      if (!hit) continue;
      url = hit.url;
    }
    quotes.push({ text, who, source: hostOf(url), url });
  }
  return quotes;
}

function buildCtx(company: string, sources: DeepResearchSource[], allHits: SearchHit[]): string {
  return JSON.stringify({
    company,
    sources: sources.slice(0, 24).map((s) => {
      const hit = allHits.find((h) => h.url === s.url);
      return {
        t: s.title.slice(0, 120),
        u: s.url,
        host: hit?.host_name ?? hostOf(s.url),
        d: hit?.date ?? null,
        s: (hit?.snippet ?? "").slice(0, 320),
      };
    }),
  }).slice(0, 16_000);
}

interface PersistedResearch {
  research: DeepResearch;
  sourceUrls: Set<string>;
  refreshedAtMs: number;
}

function sanitizePersisted(raw: unknown, ticker: string): DeepResearch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

  const moatAssessment = normalizeMoatAssessment(r.moatScore, r.moatScoreRationale);
  return {
    ticker: str(r.ticker) ?? ticker,
    companyName: str(r.companyName) ?? ticker,
    generatedAt: str(r.generatedAt) ?? new Date(0).toISOString(),
    degraded: str(r.degraded),
    moat: str(r.moat),
    risks: Array.isArray(r.risks) ? r.risks.filter((x): x is string => typeof x === "string") : [],
    outlook: str(r.outlook),
    growthDrivers: Array.isArray(r.growthDrivers)
      ? r.growthDrivers.filter((x): x is string => typeof x === "string")
      : [],
    quotes: Array.isArray(r.quotes)
      ? r.quotes
          .filter(
            (x): x is Record<string, unknown> =>
              !!x && typeof x === "object" && typeof (x as Record<string, unknown>).text === "string",
          )
          .map((x) => ({
            text: String(x.text),
            who: typeof x.who === "string" ? x.who : null,
            source: typeof x.source === "string" ? x.source : "",
            url: typeof x.url === "string" ? x.url : "",
          }))
      : [],
    sources: Array.isArray(r.sources)
      ? r.sources
          .filter(
            (x): x is Record<string, unknown> =>
              !!x && typeof x === "object" && typeof (x as Record<string, unknown>).url === "string",
          )
          .map((x) => ({ title: typeof x.title === "string" ? x.title : "", url: String(x.url) }))
      : [],
    confidence: normalizeConfidence(r.confidence),
    governance: normalizeGovernance(r.governance),
    moatScore: moatAssessment?.score ?? null,
    moatScoreRationale: moatAssessment?.rationale ?? null,
    guidance: normalizeGuidance(r.guidance),

    auditorChange: normalizeAuditorChange(r.auditorChange),
    secondSourceFills: normalizeSecondSourceFills(r.secondSourceFills)?.fills ?? null,

    kmpPay: normalizeKmpPay(r.kmpPay)?.pay ?? null,
  };
}

async function loadPersistedRow(ticker: string): Promise<PersistedResearch | null> {
  try {
    const row = await db.deepResearchRow.findUnique({ where: { ticker } });
    if (!row) return null;
    const research = sanitizePersisted(safeJsonParse(row.researchJson), ticker);
    if (!research) {
      console.warn(`[deep-research] persisted researchJson unreadable for ${ticker} — full re-run`);
      return null;
    }
    const urlsRaw = safeJsonParse(row.sourceUrls);
    const sourceUrls = new Set(
      Array.isArray(urlsRaw) ? urlsRaw.filter((u): u is string => typeof u === "string" && !!u) : [],
    );
    const refreshedAtMs =
      row.refreshedAt instanceof Date ? row.refreshedAt.getTime() : Date.parse(String(row.refreshedAt));
    return { research, sourceUrls, refreshedAtMs: Number.isFinite(refreshedAtMs) ? refreshedAtMs : 0 };
  } catch (err) {
    console.warn(`[deep-research] persisted row load failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
    return null;
  }
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function persistFullRow(ticker: string, companyName: string, research: DeepResearch): Promise<void> {
  try {
    const urls = research.sources.map((s) => s.url).filter((u) => typeof u === "string" && u.length > 0);
    const payload: DeepResearch = { ...research, refresh: undefined };
    await db.deepResearchRow.upsert({
      where: { ticker },
      create: {
        ticker,
        companyName,
        researchJson: JSON.stringify(payload),
        sourceUrls: JSON.stringify(urls),
        generatedAt: new Date(research.generatedAt),
        refreshedAt: new Date(),
      },
      update: {
        companyName,
        researchJson: JSON.stringify(payload),
        sourceUrls: JSON.stringify(urls),
        generatedAt: new Date(research.generatedAt),
        refreshedAt: new Date(),
      },
    });
  } catch (err) {
    console.warn(`[deep-research] persist failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

async function markNoChange(ticker: string): Promise<void> {
  try {
    const now = new Date();
    await db.deepResearchRow.update({
      where: { ticker },
      data: { refreshedAt: now, lastNoChangeAt: now },
    });
  } catch (err) {
    console.warn(`[deep-research] no-change stamp failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

const PLACEHOLDER_MOAT = "No qualitative moat dossier yet";
const PLACEHOLDER_MGMT = "No qualitative management dossier yet";
const PLACEHOLDER_RISK = "Standard company-specific risks are not yet documented";

const AI_MOAT_NOTE_RE = /\[AI deep-research \d{4}-\d{2}-\d{2}: moat \d{1,2}\/10 — [^\]]*\]/g;

const AI_GOV_STAMP_RE = /\s*\+\s*AI deep-research governance \d{4}-\d{2}-\d{2}/g;

const AI_GUIDANCE_PREFIX_RE = /^AI deep-research \d{4}-\d{2}-\d{2}: /;

const guidanceSummaryWithProvenance = (summary: string, isoDate: string) =>
  `AI deep-research ${isoDate.slice(0, 10)}: ${summary.replace(/\]/g, "")}`.slice(0, 600);

export async function writeBackToCompany(ticker: string, research: DeepResearch): Promise<void> {
  let companyId: string | null = null;
  try {
    const company = await db.company.findUnique({
      where: { ticker },
      select: { id: true, moatScore: true, moatNotes: true, managementNotes: true, riskNotes: true, businessOverview: true, dataProvenance: true, guidanceDirection: true, guidanceSummary: true, guidanceGrowthPct: true, lastAuditor: true, auditorChangedRecent: true },
    });
    if (!company) return;
    companyId = company.id;

    const data: Record<string, unknown> = {};
    if (research.moat && company.moatNotes.startsWith(PLACEHOLDER_MOAT)) {
      data.moatNotes = research.moat.slice(0, 1800);
    }
    if (research.risks.length > 0 && company.riskNotes.startsWith(PLACEHOLDER_RISK)) {
      data.riskNotes = research.risks.slice(0, 6).map((r) => `• ${r}`).join("\n").slice(0, 1800);
    }
    if (research.quotes.length > 0 && company.managementNotes.startsWith(PLACEHOLDER_MGMT)) {
      const mgmt = research.quotes
        .filter((q) => q.who)
        .slice(0, 6)
        .map((q) => `"${q.text.slice(0, 220)}" — ${q.who} (${q.source})`)
        .join("\n");
      if (mgmt) data.managementNotes = mgmt.slice(0, 1800);
    }
    if (research.outlook && !company.businessOverview.trim()) {
      data.businessOverview = research.outlook.slice(0, 1800);
    }

    const assessment = normalizeMoatAssessment(research.moatScore, research.moatScoreRationale);
    if (assessment) {
      const alreadyNoted = company.moatNotes.match(AI_MOAT_NOTE_RE) != null;
      if (assessment.score !== company.moatScore || !alreadyNoted) {
        const note =
          `[AI deep-research ${research.generatedAt.slice(0, 10)}: moat ${assessment.score}/10 — ` +
          `${assessment.rationale.replace(/\]/g, "")}]`;

        const base = typeof data.moatNotes === "string" ? data.moatNotes : company.moatNotes;
        const prior = base.replace(AI_MOAT_NOTE_RE, "").trimEnd();
        data.moatScore = assessment.score;
        data.moatNotes = prior ? `${prior}\n${note}` : note;
      }
    }

    try {
      const g = normalizeGuidance(research.guidance);
      if (g) {
        if (g.direction !== (company.guidanceDirection ?? null)) {
          data.guidanceDirection = g.direction;
        }
        if (
          g.statedGrowthPct != null &&
          (company.guidanceGrowthPct == null ||
            Math.abs(g.statedGrowthPct - company.guidanceGrowthPct) > 0.005)
        ) {
          data.guidanceGrowthPct = g.statedGrowthPct;
        }
        const storedContent = (company.guidanceSummary ?? "").replace(AI_GUIDANCE_PREFIX_RE, "");
        if (g.summary !== storedContent) {
          data.guidanceSummary = guidanceSummaryWithProvenance(g.summary, research.generatedAt);
        }
      }
    } catch (gErr) {
      console.warn(
        `[deep-research] guidance write-back failed for ${ticker} (non-fatal):`,
        (gErr as Error).message?.slice(0, 120),
      );
    }

    const auditorAuditTrail: Array<{ field: string; note: string | null; values: Record<string, unknown> }> = [];
    try {
      const change = normalizeAuditorChange(research.auditorChange);
      const auditor = research.governance?.auditor ?? null;
      if (auditor != null && auditor !== (company.lastAuditor ?? null)) {
        data.lastAuditor = auditor;
        auditorAuditTrail.push({
          field: "lastAuditor",
          note: change?.note ?? null,
          values: { lastAuditor: auditor, previous: company.lastAuditor ?? null },
        });
      }
      if (change) {
        if (change.changed && !company.auditorChangedRecent) {
          data.auditorChangedRecent = true;
          auditorAuditTrail.push({ field: "auditorChangedRecent", note: change.note, values: { changed: true } });
        } else if (change.changed === false && company.auditorChangedRecent) {
          data.auditorChangedRecent = false;
        }
      }
    } catch (aErr) {
      console.warn(
        `[deep-research] auditor write-back failed for ${ticker} (non-fatal):`,
        (aErr as Error).message?.slice(0, 120),
      );
    }

    const prov = (company.dataProvenance ?? {}) as { confidence?: string; source?: string };

    const alreadyAiStamped =
      typeof prov.source === "string" &&
      prov.source.includes("AI deep research") &&
      prov.confidence === research.confidence.toLowerCase();
    if (prov.confidence !== "verified" && !alreadyAiStamped) {
      data.dataProvenance = {
        source: "AI deep research — 6 angled web searches, strict-JSON LLM synthesis, quotes validated against sources",
        asOf: new Date().toISOString(),
        methodology: "Qualitative dossier from live web search (annual report, MD&A, earnings calls, analyst coverage). Financial figures still await the screener import where not already verified.",
        confidence: research.confidence.toLowerCase(),
      };
    }

    if (Object.keys(data).length > 0) {
      await db.company.update({ where: { id: company.id }, data });

      if (auditorAuditTrail.length > 0) {
        await logDeepResearchVerificationBatch(
          auditorAuditTrail.map((a) => ({
            entityKind: "deep-research" as const,
            entityKey: `${ticker} | ${a.field}`,
            field: a.field,
            verdict: "UNVERIFIED" as const,
            reason: `AI-extracted auditor fact from the deep-research snippets (single source)${a.note ? ` — ${a.note}` : ""}.`,
            values: a.values,
          })),
        );
      }
    }
  } catch (err) {
    console.warn(`[deep-research] profile write-back failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }

  if (companyId) {
    try {
      await writeGovernanceFacts(companyId, research);
    } catch (err) {
      console.warn(`[deep-research] governance write-back failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
    }

    try {
      await writeSecondSourceFills(ticker, companyId, research);
    } catch (err) {
      console.warn(`[deep-research] second-source fill write-back failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
    }

    try {
      await writeKmpPayFacts(ticker, companyId, research);
    } catch (err) {
      console.warn(`[deep-research] KMP-pay write-back failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
    }
  }
}

async function writeGovernanceFacts(companyId: string, research: DeepResearch): Promise<void> {
  const gov = research.governance ?? null;
  if (!gov) return;
  if (gov.auditor == null && gov.auditorQualification == null && gov.relatedPartySharePct == null) return;

  const fys = await db.financialYear.findMany({
    where: { companyId },
    select: { id: true, fiscalYear: true, auditor: true, auditorQualification: true, relatedPartyShare: true, sourceRef: true },
    orderBy: [{ year: "desc" }, { fiscalYear: "desc" }],
  });
  if (fys.length === 0) return;

  const latest = fys[0]!;
  const target = gov.fyLabel ? fys.find((f) => f.fiscalYear === gov.fyLabel) : latest;
  if (!target) {
    console.log(
      `[deep-research] governance facts for ${gov.fyLabel} kept in the dossier — no FinancialYear row for that year yet (never written onto a different year)`,
    );
    return;
  }

  const data: Record<string, unknown> = {};
  if (gov.auditor != null && gov.auditor !== target.auditor) data.auditor = gov.auditor;
  if (gov.auditorQualification != null && gov.auditorQualification !== target.auditorQualification) {
    data.auditorQualification = gov.auditorQualification;
  }
  const rpt =
    gov.relatedPartySharePct != null ? Math.round(gov.relatedPartySharePct * 100) / 100 : null;
  if (rpt != null && (target.relatedPartyShare == null || Math.abs(rpt - target.relatedPartyShare) > 0.005)) {
    data.relatedPartyShare = rpt;
  }
  if (Object.keys(data).length === 0) return;

  const stamp = `AI deep-research governance ${research.generatedAt.slice(0, 10)}`;
  const priorRef = (target.sourceRef ?? "").replace(AI_GOV_STAMP_RE, "").trim();
  data.sourceRef = priorRef ? `${priorRef} + ${stamp}` : stamp;
  await db.financialYear.update({ where: { id: target.id }, data });
}

const AI_SSF_STAMP_RE = /\s*\+\s*AI deep-research second-source \d{4}-\d{2}-\d{2}/g;

async function writeSecondSourceFills(
  ticker: string,
  companyId: string,
  research: DeepResearch,
): Promise<void> {
  const ssf = research.secondSourceFills ?? null;
  if (!ssf) return;
  if (ssf.promoterPledgePct == null && ssf.gnpaPct == null && ssf.nnpaPct == null && ssf.clientTopPct == null) return;

  if (!ssf.sourceUrl) {

    await logDeepResearchVerificationBatch([
      {
        entityKind: "deep-research",
        entityKey: `${ticker} | second-source fills`,
        field: "promoterPledgePct/gnpaPct/nnpaPct/clientTopPct",
        verdict: "REJECTED",
        reason:
          "The extraction carried second-source figures but no source URL — the values cannot be attributed and were not written (every AI value carries its source).",
        values: {
          promoterPledgePct: ssf.promoterPledgePct,
          gnpaPct: ssf.gnpaPct,
          nnpaPct: ssf.nnpaPct,
          clientTopPct: ssf.clientTopPct,
          fyLabel: ssf.fyLabel,
        },
      },
    ]);
    return;
  }

  const fys = await db.financialYear.findMany({
    where: { companyId },
    select: { id: true, fiscalYear: true, promoterPledge: true, gnpaPct: true, nnpaPct: true, clientTopPct: true, sourceRef: true },
    orderBy: [{ year: "desc" }, { fiscalYear: "desc" }],
  });
  if (fys.length === 0) return;

  const latest = fys[0]!;
  const target = ssf.fyLabel ? fys.find((f) => f.fiscalYear === ssf.fyLabel) : latest;
  if (!target) {
    console.log(
      `[deep-research] second-source fills for ${ssf.fyLabel} kept in the dossier — no FinancialYear row for that year yet (never written onto a different year)`,
    );
    return;
  }

  const data: Record<string, unknown> = {};
  const written: Array<{ field: "promoterPledge" | "gnpaPct" | "nnpaPct" | "clientTopPct"; value: number }> = [];
  if (ssf.promoterPledgePct != null && target.promoterPledge == null) {
    data.promoterPledge = ssf.promoterPledgePct;
    written.push({ field: "promoterPledge", value: ssf.promoterPledgePct });
  }
  if (ssf.gnpaPct != null && target.gnpaPct == null) {
    data.gnpaPct = ssf.gnpaPct;
    written.push({ field: "gnpaPct", value: ssf.gnpaPct });
  }
  if (ssf.nnpaPct != null && target.nnpaPct == null) {
    data.nnpaPct = ssf.nnpaPct;
    written.push({ field: "nnpaPct", value: ssf.nnpaPct });
  }
  if (ssf.clientTopPct != null && target.clientTopPct == null) {
    data.clientTopPct = ssf.clientTopPct;
    written.push({ field: "clientTopPct", value: ssf.clientTopPct });
  }
  if (Object.keys(data).length === 0) return;

  const stamp = `AI deep-research second-source ${research.generatedAt.slice(0, 10)}`;
  const priorRef = (target.sourceRef ?? "").replace(AI_SSF_STAMP_RE, "").trim();
  data.sourceRef = priorRef ? `${priorRef} + ${stamp}` : stamp;
  await db.financialYear.update({ where: { id: target.id }, data });

  await logDeepResearchVerificationBatch(
    written.map((w) => ({
      entityKind: "deep-research" as const,
      entityKey: `${ticker} | ${target.fiscalYear} | ${w.field}`,
      field: w.field,
      verdict: "UNVERIFIED" as const,
      reason: `Second-source fill from the AI deep-research snippets (single source, in the sanity band, stored value was null); sourceUrl recorded.`,
      values: { value: w.value, fyLabel: target.fiscalYear, sourceUrl: ssf.sourceUrl },
    })),
  );
}

const AI_KMP_STAMP_RE = /\s*\+\s*AI deep-research KMP-pay \d{4}-\d{2}-\d{2}/g;

async function writeKmpPayFacts(
  ticker: string,
  companyId: string,
  research: DeepResearch,
): Promise<void> {
  const pay = research.kmpPay ?? null;
  if (!pay) return;
  if (pay.promoterRemunerationCr == null && pay.kmpTotalPayCr == null) return;

  if (!pay.sourceUrl) {

    await logDeepResearchVerificationBatch([
      {
        entityKind: "deep-research",
        entityKey: `${ticker} | KMP-pay fills`,
        field: "promoterRemunerationCr/kmpTotalPayCr",
        verdict: "REJECTED",
        reason:
          "The extraction carried KMP-pay figures but no source URL — the values cannot be attributed and were not written (every AI value carries its source).",
        values: {
          promoterRemunerationCr: pay.promoterRemunerationCr,
          kmpTotalPayCr: pay.kmpTotalPayCr,
          fyLabel: pay.fyLabel,
        },
      },
    ]);
    return;
  }

  const fys = await db.financialYear.findMany({
    where: { companyId },
    select: { id: true, fiscalYear: true, promoterRemunerationCr: true, kmpTotalPayCr: true, sourceRef: true },
    orderBy: [{ year: "desc" }, { fiscalYear: "desc" }],
  });
  if (fys.length === 0) return;

  const latest = fys[0]!;
  const target = pay.fyLabel ? fys.find((f) => f.fiscalYear === pay.fyLabel) : latest;
  if (!target) {
    console.log(
      `[deep-research] KMP-pay fills for ${pay.fyLabel} kept in the dossier — no FinancialYear row for that year yet (never written onto a different year)`,
    );
    return;
  }

  const data: Record<string, unknown> = {};
  const written: Array<{ field: "promoterRemunerationCr" | "kmpTotalPayCr"; value: number }> = [];
  if (pay.promoterRemunerationCr != null && target.promoterRemunerationCr == null) {
    data.promoterRemunerationCr = pay.promoterRemunerationCr;
    written.push({ field: "promoterRemunerationCr", value: pay.promoterRemunerationCr });
  }
  if (pay.kmpTotalPayCr != null && target.kmpTotalPayCr == null) {
    data.kmpTotalPayCr = pay.kmpTotalPayCr;
    written.push({ field: "kmpTotalPayCr", value: pay.kmpTotalPayCr });
  }
  if (Object.keys(data).length === 0) return;

  const stamp = `AI deep-research KMP-pay ${research.generatedAt.slice(0, 10)}`;
  const priorRef = (target.sourceRef ?? "").replace(AI_KMP_STAMP_RE, "").trim();
  data.sourceRef = priorRef ? `${priorRef} + ${stamp}` : stamp;
  await db.financialYear.update({ where: { id: target.id }, data });

  await logDeepResearchVerificationBatch(
    written.map((w) => ({
      entityKind: "deep-research" as const,
      entityKey: `${ticker} | ${target.fiscalYear} | ${w.field}`,
      field: w.field,
      verdict: "UNVERIFIED" as const,
      reason: `KMP-pay fill from the AI deep-research AR snippets (single source, in the sanity band, stored value was null); sourceUrl recorded.`,
      values: { value: w.value, fyLabel: target.fiscalYear, sourceUrl: pay.sourceUrl },
    })),
  );
}

interface DeepResearchVerificationEntry {
  entityKind: "lender-metric" | "deep-research";
  entityKey: string;
  field?: string | null;
  verdict: "REJECTED" | "UNVERIFIED";
  reason: string;
  values?: Record<string, unknown> | null;
}

async function logDeepResearchVerificationBatch(entries: DeepResearchVerificationEntry[]): Promise<void> {

  await logVerificationBatchForKind("deep-research", entries, "deep-research");
}

function secondSourceRejectEntries(ticker: string, rejects: SecondSourceReject[]): DeepResearchVerificationEntry[] {
  return rejects.map((r) => ({
    entityKind: "deep-research" as const,
    entityKey: `${ticker} | ${r.field}`,
    field: r.field,
    verdict: "REJECTED" as const,
    reason: r.reason,
    values: { value: r.value, band: r.band },
  }));
}

const TRANSCRIPT_SEARCH_RECENCY_DAYS = 180;

function transcriptSearchQuery(companyName: string, quarterLabel: string): string {
  return `${companyName} earnings call transcript highlights ${quarterLabel}`;
}

function lenderSearchQueryDeep(companyName: string, quarterLabel: string, isInsurer: boolean): string {
  return isInsurer
    ? `${companyName} embedded value VNB margin solvency`
    : `${companyName} ${quarterLabel} results NIM CASA CRAR`;
}

async function llmExtractTranscript(
  companyName: string,
  quarterLabel: string,
  hits: SearchHit[],
): Promise<Record<string, unknown> | null> {
  if (hits.length === 0) return null;
  const payload = JSON.stringify(
    hits.slice(0, 8).map((h) => ({
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, 260),
      url: h.url ?? "",
    })),
  );
  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract earnings-call transcript highlights for Indian listed companies from search-result headlines and snippets. " +
            "Use ONLY the provided text — never invent facts, numbers or dates. When something is not stated, return null for it — NEVER guess. " +
            'Respond with STRICT JSON only, no markdown fences: {"quarterLabel": string|null, "transcriptSummary": string|null, "transcriptTone": string|null, "toneEvidence": string|null, "nextResultsDate": string|null, "sourceUrl": string|null}.',
        },
        {
          role: "user",
          content:
            `Company: ${companyName}\nLatest expected quarter: ${quarterLabel}\nSearch results (JSON):\n${payload}\n\n` +
            "Extract from the LATEST earnings-call transcript coverage in these results:\n" +
            "transcriptSummary — the 3-5 key points management made on the call, as ONE compact line of at most 280 characters; null when the snippets carry no call highlights.\n" +
            "transcriptTone — positive | neutral | negative (management's overall tone in the call); null when not assessable from the snippets.\n" +
            "toneEvidence — the short phrase from the call that drove the tone; null when transcriptTone is null.\n" +
            'nextResultsDate — the date the company STATED for its NEXT quarterly results or board meeting to approve results, as YYYY-MM-DD; ONLY when a snippet states it, else null.\n' +
            "quarterLabel — the quarter the call discussed (e.g. \"Q1 FY27\"); null when unclear.\n" +
            "sourceUrl — the URL of the result the highlights were read from (prefer one that actually carries them).\n" +
            "Anything the snippets do not state → null. Never invent a date.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (!objMatch) return null;
    const parsed = JSON.parse(objMatch[0]) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (err) {
    console.error("[deep-research] transcript extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

async function upsertEarningsDate(ticker: string, expectedDate: Date): Promise<void> {
  try {
    const existing = await db.earningsDate.findFirst({
      where: { ticker, expectedDate, source: "ai-research" },
      select: { id: true },
    });
    if (existing) return;
    await db.earningsDate.create({
      data: { ticker, expectedDate, quarterLabel: null, confirmed: false, source: "ai-research" },
    });
  } catch (err) {
    console.warn(`[deep-research] EarningsDate upsert failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

async function writeTranscriptFacts(ticker: string, block: TranscriptExtraction): Promise<void> {
  try {
    const company = await db.company.findUnique({
      where: { ticker },
      select: { transcriptSummary: true, transcriptTone: true, nextResultsDate: true },
    });
    if (!company) return;

    const data: Record<string, unknown> = {};
    const asOf = new Date().toISOString().slice(0, 10);
    if (block.transcriptSummary != null) {
      const summaryText =
        `AI deep-research ${asOf}${block.quarterLabel ? ` (${block.quarterLabel} call)` : ""}: ` +
        `${block.transcriptSummary.replace(/\]/g, "")}`.slice(0, 400);
      if (summaryText !== (company.transcriptSummary ?? null)) data.transcriptSummary = summaryText;
    }

    if (block.transcriptTone != null && block.transcriptTone !== (company.transcriptTone ?? null)) {
      data.transcriptTone = block.transcriptTone;
    }
    if (block.nextResultsDate != null) {
      const d = new Date(`${block.nextResultsDate}T00:00:00Z`);
      if (!company.nextResultsDate || company.nextResultsDate.getTime() !== d.getTime()) {
        data.nextResultsDate = d;
      }
    }
    if (Object.keys(data).length > 0) {
      await db.company.update({ where: { ticker }, data });
    }
    if (block.nextResultsDate != null) {
      await upsertEarningsDate(ticker, new Date(`${block.nextResultsDate}T00:00:00Z`));
    }
  } catch (err) {
    console.warn(`[deep-research] transcript write-back failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

const lenderRejectEntriesDeep = (
  ticker: string,
  rejects: LenderMetricReject[],
): DeepResearchVerificationEntry[] => lenderMetricRejectEntries(ticker, rejects) as DeepResearchVerificationEntry[];

export async function runDeepResearchExtensions(ticker: string, companyName: string): Promise<void> {
  const t = ticker.trim().toUpperCase();
  if (!t) return;
  let isFinancial = false;
  let industry = "";
  let name = companyName.trim() || t;
  try {
    const company = await db.company.findUnique({
      where: { ticker: t },
      select: { name: true, companyType: true, industry: true },
    });
    if (company?.name) name = company.name;
    industry = company?.industry ?? "";

    isFinancial = company?.companyType === "financial";
  } catch {
  }

  name = name.replace(/\s*\(.*\)\s*/g, " ").trim() || t;

  try {
    const quarter = latestAnnouncedQuarterLabel();
    const hits = await webSearch(transcriptSearchQuery(name, quarter), 8, TRANSCRIPT_SEARCH_RECENCY_DAYS);
    if (hits.length === 0) {
      console.log(`[deep-research] ${t}: transcript lane found no coverage — nothing extracted (honest skip)`);
    } else {
      const extracted = await llmExtractTranscript(name, quarter, hits);
      const block = extracted ? normalizeTranscriptBlock(extracted) : null;
      if (block) {
        await writeTranscriptFacts(t, block);
        console.log(
          `[deep-research] ${t}: transcript lane — summary ${block.transcriptSummary ? "captured" : "not stated"}, ` +
            `tone ${block.transcriptTone ?? "not stated"}, next results ${block.nextResultsDate ?? "not stated"}`,
        );
      } else {
        console.log(`[deep-research] ${t}: transcript lane — nothing stated in the coverage (honest skip)`);
      }
    }
  } catch (err) {
    console.warn(`[deep-research] ${t}: transcript lane failed (non-fatal):`, (err as Error).message?.slice(0, 120));
  }

  if (!isFinancial) return;
  try {

    const hay = `${industry} ${name}`.toLowerCase();
    const isInsurer = /insurance|assurance/.test(hay);
    const quarter = latestAnnouncedQuarterLabel();
    const hits = await webSearch(lenderSearchQueryDeep(name, quarter, isInsurer), 8, LENDER_SEARCH_RECENCY_DAYS);
    if (hits.length === 0) {
      console.log(`[deep-research] ${t}: lender lane found no coverage — nothing extracted (honest skip)`);
      return;
    }
    const extracted = await llmExtractLenderMetrics(name, hits, "[deep-research]");
    if (!extracted) {
      console.log(`[deep-research] ${t}: lender lane — LLM extraction failed (see server log)`);
      return;
    }

    const { metrics, rejects } = applyLenderSanity(extracted as unknown as Record<string, unknown>);
    if (!metrics.quarterLabel) {

      await logDeepResearchVerificationBatch([
        {
          entityKind: "lender-metric",
          entityKey: `${t} | (no quarter label)`,
          verdict: "REJECTED",
          reason:
            "The deep-research lender extraction carried no quarter label — a snapshot is identified by (ticker, quarter); nothing was written.",
          values: { sourceUrl: metrics.sourceUrl, rejectedMetrics: rejects.length },
        },
        ...lenderRejectEntriesDeep(t, rejects),
      ]);
      return;
    }
    const hasValue = LENDER_METRIC_FIELDS.some((f) => metrics[f] != null);
    if (!hasValue) {
      console.log(`[deep-research] ${t}: lender lane — nothing disclosed in this coverage (metrics not stated stay null)`);
      if (rejects.length > 0) await logDeepResearchVerificationBatch(lenderRejectEntriesDeep(t, rejects));
      return;
    }

    const stored = await db.lenderMetricSnapshot.findUnique({
      where: { ticker_quarterLabel: { ticker: t, quarterLabel: metrics.quarterLabel } },
    });
    const merged = mergeLenderSnapshot(stored, { ...metrics, quarterLabel: metrics.quarterLabel });
    await db.lenderMetricSnapshot.upsert({
      where: { ticker_quarterLabel: { ticker: t, quarterLabel: metrics.quarterLabel } },
      create: { ticker: t, ...merged, capturedAt: new Date() },
      update: { ...merged, capturedAt: new Date() },
    });
    await logDeepResearchVerificationBatch([
      ...lenderRejectEntriesDeep(t, rejects),
      {
        entityKind: "lender-metric",
        entityKey: `${t} | ${metrics.quarterLabel}`,
        verdict: "UNVERIFIED",
        reason: `AI-extracted by the deep-research lender lane from quarterly results coverage (attributed to the search-result set, not a single named source; sanity bands passed for every written metric); ${rejects.length} out-of-band value(s) rejected and NOT written.`,
        values: {
          quarterLabel: metrics.quarterLabel,
          sourceUrl: metrics.sourceUrl,
          written: LENDER_METRIC_FIELDS.filter((f) => merged[f] != null).length,
          rejected: rejects.length,
        },
      },
    ]);
    const filled = LENDER_METRIC_FIELDS.filter((f) => merged[f] != null).length;
    console.log(
      `[deep-research] ${t}: lender lane — ${metrics.quarterLabel}: ${filled} metric(s) captured` +
        `${rejects.length ? `, ${rejects.length} rejected by sanity bands` : ""}`,
    );
  } catch (err) {
    console.warn(`[deep-research] ${t}: lender lane failed (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

async function persistDeltaRow(ticker: string, companyName: string, merged: DeepResearch): Promise<void> {
  try {
    const urls = merged.sources.map((s) => s.url).filter((u) => typeof u === "string" && u.length > 0);
    const payload: DeepResearch = { ...merged, refresh: undefined };
    const now = new Date();
    await db.deepResearchRow.update({
      where: { ticker },
      data: {
        companyName,
        researchJson: JSON.stringify(payload),
        sourceUrls: JSON.stringify(urls),
        generatedAt: new Date(merged.generatedAt),
        refreshedAt: now,
        lastDeltaAt: now,
        deltaCount: { increment: 1 },
      },
    });
  } catch (err) {
    console.warn(`[deep-research] delta persist failed for ${ticker} (non-fatal):`, (err as Error).message?.slice(0, 120));
  }
}

async function runFullFlow(t: string, q: string): Promise<DeepResearch> {
  const fy = latestFyLabel();

  const { searchValuepickr } = await import("./valuepickr");
  const vpThreads = await searchValuepickr(q, 5).catch(() => []);
  let queries = [...deepResearchQueries(q, fy), ...rotatingAngles(q)];
  if (vpThreads.length >= 3) {
    const before = queries.length;
    queries = queries.filter((x) => !x.includes("forum.valuepickr.com"));
    if (queries.length < before) {
      console.log(`[deep-research] live ValuePickr leg covered the community angle (${vpThreads.length} threads) — site:-scoped search skipped (missing-only cascade)`);
    }
  }
  const { sources, seenUrls, allHits } = await runSixSearches(queries);

  for (const th of vpThreads) {
    if (seenUrls.has(th.url)) continue;
    seenUrls.add(th.url);
    sources.unshift({ title: th.title.slice(0, 200), url: th.url });
    allHits.unshift({
      url: th.url,
      name: th.title,
      snippet: th.blurb ?? "",
      host_name: "forum.valuepickr.com",
      date: th.createdAt ?? "",
    });
  }

  if (!sources.length) {
    throw new DeepResearchSearchEmptyError(
      "web search returned no results (possibly rate-limited) — no sources to analyse",
    );
  }

  const ctx = buildCtx(q, sources, allHits);

  let parsed: ParsedSynthesis | null = null;
  try {
    parsed = await synthesizeStrictJson(q, fy, ctx, false);
  } catch (err) {
    console.error("[deep-research] LLM synthesis failed:", (err as Error).message?.slice(0, 160));

    throw new DeepResearchLlmFailedError(
      degrade(t, q, "LLM synthesis failed — sources listed without analysis (retry may succeed).", sources),
    );
  }

  if (!parsed) {

    throw new DeepResearchLlmFailedError(
      degrade(t, q, "LLM returned unparseable output — sources listed without analysis.", sources),
    );
  }

  const quotes = validateQuotes(Array.isArray(parsed.quotes) ? parsed.quotes : [], seenUrls, allHits);
  const moat = typeof parsed.moat === "string" && parsed.moat.trim() ? parsed.moat.trim().slice(0, 1500) : null;
  const outlook =
    typeof parsed.outlook === "string" && parsed.outlook.trim() ? parsed.outlook.trim().slice(0, 1500) : null;

  const governance = normalizeGovernance(parsed.governance);
  const moatAssessment = normalizeMoatAssessment(parsed.moatScore, parsed.moatScoreRationale);
  const guidance = normalizeGuidance(parsed.guidance);
  const auditorChange = normalizeAuditorChange(parsed.auditorChange);
  const secondSource = normalizeSecondSourceFills(parsed.secondSourceFills);
  if (secondSource && secondSource.rejects.length > 0) {
    await logDeepResearchVerificationBatch(secondSourceRejectEntries(t, secondSource.rejects));
  }

  return {
    ticker: t,
    companyName: q,
    generatedAt: new Date().toISOString(),
    degraded: null,
    moat,
    risks: cleanList(parsed.risks, 5),
    outlook,
    growthDrivers: cleanList(parsed.growthDrivers, 6),
    quotes,
    sources,
    confidence: normalizeConfidence(parsed.confidence),
    governance,
    moatScore: moatAssessment?.score ?? null,
    moatScoreRationale: moatAssessment?.rationale ?? null,
    guidance,
    auditorChange,
    secondSourceFills: secondSource?.fills ?? null,
    kmpPay: normalizeKmpPay(parsed.kmpPay)?.pay ?? null,
  } satisfies DeepResearch;
}

async function runIncrementalRefresh(t: string, q: string, persisted: PersistedResearch): Promise<DeepResearch> {
  const fy = latestFyLabel();

  const { sources, seenUrls, allHits } = await runSixSearches([...deepResearchQueries(q, fy), ...rotatingAngles(q)], 10);

  if (!sources.length) {

    throw new DeepResearchSearchEmptyError(
      "incremental web search returned no results (possibly rate-limited)",
    );
  }

  const newSources = sources.filter((s) => !persisted.sourceUrls.has(s.url));

  if (newSources.length === 0) {

    console.log(
      `[deep-research] ${t}: no new sources (${sources.length} recent seen) — 0 LLM tokens, persisted dossier returned`,
    );
    await markNoChange(t);

    void writeBackToCompany(t, persisted.research);
    return {
      ...persisted.research,
      refresh: { mode: "no-change", newSources: 0, deltaApplied: false },
    };
  }

  const ctx = buildCtx(q, newSources, allHits);

  let parsed: ParsedSynthesis | null = null;
  try {
    parsed = await synthesizeStrictJson(q, fy, ctx, true);
  } catch (err) {
    console.error("[deep-research] incremental LLM synthesis failed:", (err as Error).message?.slice(0, 160));
  }

  if (!parsed) {

    const degraded = mergeDeepResearchDelta(
      liteOf(persisted.research),
      { moat: null, risks: [], outlook: null, growthDrivers: [], quotes: [], sources: newSources },
      new Date().toISOString(),
    );
    return {
      ...persisted.research,
      degraded: `Incremental refresh: LLM synthesis failed — ${newSources.length} new sources listed without analysis (retry may succeed).`,
      sources: degraded.sources,
      refresh: { mode: "cached", newSources: newSources.length, deltaApplied: false },
    };
  }

  const quotes = validateQuotes(Array.isArray(parsed.quotes) ? parsed.quotes : [], seenUrls, allHits);
  const moat = typeof parsed.moat === "string" && parsed.moat.trim() ? parsed.moat.trim().slice(0, 1500) : null;
  const outlook =
    typeof parsed.outlook === "string" && parsed.outlook.trim() ? parsed.outlook.trim().slice(0, 1500) : null;

  const freshMoat = normalizeMoatAssessment(parsed.moatScore, parsed.moatScoreRationale);
  const governance = normalizeGovernance(parsed.governance) ?? persisted.research.governance ?? null;
  const moatScore = freshMoat?.score ?? persisted.research.moatScore ?? null;
  const moatScoreRationale = freshMoat?.rationale ?? persisted.research.moatScoreRationale ?? null;
  const guidance = normalizeGuidance(parsed.guidance) ?? persisted.research.guidance ?? null;
  const auditorChange = normalizeAuditorChange(parsed.auditorChange) ?? persisted.research.auditorChange ?? null;
  const freshSecondSource = normalizeSecondSourceFills(parsed.secondSourceFills);
  if (freshSecondSource && freshSecondSource.rejects.length > 0) {
    await logDeepResearchVerificationBatch(secondSourceRejectEntries(t, freshSecondSource.rejects));
  }
  const secondSourceFills = freshSecondSource?.fills ?? persisted.research.secondSourceFills ?? null;

  const nowIso = new Date().toISOString();
  const merged = mergeDeepResearchDelta(
    liteOf(persisted.research),
    {
      moat,
      risks: cleanList(parsed.risks, 5),
      outlook,
      growthDrivers: cleanList(parsed.growthDrivers, 6),
      quotes,
      sources: newSources,
    },
    nowIso,
  );

  const result: DeepResearch = {
    ticker: t,
    companyName: q,
    generatedAt: nowIso,
    degraded: null,
    moat: merged.moat,
    risks: merged.risks,
    outlook: merged.outlook,
    growthDrivers: merged.growthDrivers,
    quotes: merged.quotes,
    sources: merged.sources,

    confidence: normalizeConfidence(persisted.research.confidence),
    governance,
    moatScore,
    moatScoreRationale,
    guidance,
    auditorChange,
    secondSourceFills,
    kmpPay: normalizeKmpPay(parsed.kmpPay)?.pay ?? persisted.research.kmpPay ?? null,
    refresh: { mode: "delta", newSources: newSources.length, deltaApplied: true },
  };

  await persistDeltaRow(t, q, result);

  void writeBackToCompany(t, result);

  void recordStockResearchSources({
    ticker: t,
    companyName: q,
    sourceUrls: result.sources.map((s) => s.url),
    deepDossierServed: true,
    newsServed: result.sources.length > 0,
  });

  if (!process.env.SKIP_DEEP_RESEARCH_EXTENSIONS) await runDeepResearchExtensions(t, q);
  return result;
}

function liteOf(r: DeepResearch): DeepResearchLite {
  return {
    moat: r.moat,
    risks: Array.isArray(r.risks) ? r.risks : [],
    outlook: r.outlook,
    growthDrivers: Array.isArray(r.growthDrivers) ? r.growthDrivers : [],
    quotes: Array.isArray(r.quotes) ? r.quotes : [],
    sources: Array.isArray(r.sources) ? r.sources : [],
  };
}

export interface CachedDeepResearch {
  status: "hit" | "miss";
  research: DeepResearch | null;
  ageDays: number | null;
  cacheLayer: "memory" | "persisted" | null;
}

export async function getDeepResearchCached(ticker: string): Promise<CachedDeepResearch> {
  const t = ticker.trim().toUpperCase();
  try {
    const mem = cacheGet<DeepResearch>(`deep-research:${t}`);
    if (mem && !mem.stale) {
      return { status: "hit", research: mem.value, ageDays: null, cacheLayer: "memory" };
    }
    const persisted = await loadPersistedRow(t);
    if (persisted) {
      const ageMs = Date.now() - persisted.refreshedAtMs;
      return {
        status: "hit",
        research: {
          ...persisted.research,
          refresh: { mode: "cached", newSources: 0, deltaApplied: false },
        },
        ageDays: Number.isFinite(ageMs) && ageMs >= 0 ? Math.floor(ageMs / 86_400_000) : null,
        cacheLayer: "persisted",
      };
    }
  } catch {
  }
  return { status: "miss", research: null, ageDays: null, cacheLayer: null };
}

export async function getDeepResearch(ticker: string): Promise<DeepResearch> {
  const t = ticker.trim().toUpperCase();
  let companyName = t;
  try {
    const company = await db.company.findUnique({ where: { ticker: t }, select: { name: true } });
    if (company?.name) companyName = company.name;
  } catch (err) {
    console.debug("deep-research company skip:", err);
  }
  const q = companyName.replace(/\s*\(.*\)\s*/g, " ").trim() || t;

  try {

    const mem = cacheGet<DeepResearch>(`deep-research:${t}`);
    if (mem && !mem.stale) return mem.value;

    const persisted = await loadPersistedRow(t);
    if (persisted) {
      const ageMs = Date.now() - persisted.refreshedAtMs;
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < DEEP_TTL_MS) {

        const result: DeepResearch = {
          ...persisted.research,
          refresh: { mode: "cached", newSources: 0, deltaApplied: false },
        };

        cacheSet(`deep-research:${t}`, result, Math.max(DEEP_TTL_MS - ageMs, 60_000));
        return result;
      }

      try {
        const plan = await getStockFetchPlan(t);
        const gateSkip =
          plan.skipEntirely ||
          (!plan.targetFields.includes("deepDossier") && !plan.targetFields.includes("news"));
        if (gateSkip) {
          const reason = plan.skipEntirely
            ? (plan.reasons[0] ?? "all fields fresh (R1)")
            : `dossier + news layers fresh-owned (targets: ${plan.targetFields.join(", ") || "none"})`;
          console.log(`[deep-research] ${t}: source-registry skip — ${reason}`);
          await markNoChange(t);
          return {
            ...persisted.research,
            refresh: { mode: "no-change", newSources: 0, deltaApplied: false },
          };
        }
      } catch {
      }

      cacheDelete(`deep-research:${t}`);
      try {
        const { value } = await cached(`deep-research:${t}`, DEEP_TTL_MS, () =>
          runIncrementalRefresh(t, q, persisted),
        );
        return value;
      } catch (err) {
        if (isAiNotConfigured(err)) throw err;

        logFetchFailure(`[deep-research] incremental refresh failed for ${t}`, (err as Error).message);
        return {
          ...persisted.research,
          degraded: `Incremental refresh failed — showing the research saved ${
            persisted.research.generatedAt.slice(0, 10)
          } (${(err as Error).message ?? "unknown error"}).`,
          refresh: { mode: "cached", newSources: 0, deltaApplied: false },
        };
      }
    }

    const { value } = await cached(`deep-research:${t}`, DEEP_TTL_MS, async () => {
      const full = await runFullFlow(t, q);

      if (full.degraded == null && full.sources.length > 0) {
        void persistFullRow(t, q, full);

        void writeBackToCompany(t, full);

        void recordStockResearchSources({
          ticker: t,
          companyName: q,
          sourceUrls: full.sources.map((s) => s.url),
          deepDossierServed: true,
          newsServed: true,
        });

        if (!process.env.SKIP_DEEP_RESEARCH_EXTENSIONS) await runDeepResearchExtensions(t, q);
      }
      const refresh: DeepResearchRefresh = { mode: "full", newSources: full.sources.length, deltaApplied: false };
      return { ...full, refresh };
    });
    return value;
  } catch (err) {
    if (err instanceof DeepResearchLlmFailedError) {

      return err.shell;
    }
    if (err instanceof DeepResearchSearchEmptyError) {
      return degrade(t, companyName, `No sources found for ${q}: ${err.message}`, []);
    }
    if (isAiNotConfigured(err)) {
      return degrade(t, companyName, ZAI_NOT_CONFIGURED_NOTE, []);
    }
    logFetchFailure(`[deep-research] failed for ${t}`, (err as Error).message);
    return degrade(t, companyName, `Deep research unavailable for ${q} (${(err as Error).message ?? "unknown error"}).`, []);
  }
}

class DeepResearchSearchEmptyError extends Error {}

class DeepResearchLlmFailedError extends Error {
  constructor(readonly shell: DeepResearch) {
    super(shell.degraded ?? "LLM synthesis failed");
  }
}
