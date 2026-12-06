import { db } from "../db";
import { cached } from "./cache";
import { ensureCrumb, fetchWithTimeout, yahooCookie } from "./yahoo";
import { readBodyBounded } from "./http";
import { resolveYahooSymbol } from "./universe";

import { istDateKey } from "./market-indicators";

import { aiClient, aiLayerDeadInfo, markAiLayerDead, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";

import { logVerificationBatch, type VerificationEntry } from "@/lib/market-data/verification-service";

const PER_TICKER_DELAY_MS = 350;

export const MAX_TICKERS_PER_SWEEP = 50;

const INTER_CHUNK_PAUSE_MS = 500;

const SUMMARY_CACHE_TTL_MS = 30 * 60_000;

const CRORE = 1e7;

export interface EstimateSnapshotFields {
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
  numAnalysts: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;
  revenueCurrentYearCr: number | null;

  epsCurrentQuarter: number | null;
  epsNextQuarter: number | null;

  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
  revenueNextYearCr: number | null;
  epsUp7d: number | null;
  epsDown7d: number | null;
  epsUp30d: number | null;
  epsDown30d: number | null;

  recStrongBuy: number | null;
  recBuy: number | null;
  recHold: number | null;
  recSell: number | null;
  recStrongSell: number | null;
}

function rawNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null || typeof v !== "object") return null;
  const raw = (v as { raw?: unknown }).raw;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  return null;
}

function rawCount(v: unknown): number | null {
  const n = rawNum(v);
  if (n == null) return null;
  const i = Math.round(n);
  return i >= 0 && i <= 10_000 ? i : null;
}

