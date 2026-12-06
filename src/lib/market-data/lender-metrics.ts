import { db } from "@/lib/db";
import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";

import { logVerificationBatch, pruneVerificationLogs, type VerificationEntry } from "@/lib/market-data/verification-service";
import type { LenderCtx } from "@/lib/engine/rules/facts";

export const LENDER_SANITY_BANDS: Record<string, { min: number; max: number; label: string }> = {
  nimPct: { min: 0.5, max: 12, label: "NIM %" },
  casaPct: { min: 15, max: 75, label: "CASA %" },
  crarPct: { min: 8, max: 30, label: "CRAR %" },
  provisionCoveragePct: { min: 20, max: 100, label: "Provision coverage %" },
  costOfFundsPct: { min: 0.5, max: 12, label: "Cost of funds %" },
  creditCostPct: { min: 0.05, max: 6, label: "Credit cost %" },
  combinedRatioPct: { min: 50, max: 160, label: "Combined ratio %" },
  solvencyRatioPct: { min: 100, max: 400, label: "Solvency ratio %" },
  vnbMarginPct: { min: 1, max: 60, label: "VNB margin %" },
  loanBookCr: { min: 0, max: Number.POSITIVE_INFINITY, label: "Loan book ₹ cr" },
  aumCr: { min: 0, max: Number.POSITIVE_INFINITY, label: "AUM ₹ cr" },
  depositCr: { min: 0, max: Number.POSITIVE_INFINITY, label: "Deposits ₹ cr" },
  embeddedValueCr: { min: 0, max: Number.POSITIVE_INFINITY, label: "Embedded value ₹ cr" },
};

export const LENDER_METRIC_FIELDS = [
  "nimPct",
  "casaPct",
  "crarPct",
  "provisionCoveragePct",
  "costOfFundsPct",
  "creditCostPct",
  "loanBookCr",
  "aumCr",
  "depositCr",
  "embeddedValueCr",
  "vnbMarginPct",
  "combinedRatioPct",
  "solvencyRatioPct",
] as const;

export type LenderMetricField = (typeof LENDER_METRIC_FIELDS)[number];

export interface ExtractedLenderMetrics {
  quarterLabel: string | null;
  nimPct: number | null;
  casaPct: number | null;
  crarPct: number | null;
  provisionCoveragePct: number | null;
  costOfFundsPct: number | null;
  creditCostPct: number | null;
  loanBookCr: number | null;
  aumCr: number | null;
  depositCr: number | null;
  embeddedValueCr: number | null;
  vnbMarginPct: number | null;
  combinedRatioPct: number | null;
  solvencyRatioPct: number | null;
  sourceUrl: string | null;
}

export interface LenderMetricReject {
  field: string;
  value: number;
  band: string;
  reason: string;
}

export interface LenderSanityResult {
  metrics: ExtractedLenderMetrics;
  rejects: LenderMetricReject[];
}

function finiteNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function applyLenderSanity(raw: Partial<Record<keyof ExtractedLenderMetrics, unknown>>): LenderSanityResult {
  const metrics: ExtractedLenderMetrics = {
    quarterLabel: typeof raw.quarterLabel === "string" && raw.quarterLabel.trim() ? raw.quarterLabel.trim().slice(0, 40) : null,
    nimPct: null,
    casaPct: null,
    crarPct: null,
    provisionCoveragePct: null,
    costOfFundsPct: null,
    creditCostPct: null,
    loanBookCr: null,
    aumCr: null,
    depositCr: null,
    embeddedValueCr: null,
    vnbMarginPct: null,
    combinedRatioPct: null,
    solvencyRatioPct: null,
    sourceUrl: typeof raw.sourceUrl === "string" && /^https?:\/\//i.test(raw.sourceUrl) ? raw.sourceUrl.trim().slice(0, 500) : null,
  };
  const rejects: LenderMetricReject[] = [];
  for (const field of LENDER_METRIC_FIELDS) {
    const v = finiteNumber(raw[field]);
    if (v === null) continue;
    const band = LENDER_SANITY_BANDS[field];
    const bandText =
      band.max === Number.POSITIVE_INFINITY ? `${band.label} band > ${band.min}` : `${band.label} band ${band.min}–${band.max}`;
    if (v >= band.min && v <= band.max) {
      (metrics as unknown as Record<string, number | null>)[field] = v;
    } else {
      rejects.push({
        field,
        value: v,
        band: bandText,
        reason: `${bandText} — the extracted ${v} is outside it (likely a unit/hallucination error); rejected, not written`,
      });
    }
  }
  return { metrics, rejects };
}