export function parseYahooEstimateModules(json: unknown): EstimateSnapshotFields {
  const out: EstimateSnapshotFields = {
    targetMeanPrice: null,
    targetHighPrice: null,
    targetLowPrice: null,
    numAnalysts: null,
    recommendationKey: null,
    recommendationMean: null,
    epsCurrentYear: null,
    epsNextYear: null,
    growthNextYearPct: null,
    revenueCurrentYearCr: null,
    epsCurrentQuarter: null,
    epsNextQuarter: null,
    epsYear2: null,
    epsYear3: null,
    growthYear2Pct: null,
    revenueNextYearCr: null,
    epsUp7d: null,
    epsDown7d: null,
    epsUp30d: null,
    epsDown30d: null,
    recStrongBuy: null,
    recBuy: null,
    recHold: null,
    recSell: null,
    recStrongSell: null,
  };
  const r0 = (json as { quoteSummary?: { result?: unknown[] } })?.quoteSummary?.result?.[0];
  if (r0 == null || typeof r0 !== "object") return out;
  const r = r0 as Record<string, unknown>;

  const fd = (r.financialData ?? {}) as Record<string, unknown>;
  out.targetMeanPrice = rawNum(fd.targetMeanPrice);
  out.targetHighPrice = rawNum(fd.targetHighPrice);
  out.targetLowPrice = rawNum(fd.targetLowPrice);
  out.numAnalysts = rawCount(fd.numberOfAnalystOpinions);
  out.recommendationKey = typeof fd.recommendationKey === "string" && fd.recommendationKey ? fd.recommendationKey : null;
  out.recommendationMean = rawNum(fd.recommendationMean);

  const recTrend = (r.recommendationTrend as { trend?: unknown } | undefined)?.trend;
  const rec0: unknown = Array.isArray(recTrend) ? recTrend[0] : undefined;
  if (rec0 != null && typeof rec0 === "object") {
    const rc = rec0 as Record<string, unknown>;
    out.recStrongBuy = rawCount(rc.strongBuy);
    out.recBuy = rawCount(rc.buy);
    out.recHold = rawCount(rc.hold);
    out.recSell = rawCount(rc.sell);
    out.recStrongSell = rawCount(rc.strongSell);
  }

  const trend = (r.earningsTrend as { trend?: unknown } | undefined)?.trend;
  if (!Array.isArray(trend)) return out;
  const findPeriod = (p: string): Record<string, unknown> | null => {
    for (const t of trend) {
      if (t != null && typeof t === "object" && (t as { period?: unknown }).period === p) {
        return t as Record<string, unknown>;
      }
    }
    return null;
  };
  const cur = findPeriod("0y");
  if (cur) {
    const ee = (cur.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsCurrentYear = rawNum(ee.avg);
    const re = (cur.revenueEstimate ?? {}) as Record<string, unknown>;
    const revRaw = rawNum(re.avg);
    out.revenueCurrentYearCr = revRaw != null ? revRaw / CRORE : null;
    const er = (cur.epsRevisions ?? {}) as Record<string, unknown>;
    out.epsUp7d = rawCount(er.upLast7days ?? er.upLast7Days);
    out.epsUp30d = rawCount(er.upLast30days ?? er.upLast30Days);
    out.epsDown7d = rawCount(er.downLast7days ?? er.downLast7Days);
    out.epsDown30d = rawCount(er.downLast30days ?? er.downLast30Days);
  }
  const next = findPeriod("+1y");
  if (next) {
    const ee = (next.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsNextYear = rawNum(ee.avg);
    const g = rawNum(next.growth);
    out.growthNextYearPct = g != null ? g * 100 : null;
    const re = (next.revenueEstimate ?? {}) as Record<string, unknown>;
    const revNextRaw = rawNum(re.avg);
    out.revenueNextYearCr = revNextRaw != null ? revNextRaw / CRORE : null;
  }

  const curQ = findPeriod("0q");
  if (curQ) {
    const ee = (curQ.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsCurrentQuarter = rawNum(ee.avg);
  }
  const nextQ = findPeriod("+1q");
  if (nextQ) {
    const ee = (nextQ.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsNextQuarter = rawNum(ee.avg);
  }

  const year2 = findPeriod("+2y");
  if (year2) {
    const ee = (year2.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsYear2 = rawNum(ee.avg);
    const g2 = rawNum(year2.growth);
    out.growthYear2Pct = g2 != null ? g2 * 100 : null;
  }
  const year3 = findPeriod("+3y");
  if (year3) {
    const ee = (year3.earningsEstimate ?? {}) as Record<string, unknown>;
    out.epsYear3 = rawNum(ee.avg);
  }
  return out;
}

export function estimateFieldsCarryData(f: EstimateSnapshotFields): boolean {
  return Object.values(f).some((v) => v != null);
}

export function recommendationTrendNet(snapshot: {
  recStrongBuy?: number | null;
  recBuy?: number | null;
  recHold?: number | null;
  recSell?: number | null;
  recStrongSell?: number | null;
}): number | null {
  const legs = [snapshot.recStrongBuy, snapshot.recBuy, snapshot.recHold, snapshot.recSell, snapshot.recStrongSell];
  if (legs.every((v) => v == null)) return null;
  return (
    (snapshot.recStrongBuy ?? 0) +
    (snapshot.recBuy ?? 0) -
    (snapshot.recSell ?? 0) -
    (snapshot.recStrongSell ?? 0)
  );
}

export function forwardFYLabels(now: Date = new Date()): {
  nextLabel: string;
  nextLong: string;
  y2Label: string;
  y2Long: string;
  y3Label: string;
  y3Long: string;
} {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  const m = ist.getUTCMonth() + 1;
  const y = ist.getUTCFullYear();
  const currentFYEnd = m >= 4 ? y + 1 : y;
  const nextEnd = currentFYEnd + 1;
  const y2End = currentFYEnd + 2;
  const y3End = currentFYEnd + 3;
  const short = (end: number) => `FY${String(end).slice(-2)}`;
  return {
    nextLabel: short(nextEnd), nextLong: `FY${nextEnd}`,
    y2Label: short(y2End), y2Long: `FY${y2End}`,
    y3Label: short(y3End), y3Long: `FY${y3End}`,
  };
}

export interface ForwardConsensusExtraction {
  epsYear2: number | null;
  epsYear3: number | null;
  sourceUrl: string | null;
}

export function parseForwardConsensusAnswer(raw: string): ForwardConsensusExtraction {
  const empty: ForwardConsensusExtraction = { epsYear2: null, epsYear3: null, sourceUrl: null };
  if (!raw) return empty;
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return empty;
  try {
    const o = JSON.parse(objMatch[0]) as Record<string, unknown>;
    const num = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    return {
      epsYear2: num(o.epsYear2),
      epsYear3: num(o.epsYear3),
      sourceUrl:
        typeof o.sourceUrl === "string" && /^https?:\/\//i.test(o.sourceUrl)
          ? o.sourceUrl.trim().slice(0, 500)
          : null,
    };
  } catch {
    return empty;
  }
}

export interface ForwardYearsReject {
  field: "epsYear2" | "epsYear3";
  value: number;
  reason: string;
}

export interface ForwardYearsSanity {
  epsYear2: number | null;
  epsYear3: number | null;

  growthYear2Pct: number | null;
  rejects: ForwardYearsReject[];
}

export function sanityCheckForwardYears(
  epsYear2: number | null,
  epsYear3: number | null,
  epsNextYear: number | null,
): ForwardYearsSanity {
  const out: ForwardYearsSanity = { epsYear2: null, epsYear3: null, growthYear2Pct: null, rejects: [] };
  const anchor = epsNextYear != null && epsNextYear > 0 ? epsNextYear : null;
  if (epsYear2 != null) {
    if (epsYear2 <= 0) {
      out.rejects.push({ field: "epsYear2", value: epsYear2, reason: "consensus EPS must be > 0 (₹/share)" });
    } else if (!anchor) {
      out.rejects.push({ field: "epsYear2", value: epsYear2, reason: "no next-FY consensus EPS on the snapshot to growth-check against (|implied growth| ≤ 100%/yr unverifiable)" });
    } else if (Math.abs(epsYear2 / anchor - 1) > 1) {
      out.rejects.push({ field: "epsYear2", value: epsYear2, reason: `implied growth vs next-FY EPS ${anchor.toFixed(2)} exceeds ±100%/yr (extracted ${epsYear2.toFixed(2)}) — likely a unit/hallucination error` });
    } else {
      out.epsYear2 = epsYear2;
      out.growthYear2Pct = (epsYear2 / anchor - 1) * 100;
    }
  }
  if (epsYear3 != null) {
    if (epsYear3 <= 0) {
      out.rejects.push({ field: "epsYear3", value: epsYear3, reason: "consensus EPS must be > 0 (₹/share)" });
    } else if (!anchor) {
      out.rejects.push({ field: "epsYear3", value: epsYear3, reason: "no next-FY consensus EPS on the snapshot to growth-check against (|implied growth| ≤ 100%/yr unverifiable)" });
    } else if (Math.abs(Math.sqrt(epsYear3 / anchor) - 1) > 1) {
      out.rejects.push({ field: "epsYear3", value: epsYear3, reason: `annualized growth vs next-FY EPS ${anchor.toFixed(2)} exceeds ±100%/yr (extracted ${epsYear3.toFixed(2)}) — likely a unit/hallucination error` });
    } else {
      out.epsYear3 = epsYear3;
    }
  }
  return out;
}

export interface ForwardFillResult {
  ticker: string;
  ok: boolean;

  filled: 0 | 1;
  note?: string;
}

export interface ForwardFillDeps {
  search?: (query: string, num: number) => Promise<SearchHit[]>;
  extract?: (companyName: string, hits: SearchHit[], labels: ReturnType<typeof forwardFYLabels>) => Promise<ForwardConsensusExtraction | null>;
}

async function llmExtractForwardEps(
  companyName: string,
  hits: SearchHit[],
  labels: ReturnType<typeof forwardFYLabels>,
): Promise<ForwardConsensusExtraction | null> {
  if (hits.length === 0) return null;
  const payload = JSON.stringify(
    hits.slice(0, 8).map((h) => ({
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, 260),
      url: h.url ?? "",
    })),
  );

  for (let attempt = 1; ; attempt++) {
    try {
      const client = await aiClient();
      const completion = await client.chat.completions.create({
        messages: [
          {
            role: "system",
            content:
              "You extract multi-year analyst EPS consensus forecasts for Indian listed companies from search-result headlines and snippets (consensus aggregators such as Trendlyne, marketscreener, tickertape often carry the tables). " +
              "Use ONLY the provided text — never invent numbers. When a year's forecast is not stated, return null for it — NEVER guess, never extrapolate. " +
              'Respond with STRICT JSON only, no markdown fences: {"epsYear2": number|null, "epsYear3": number|null, "sourceUrl": string|null}.',
          },
          {
            role: "user",
            content:
              `Company: ${companyName}\n` +
              `Fiscal-year anchors (Indian FY, April–March): next FY = ${labels.nextLabel}/${labels.nextLong}; FY+2 (two years out) = ${labels.y2Label}/${labels.y2Long}; FY+3 (three years out) = ${labels.y3Label}/${labels.y3Long}.\n` +
              `Search results (JSON):\n${payload}\n\n` +
              `epsYear2 — the consensus (mean) EPS forecast in ₹/share for ${labels.y2Label} (the fiscal year AFTER the next one). Only the number as stated by the source; null when not stated.\n` +
              `epsYear3 — the consensus EPS forecast in ₹/share for ${labels.y3Label} (one further year out). null when not stated.\n` +
              `sourceUrl — the URL of the result the forecasts were read from.\n` +
              "Numbers only as numbers, never strings. Ignore quarterly EPS, trailing EPS and target PRICES (₹ per share price ≠ EPS).",
          },
        ],
        temperature: 0.1,
        thinking: { type: "disabled" },
      });
      const raw = completion.choices[0]?.message?.content ?? "";
      return parseForwardConsensusAnswer(raw);
    } catch (err) {
      const msg = (err as Error).message ?? "";
      const is429 = msg.includes("429") || /too many/i.test(msg);
      if (attempt < 3 && is429) {
        await new Promise((r) => setTimeout(r, 2500 * attempt));
        continue;
      }
      console.error("[analyst-estimates] forward-EPS LLM extraction failed:", msg.slice(0, 120));

      if (is429) markAiLayerDead(`forward-EPS LLM 429 after ${attempt} attempt(s): ${msg.slice(0, 100)}`);
      return null;
    }
  }
}

export function forwardConsensusQuery(companyName: string, labels: ReturnType<typeof forwardFYLabels>): string {
  return `${companyName} Trendlyne EPS forecast ${labels.nextLabel} ${labels.y2Label} ${labels.y3Label} consensus`;
}

interface FillableRow {
  id: string;
  ticker: string;
  dateKey: string;
  epsNextYear: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
}

async function applyForwardFill(row: FillableRow, sane: ForwardYearsSanity, sourceUrl: string | null): Promise<void> {
  const data: { epsYear2?: number | null; epsYear3?: number | null; growthYear2Pct?: number | null } = {};
  if (sane.epsYear2 != null) data.epsYear2 = sane.epsYear2;
  if (sane.epsYear3 != null) data.epsYear3 = sane.epsYear3;
  if (sane.growthYear2Pct != null) data.growthYear2Pct = sane.growthYear2Pct;
  if (Object.keys(data).length > 0) {
    await db.analystEstimateSnapshot.update({
      where: { id: row.id },
      data,
    });
  }
  if (sane.epsYear2 != null || sane.epsYear3 != null) {
    const entries: VerificationEntry[] = [
      {
        entityKind: "analyst-consensus",
        entityKey: `${row.ticker} | ${row.dateKey} | +2y/+3y`,
        verdict: "UNVERIFIED",
        reason:
          `AI-extracted forward consensus (single source, free aggregator coverage; sanity bands passed: > 0 and |implied growth| ≤ 100%/yr vs next-FY EPS ${row.epsNextYear?.toFixed(2) ?? "n/a"}). ` +
          `Written into the same day's snapshot row — only epsYear2/epsYear3/growthYear2Pct touched; every Yahoo field unchanged.`,
        values: {
          epsYear2: sane.epsYear2,
          epsYear3: sane.epsYear3,
          growthYear2Pct: sane.growthYear2Pct != null ? Number(sane.growthYear2Pct.toFixed(2)) : null,
          epsNextYear: row.epsNextYear,
          sourceUrl,
        },
      },
    ];
    await logVerificationBatch(entries);
  }
}

async function logForwardRejects(ticker: string, dateKey: string, rejects: ForwardYearsReject[], sourceUrl: string | null): Promise<void> {
  if (rejects.length === 0) return;
  await logVerificationBatch(
    rejects.map((r) => ({
      entityKind: "analyst-consensus" as const,
      entityKey: `${ticker} | ${dateKey} | ${r.field}`,
      field: r.field,
      verdict: "REJECTED" as const,
      reason: r.reason,
      values: { value: r.value, sourceUrl },
    })),
  );
}

export async function fillForwardConsensusYears(
  ticker: string,
  deps: ForwardFillDeps = {},
): Promise<ForwardFillResult> {
  const t = ticker.trim().toUpperCase();
  try {
    const latest = await db.analystEstimateSnapshot.findFirst({
      where: { ticker: t },
      orderBy: { dateKey: "desc" },
    });
    if (!latest) return { ticker: t, ok: false, filled: 0, note: "no stored snapshot to fill into — run the analyst sweep first" };
    if (latest.epsNextYear == null || latest.epsNextYear <= 0) {
      return {
        ticker: t,
        ok: false,
        filled: 0,
        note: "no next-FY consensus EPS (Yahoo +1y) on the snapshot — +2y/+3y cannot be growth-checked, nothing fetched",
      };
    }
    if (latest.epsYear2 != null || latest.epsYear3 != null) {

      return { ticker: t, ok: true, filled: 0, note: "+2y/+3y already filled on the latest snapshot (no re-fetch burn)" };
    }

    const aiDead = aiLayerDeadInfo();
    if (aiDead.dead) {
      return {
        ticker: t,
        ok: false,
        filled: 0,
        note:
          `AI layer circuit breaker OPEN — the AI provider was hard rate-limited earlier in this run${aiDead.reason ? ` (${aiDead.reason})` : ""}; ` +
          `the +2y/+3y fill is skipped for this ticker (${Math.ceil(aiDead.cooldownMsLeft / 1000)}s of cooldown left; one probe re-opens it after expiry)`,
      };
    }
    const company = await db.company.findUnique({ where: { ticker: t }, select: { name: true } });
    if (!company) return { ticker: t, ok: false, filled: 0, note: `unknown ticker ${t} — not in the universe` };
    const labels = forwardFYLabels();
    const search = deps.search ?? ((q: string, num: number) => sdkWebSearch(q, num, undefined, { tag: "[analyst-estimates]", propagateNotConfigured: false }));
    const extract = deps.extract ?? llmExtractForwardEps;
    const hits = await search(forwardConsensusQuery(company.name, labels), 8);
    if (hits.length === 0) {
      return { ticker: t, ok: false, filled: 0, note: "web search returned no results (AI key missing or nothing indexed)" };
    }
    const extracted = await extract(company.name, hits, labels);
    if (!extracted || (extracted.epsYear2 == null && extracted.epsYear3 == null)) {
      return { ticker: t, ok: false, filled: 0, note: "no +2y/+3y consensus stated in the coverage — the columns stay honestly null" };
    }
    const sourceUrl = extracted.sourceUrl ?? (hits[0]?.url || null);
    const sane = sanityCheckForwardYears(extracted.epsYear2, extracted.epsYear3, latest.epsNextYear);
    await logForwardRejects(t, latest.dateKey, sane.rejects, sourceUrl);
    if (sane.epsYear2 == null && sane.epsYear3 == null) {
      return {
        ticker: t,
        ok: false,
        filled: 0,
        note: sane.rejects.map((r) => r.reason).join("; ") || "sanity gate rejected every value — nothing written",
      };
    }
    await applyForwardFill(
      { id: latest.id, ticker: latest.ticker, dateKey: latest.dateKey, epsNextYear: latest.epsNextYear, epsYear2: latest.epsYear2, epsYear3: latest.epsYear3, growthYear2Pct: latest.growthYear2Pct },
      sane,
      sourceUrl,
    );
    const parts: string[] = [];
    if (sane.epsYear2 != null) parts.push(`FY+2 EPS ${sane.epsYear2.toFixed(2)} (growth ${sane.growthYear2Pct?.toFixed(1)}%)`);
    if (sane.epsYear3 != null) parts.push(`FY+3 EPS ${sane.epsYear3.toFixed(2)}`);
    return {
      ticker: t,
      ok: true,
      filled: 1,
      note: `AI-filled from consensus coverage: ${parts.join(", ")} — Yahoo fields untouched (source: ${sourceUrl ?? "unattributed"})`,
    };
  } catch (err) {
    return { ticker: t, ok: false, filled: 0, note: (err as Error).message?.slice(0, 160) ?? "unknown error" };
  }
}

export interface AnalystEstimateTickerResult {
  ticker: string;
  ok: boolean;
  written: number;
  note?: string;

  forwardFilled?: 0 | 1;
}

export interface AnalystEstimateSweepResult {
  processed: number;
  written: number;
  results: AnalystEstimateTickerResult[];
  note: string;

  forwardFilled: number;
}

async function fetchEstimateSummary(symbol: string): Promise<unknown> {
  const modules = ["earningsTrend", "financialData", "recommendationTrend"];
  let attempt = 0;
  while (true) {
    attempt++;

    const c = await ensureCrumb(attempt > 1);
    const res = await fetchWithTimeout(
      `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules.join(",")}&crumb=${encodeURIComponent(c)}`,
      { headers: { Cookie: yahooCookie(), Referer: "https://finance.yahoo.com/" } },
    );
    if (res.status === 401 || res.status === 403) {
      if (attempt < 3) {
        await ensureCrumb(true);
        continue;
      }
      throw new Error("Yahoo quoteSummary unauthorized (crumb rejected after 3 attempts)");
    }
    if (!res.ok) throw new Error(`Yahoo quoteSummary HTTP ${res.status}`);
    return JSON.parse(await readBodyBounded(res, 12_000)) as unknown;
  }
}

export async function sweepAnalystEstimates(tickers: string[]): Promise<AnalystEstimateSweepResult> {
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const cut = clean.length > MAX_TICKERS_PER_SWEEP ? clean.length - MAX_TICKERS_PER_SWEEP : 0;
  const batch = clean.slice(0, MAX_TICKERS_PER_SWEEP);
  const dateKey = istDateKey(new Date());
  const results: AnalystEstimateTickerResult[] = [];
  let written = 0;
  let forwardFilled = 0;

  for (let i = 0; i < batch.length; i++) {
    const t = batch[i];
    try {
      const existing = await db.analystEstimateSnapshot.findUnique({
        where: { ticker_dateKey: { ticker: t, dateKey } },
        select: { ticker: true },
      });
      if (existing) {

        let fillNote: string | undefined;
        let filled: 0 | 1 = 0;
        try {
          const fill = await fillForwardConsensusYears(t);
          filled = fill.filled;
          if (fill.filled === 1) forwardFilled++;
          fillNote = fill.note;
        } catch {
          fillNote = undefined;
        }
        results.push({
          ticker: t,
          ok: true,
          written: 0,
          forwardFilled: filled,
          note: fillNote
            ? `today's snapshot already recorded (first observation of the day wins); ${fillNote}`
            : "today's snapshot already recorded (first observation of the day wins)",
        });
        continue;
      }
      const resolution = await resolveYahooSymbol(t);
      if (!resolution) {

        results.push({ ticker: t, ok: false, written: 0, note: "no Yahoo symbol (unresolvable ticker)" });
        continue;
      }
      const symbol = resolution.yahooSymbol;
      const body = await cached(`analyst-estimates:${symbol}`, SUMMARY_CACHE_TTL_MS, () =>
        fetchEstimateSummary(symbol),
      );
      const fields = parseYahooEstimateModules(body.value);
      if (!estimateFieldsCarryData(fields)) {
        results.push({ ticker: t, ok: false, written: 0, note: `Yahoo served no estimate fields for ${symbol}` });
        continue;
      }

      await db.analystEstimateSnapshot.upsert({
        where: { ticker_dateKey: { ticker: t, dateKey } },
        create: { ticker: t, dateKey, ...fields },
        update: { ...fields },
      });
      written++;

      let fillNote: string | undefined;
      let filled: 0 | 1 = 0;
      try {
        const fill = await fillForwardConsensusYears(t);
        filled = fill.filled;
        if (fill.filled === 1) forwardFilled++;
        fillNote = fill.note;
      } catch {
        fillNote = undefined;
      }
      results.push({ ticker: t, ok: true, written: 1, forwardFilled: filled, note: fillNote });
    } catch (err) {
      results.push({
        ticker: t,
        ok: false,
        written: 0,
        note: (err as Error).message?.slice(0, 120) ?? "unknown error",
      });
    }
    if (i < batch.length - 1) {
      await new Promise((r) => setTimeout(r, PER_TICKER_DELAY_MS));
    }
  }

  if (written > 0) {
    console.log(`[analyst-estimates] ${written}/${batch.length} snapshot(s) recorded for ${dateKey} (IST)`);
  }
  if (forwardFilled > 0) {
    console.log(`[analyst-estimates] +2y/+3y AI fill updated ${forwardFilled} row(s) this sweep`);
  }
  return {
    processed: batch.length,
    written,
    forwardFilled,
    results,
    note: cut
      ? `${cut} ticker(s) beyond the ${MAX_TICKERS_PER_SWEEP}-per-call politeness cap were not fetched this call — call again with the remainder`
      : "",
  };
}

export interface AllAnalystEstimatesSweepResult {

  processed: number;

  written: number;

  results: AnalystEstimateTickerResult[];

  chunks: number;

  note: string;

  forwardFilled: number;

  remainingUnswept: number;
}

export async function sweepAllAnalystEstimates(
  tickers: string[],
  opts?: {
    chunkPauseMs?: number;
    sweep?: (chunk: string[]) => Promise<AnalystEstimateSweepResult>;

    maxFresh?: number;
  },
): Promise<AllAnalystEstimatesSweepResult> {
  const sweep = opts?.sweep ?? sweepAnalystEstimates;
  const pause = opts?.chunkPauseMs ?? INTER_CHUNK_PAUSE_MS;
  const maxFresh =
    opts?.maxFresh != null && Number.isFinite(opts.maxFresh) && opts.maxFresh > 0 ? Math.floor(opts.maxFresh) : null;
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  if (!clean.length) {
    return { processed: 0, written: 0, results: [], chunks: 0, forwardFilled: 0, remainingUnswept: 0, note: "no tickers to sweep" };
  }
  const results: AnalystEstimateTickerResult[] = [];
  let written = 0;
  let forwardFilled = 0;
  let chunks = 0;
  let fresh = 0;
  let stoppedAtCap = false;
  for (let i = 0; i < clean.length; i += MAX_TICKERS_PER_SWEEP) {
    if (maxFresh != null && fresh >= maxFresh) {
      stoppedAtCap = true;
      break;
    }
    const chunk = clean.slice(i, i + MAX_TICKERS_PER_SWEEP);
    chunks++;
    try {
      const res = await sweep(chunk);
      results.push(...res.results);
      written += res.written;
      forwardFilled += res.forwardFilled ?? 0;

      fresh += res.results.filter((r) => !r.ok || r.written > 0).length;
    } catch (err) {
      const note = (err as Error).message?.slice(0, 120) ?? "chunk sweep failed";
      for (const t of chunk) results.push({ ticker: t, ok: false, written: 0, note });
      fresh += chunk.length;
    }
    if (i + MAX_TICKERS_PER_SWEEP < clean.length && pause > 0) {
      await new Promise((r) => setTimeout(r, pause));
    }
  }
  const remainingUnswept = stoppedAtCap ? clean.length - results.length : 0;
  const failures = results.filter((r) => !r.ok).length;
  const skips = results.length - written - failures;
  const note =
    `${results.length} ticker(s) swept across ${chunks} chunk(s) of ${MAX_TICKERS_PER_SWEEP} — ` +
    `${written} snapshot(s) written, ${skips} already-today skip(s), ${failures} failure(s)` +
    (forwardFilled > 0 ? `, ${forwardFilled} row(s) gained +2y/+3y consensus via the AI fill (Trendlyne-style aggregation; Yahoo fields untouched)` : "") +
    (stoppedAtCap
      ? ` — per-run batch cap reached: ${remainingUnswept} ticker(s) left unswept for the next run (the small-host memory cap; nothing dropped — re-run FETCH ALL DATA to continue from here)`
      : "");
  if (written > 0) {
    console.log(`[analyst-estimates] loop-all: ${written} snapshot(s) written across ${chunks} chunk(s)`);
  }
  return { processed: results.length, written, forwardFilled, results, chunks, note, remainingUnswept };
}