export function parseLenderMetricsAnswer(raw: string): Partial<Record<keyof ExtractedLenderMetrics, unknown>> | null {
  if (!raw) return null;
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  try {
    const parsed = JSON.parse(objMatch[0]) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

export function parseQuarterLabel(label: string | null | undefined): { month: number; year: number } | null {
  if (!label) return null;
  const s = label.toLowerCase().replace(/\s+/g, " ").trim();

  const q = s.match(/q\s*([1-4])\s*(?:fy\s*)?(\d{2,4})/);
  if (q) {
    const quarter = Number(q[1]);
    const fyEndYear = q[2].length === 2 ? 2000 + Number(q[2]) : Number(q[2]);

    const month = quarter === 4 ? 3 : quarter * 3 + 3;
    const year = month <= 3 ? fyEndYear : fyEndYear - 1;
    return { month, year };
  }

  const m = s.match(/([a-z]{3,9})\s*(?:\d{1,2},?\s*)?(\d{4})/);
  if (m) {
    const mon = MONTHS[m[1]];
    if (mon) return { month: mon, year: Number(m[2]) };
  }
  return null;
}

export function quarterGapYears(
  latest: { month: number; year: number } | null,
  prev: { month: number; year: number } | null,
): number | null {
  if (!latest || !prev) return null;
  const months = (latest.year * 12 + latest.month) - (prev.year * 12 + prev.month);
  if (months <= 0) return null;
  return months / 12;
}

export interface StoredLenderSnapshot {
  quarterLabel: string;
  nimPct: number | null;
  casaPct: number | null;
  crarPct: number | null;
  provisionCoveragePct: number | null;
  costOfFundsPct: number | null;
  creditCostPct: number | null;
  loanBookCr: number | null;
  aumCr: number | null;
  depositCr: number | null;
  embeddedValueCr: number | null;
  vnbMarginPct: number | null;
  combinedRatioPct: number | null;
  solvencyRatioPct: number | null;
  sourceUrl: string | null;
}

export function mergeLenderSnapshot(
  stored: StoredLenderSnapshot | null,
  fresh: ExtractedLenderMetrics & { quarterLabel: string },
): StoredLenderSnapshot {
  const base = (): StoredLenderSnapshot => ({
    quarterLabel: fresh.quarterLabel,
    sourceUrl: fresh.sourceUrl,
    nimPct: fresh.nimPct,
    casaPct: fresh.casaPct,
    crarPct: fresh.crarPct,
    provisionCoveragePct: fresh.provisionCoveragePct,
    costOfFundsPct: fresh.costOfFundsPct,
    creditCostPct: fresh.creditCostPct,
    loanBookCr: fresh.loanBookCr,
    aumCr: fresh.aumCr,
    depositCr: fresh.depositCr,
    embeddedValueCr: fresh.embeddedValueCr,
    vnbMarginPct: fresh.vnbMarginPct,
    combinedRatioPct: fresh.combinedRatioPct,
    solvencyRatioPct: fresh.solvencyRatioPct,
  });
  if (!stored) {

    return base();
  }

  const merged = base();
  for (const field of LENDER_METRIC_FIELDS) {
    if (merged[field] == null) merged[field] = stored[field];
  }
  merged.sourceUrl = fresh.sourceUrl ?? stored.sourceUrl;
  return merged;
}

const SWEEP_COMPANY_DELAY_MS = 600;

export const LENDER_SEARCH_RECENCY_DAYS = 120;

export const SWEEP_WAVE_SIZE = 25;

const SNAPSHOT_FRESH_DAYS = 30;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[lender-sweep]", propagateNotConfigured: false });

function lenderSearchQuery(companyName: string): string {
  return `${companyName} quarterly results NIM CASA CRAR GNPA credit cost`;
}

export async function llmExtractLenderMetrics(
  companyName: string,
  hits: SearchHit[],
  logTag = "[lender-sweep]",
): Promise<Partial<Record<keyof ExtractedLenderMetrics, unknown>> | null> {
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
            "You extract the LATEST quarterly results metrics of Indian banks, NBFCs and insurers from search-result headlines and snippets. " +
            "Use ONLY the provided text — never invent numbers. When a metric is not stated, return null for it — NEVER guess, never compute, never return 0 for an absent value. " +
            'Respond with STRICT JSON only, no markdown fences: {"quarterLabel": string|null, "nimPct": number|null, "casaPct": number|null, "crarPct": number|null, "provisionCoveragePct": number|null, "costOfFundsPct": number|null, "creditCostPct": number|null, "loanBookCr": number|null, "aumCr": number|null, "depositCr": number|null, "embeddedValueCr": number|null, "vnbMarginPct": number|null, "combinedRatioPct": number|null, "solvencyRatioPct": number|null, "sourceUrl": string|null}.',
        },
        {
          role: "user",
          content:
            `Company: ${companyName}\nSearch results (JSON):\n${payload}\n\n` +
            "Extract the LATEST QUARTER's metrics as stated in these results:\n" +
            'quarterLabel — the quarter the numbers belong to, as written (e.g. "Q2 FY27", "Jun 2026"); null when the results do not say.\n' +
            "nimPct — net interest margin % (banks/NBFCs). casaPct — CASA ratio % (banks). crarPct — capital adequacy (CRAR) %. provisionCoveragePct — provision coverage ratio %.\n" +
            "costOfFundsPct — cost of funds %. creditCostPct — credit cost % (provisions ÷ advances). loanBookCr — gross advances / loan book in ₹ CRORE. aumCr — AUM in ₹ CRORE (NBFCs/AMCs).\n" +
            "depositCr — total deposits in ₹ CRORE (banks). embeddedValueCr — embedded value in ₹ CRORE (life insurers). vnbMarginPct — value of new business margin % (life insurers).\n" +
            "combinedRatioPct — combined ratio % (general insurers only). solvencyRatioPct — solvency ratio in % (insurers; e.g. solvency 2.1x → 210).\n" +
            "sourceUrl — the URL of the result the numbers were read from (prefer one that actually carries the figures).\n" +
            "Unit conversions when the text states them: ₹ lakh crore → ×100,000 cr; ₹ trillion → ×100,000 cr; ₹ billion → ×100 cr; solvency expressed as a multiple (e.g. 1.9x) → ×100 into %.\n" +
            "Metrics the text does not state → null. Numbers only as numbers, never strings.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    return parseLenderMetricsAnswer(raw);
  } catch (err) {
    console.error(`${logTag} LLM extraction failed:`, (err as Error).message?.slice(0, 120));
    return null;
  }
}

export interface LenderMetricFetchResult {
  ticker: string;
  ok: boolean;

  written: number;

  rejected: number;
  note?: string;
}

export function lenderMetricRejectEntries(ticker: string, rejects: LenderMetricReject[]): VerificationEntry[] {
  return rejects.map((r) => ({
    entityKind: "lender-metric" as const,
    entityKey: `${ticker} | ${r.field}`,
    field: r.field,
    verdict: "REJECTED" as const,
    reason: r.reason,
    values: { value: r.value, band: r.band },
  }));
}

export async function fetchLenderMetrics(ticker: string): Promise<LenderMetricFetchResult> {
  const t = ticker.trim().toUpperCase();
  if (!t) return { ticker: t, ok: false, written: 0, rejected: 0, note: "no ticker supplied" };
  try {
    const company = await db.company.findUnique({ where: { ticker: t }, select: { ticker: true, name: true } });
    if (!company) {
      return { ticker: t, ok: false, written: 0, rejected: 0, note: `unknown ticker ${t} — not in the universe` };
    }
    const hits = await webSearch(lenderSearchQuery(company.name), 8, LENDER_SEARCH_RECENCY_DAYS);
    if (hits.length === 0) {
      return { ticker: t, ok: false, written: 0, rejected: 0, note: "web search returned no results (AI key missing or nothing indexed)" };
    }
    const extracted = await llmExtractLenderMetrics(company.name, hits);
    if (!extracted) {
      return { ticker: t, ok: false, written: 0, rejected: 0, note: "LLM extraction failed (see server log)" };
    }
    const { metrics, rejects } = applyLenderSanity(extracted as unknown as Record<string, unknown>);
    metrics.sourceUrl = metrics.sourceUrl ?? (hits[0]?.url || null);
    if (!metrics.quarterLabel) {

      await logVerificationBatch([
        {
          entityKind: "lender-metric",
          entityKey: `${t} | (no quarter label)`,
          verdict: "REJECTED",
          reason: "The extraction carried no quarter label — a snapshot is identified by (ticker, quarter); nothing was written.",
          values: { sourceUrl: metrics.sourceUrl, rejectedMetrics: rejects.length },
        },
        ...lenderMetricRejectEntries(t, rejects),
      ]);
      return {
        ticker: t,
        ok: false,
        written: 0,
        rejected: rejects.length + 1,
        note: "no quarter label in the coverage — snapshot rejected (see VerificationLog)",
      };
    }
    const hasValue = LENDER_METRIC_FIELDS.some((f) => metrics[f] != null);
    if (!hasValue) {
      return {
        ticker: t,
        ok: false,
        written: 0,
        rejected: rejects.length,
        note: `nothing disclosed for ${t} in this coverage (metrics not stated stay null)`,
      };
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

    await logVerificationBatch([
      ...lenderMetricRejectEntries(t, rejects),
      {
        entityKind: "lender-metric",
        entityKey: `${t} | ${metrics.quarterLabel}`,
        verdict: "UNVERIFIED",
        reason: `AI-extracted from quarterly results coverage (single source, unambiguous parse; sanity bands passed for every written metric); ${rejects.length} out-of-band value(s) rejected and NOT written.`,
        values: { quarterLabel: metrics.quarterLabel, sourceUrl: metrics.sourceUrl, written: LENDER_METRIC_FIELDS.filter((f) => merged[f] != null).length, rejected: rejects.length },
      },
    ]);
    void pruneVerificationLogs();
    if (rejects.length > 0) {
      console.warn(`[lender-sweep] ${t}: ${rejects.length} metric(s) rejected by sanity bands (see VerificationLog)`);
    }
    const filled = LENDER_METRIC_FIELDS.filter((f) => merged[f] != null).length;
    return {
      ticker: t,
      ok: true,
      written: 1,
      rejected: rejects.length,
      note: `${metrics.quarterLabel}: ${filled} metric(s) captured${rejects.length ? `, ${rejects.length} rejected` : ""}`,
    };
  } catch (err) {
    return {
      ticker: t,
      ok: false,
      written: 0,
      rejected: 0,
      note: (err as Error).message?.slice(0, 160) ?? "unknown error",
    };
  }
}

export interface LenderSweepPlan {

  total: number;

  tickers: string[];
}

export async function planLenderSweep(): Promise<LenderSweepPlan> {
  const rows = await db.company.findMany({
    where: { companyType: "financial" },
    select: { ticker: true, marketCapCr: true },
  });
  const sorted = rows
    .slice()
    .sort((a, b) => {
      const am = a.marketCapCr ?? -1;
      const bm = b.marketCapCr ?? -1;
      if (bm !== am) return bm - am;
      return a.ticker < b.ticker ? -1 : 1;
    })
    .map((r) => r.ticker);
  return { total: sorted.length, tickers: sorted };
}

export interface LenderSweepWaveResult {
  ok: boolean;

  processed: number;

  written: number;

  rejected: number;

  remaining: number;

  note: string;
  results: LenderMetricFetchResult[];
}

export async function sweepLenderMetrics(
  opts?: { waveSize?: number; delayMs?: number; fetch?: (ticker: string) => Promise<LenderMetricFetchResult> },
): Promise<LenderSweepWaveResult> {
  const fetchOne = opts?.fetch ?? fetchLenderMetrics;
  const waveSize = opts?.waveSize ?? SWEEP_WAVE_SIZE;
  const delayMs = opts?.delayMs ?? SWEEP_COMPANY_DELAY_MS;
  const plan = await planLenderSweep();
  if (plan.tickers.length === 0) {
    return { ok: true, processed: 0, written: 0, rejected: 0, remaining: 0, note: "no financial companies in the universe", results: [] };
  }

  const freshCutoff = new Date(Date.now() - SNAPSHOT_FRESH_DAYS * 86_400_000);
  const recent = await db.lenderMetricSnapshot.findMany({
    where: { capturedAt: { gte: freshCutoff } },
    select: { ticker: true },
  });
  const freshTickers = new Set(recent.map((r) => r.ticker));
  const pending = plan.tickers.filter((t) => !freshTickers.has(t));
  const wave = pending.slice(0, waveSize);
  const remaining = pending.length - wave.length;

  const results: LenderMetricFetchResult[] = [];
  let written = 0;
  let rejected = 0;
  for (let i = 0; i < wave.length; i++) {
    const res = await fetchOne(wave[i]);
    results.push(res);
    if (res.written > 0) written++;
    rejected += res.rejected;
    if (i < wave.length - 1 && delayMs > 0) await sleep(delayMs);
  }
  const note =
    `${wave.length} of ${plan.total} lender(s)/insurer(s) fetched this wave — ${written} snapshot(s) captured, ` +
    `${rejected} metric value(s) rejected by sanity bands. ` +
    (remaining > 0
      ? `${remaining} still pending — click SWEEP ALL LENDERS again to drain the next wave (no data is ever dropped, only paced).`
      : "the whole lender universe is now covered — nothing pending.");
  return { ok: true, processed: wave.length, written, rejected, remaining, note, results };
}

export interface LenderMetricsRead {
  ticker: string;
  latest: StoredLenderSnapshot & { capturedAt: string } | null;
  history: Array<StoredLenderSnapshot & { capturedAt: string }>;
}

export async function readLenderMetrics(ticker: string): Promise<LenderMetricsRead> {
  const t = ticker.trim().toUpperCase();
  const rows = await db.lenderMetricSnapshot.findMany({
    where: { ticker: t },
    orderBy: [{ capturedAt: "desc" }],
  });
  const shaped = rows.map((r) => ({
    quarterLabel: r.quarterLabel,
    nimPct: r.nimPct,
    casaPct: r.casaPct,
    crarPct: r.crarPct,
    provisionCoveragePct: r.provisionCoveragePct,
    costOfFundsPct: r.costOfFundsPct,
    creditCostPct: r.creditCostPct,
    loanBookCr: r.loanBookCr,
    aumCr: r.aumCr,
    depositCr: r.depositCr,
    embeddedValueCr: r.embeddedValueCr,
    vnbMarginPct: r.vnbMarginPct,
    combinedRatioPct: r.combinedRatioPct,
    solvencyRatioPct: r.solvencyRatioPct,
    sourceUrl: r.sourceUrl,
    capturedAt: r.capturedAt.toISOString(),
  }));
  return { ticker: t, latest: shaped[0] ?? null, history: shaped };
}

export interface LenderSnapshotPair {
  latest: {
    quarterLabel: string;
    nimPct: number | null;
    casaPct: number | null;
    crarPct: number | null;
    provisionCoveragePct: number | null;
    costOfFundsPct: number | null;
    creditCostPct: number | null;
    loanBookCr: number | null;
    aumCr: number | null;
    depositCr: number | null;
    embeddedValueCr: number | null;
    vnbMarginPct: number | null;
    combinedRatioPct: number | null;
    solvencyRatioPct: number | null;
    sourceUrl: string | null;
    capturedAt: string;
  } | null;
  prev: { quarterLabel: string; bookCr: number | null; embeddedValueCr: number | null } | null;
}

const CTX_MAP_READ_CAP = 5000;

export function toLenderCtx(pair: LenderSnapshotPair): LenderCtx {
  if (!pair.latest) {
    return {
      quarterLabel: null, nimPct: null, casaPct: null, crarPct: null, provisionCoveragePct: null,
      costOfFundsPct: null, creditCostPct: null, loanBookCr: null, aumCr: null, depositCr: null,
      embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
      prevEmbeddedValueCr: null, prevBookCr: null, gapYears: null, sourceUrl: null, capturedAt: null,
    };
  }
  const prev = pair.prev;
  return {
    quarterLabel: pair.latest.quarterLabel,
    nimPct: pair.latest.nimPct,
    casaPct: pair.latest.casaPct,
    crarPct: pair.latest.crarPct,
    provisionCoveragePct: pair.latest.provisionCoveragePct,
    costOfFundsPct: pair.latest.costOfFundsPct,
    creditCostPct: pair.latest.creditCostPct,
    loanBookCr: pair.latest.loanBookCr,
    aumCr: pair.latest.aumCr,
    depositCr: pair.latest.depositCr,
    embeddedValueCr: pair.latest.embeddedValueCr,
    vnbMarginPct: pair.latest.vnbMarginPct,
    combinedRatioPct: pair.latest.combinedRatioPct,
    solvencyRatioPct: pair.latest.solvencyRatioPct,
    prevEmbeddedValueCr: prev?.embeddedValueCr ?? null,
    prevBookCr: prev ? (prev.bookCr ?? null) : null,
    gapYears: quarterGapYears(parseQuarterLabel(pair.latest.quarterLabel), prev ? parseQuarterLabel(prev.quarterLabel) : null),
    sourceUrl: pair.latest.sourceUrl,
    capturedAt: pair.latest.capturedAt,
  };
}

export async function loadLenderCtxMap(): Promise<Map<string, LenderCtx>> {
  const rows = await db.lenderMetricSnapshot.findMany({
    orderBy: [{ capturedAt: "desc" }],
    take: CTX_MAP_READ_CAP,
  });

  const byTicker = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byTicker.get(r.ticker);
    if (list) list.push(r);
    else byTicker.set(r.ticker, [r]);
  }
  const map = new Map<string, LenderCtx>();
  for (const [ticker, list] of byTicker) {
    const latest = list[0];
    const prev = list.find((r) => r.quarterLabel !== latest.quarterLabel) ?? null;
    map.set(
      ticker,
      toLenderCtx({
        latest: {
          quarterLabel: latest.quarterLabel,
          nimPct: latest.nimPct, casaPct: latest.casaPct, crarPct: latest.crarPct,
          provisionCoveragePct: latest.provisionCoveragePct, costOfFundsPct: latest.costOfFundsPct,
          creditCostPct: latest.creditCostPct, loanBookCr: latest.loanBookCr, aumCr: latest.aumCr,
          depositCr: latest.depositCr, embeddedValueCr: latest.embeddedValueCr, vnbMarginPct: latest.vnbMarginPct,
          combinedRatioPct: latest.combinedRatioPct, solvencyRatioPct: latest.solvencyRatioPct,
          sourceUrl: latest.sourceUrl, capturedAt: latest.capturedAt.toISOString(),
        },
        prev: prev
          ? {
              quarterLabel: prev.quarterLabel,
              bookCr: prev.loanBookCr ?? prev.aumCr ?? null,
              embeddedValueCr: prev.embeddedValueCr,
            }
          : null,
      }),
    );
  }
  return map;
}
