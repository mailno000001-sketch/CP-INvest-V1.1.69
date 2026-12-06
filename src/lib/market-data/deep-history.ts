import { db } from "../db";
import { cached } from "./cache";
import { autoFetchEnabled } from "../auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "../boot-grace";
import { resolveYahooSymbol, ensureUniverse } from "./universe";
import { fetchWithTimeout, ensureCrumb, yahooCookie } from "./yahoo";
import { readBodyBounded } from "./http";

import { HISTORY_CAP_YEARS as DEEP_HISTORY_CAP_YEARS } from "./history-cap";

const LOOKBACK_YEARS = DEEP_HISTORY_CAP_YEARS;

const CRORE = 1e7;

const MIN_FY_YEAR = new Date().getFullYear() - DEEP_HISTORY_CAP_YEARS;

export interface DeepHistoryYear {
  year: number;
  revenue: number | null;
  ebit: number | null;
  grossProfit: number | null;
  pat: number | null;
  eps: number | null;
  totalAssets: number | null;
  equity: number | null;
  totalDebt: number | null;
  cash: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  inventory: number | null;
  cfo: number | null;
  capex: number | null;
  fcf: number | null;
}

export interface DeepHistoryResult {
  ticker: string;
  ok: boolean;

  addedYears: number[];

  yahooYears: number;
  firstYear: number | null;
  lastYear: number | null;
  note?: string;

  transient?: boolean;

  prunedYears?: number;

  filledFields?: number;
}

const DEEP_TS_TYPES = [
  "annualTotalRevenue",
  "annualOperatingIncome",
  "annualNetIncome",
  "annualGrossProfit",
  "annualTotalAssets",
  "annualTotalStockholdersEquity",
  "annualTotalDebt",
  "annualCashAndCashEquivalents",
  "annualCurrentAssets",
  "annualCurrentLiabilities",
  "annualInventory",
  "annualDilutedEPS",
  "annualDilutedAverageShares",
  "annualOperatingCashFlow",
  "annualCapitalExpenditure",
  "annualFreeCashFlow",
] as const;

export function extractDeepHistory(json: unknown): DeepHistoryYear[] {
  if (json == null || typeof json !== "object") return [];
  const result = (json as { timeseries?: { result?: unknown } }).timeseries?.result;
  if (result == null) return [];

  let fundamentals: { type: unknown; data: unknown[] }[] = [];
  if (Array.isArray(result)) {
    fundamentals = result.flatMap((r) => {
      if (r == null || typeof r !== "object") return [];
      const rec = r as Record<string, unknown>;
      const type = typeof rec.type === "string" ? rec.type : null;
      const series = type ? rec[type] : rec.financialFundamentals;
      const data = Array.isArray(series) ? series : Array.isArray(rec.data) ? rec.data : null;
      return data ? [{ type, data }] : [];
    });
  } else if (typeof result === "object") {
    const ff = (result as Record<string, unknown>).financialFundamentals;
    if (Array.isArray(ff)) {
      fundamentals = ff.map((r) => {
        const rec = (r ?? {}) as Record<string, unknown>;
        return { type: rec.type, data: Array.isArray(rec.data) ? rec.data : [] };
      });
    }
  }

  interface Point {
    asOfDate?: string;
    periodType?: string;
    currencyCode?: string;
    reportedValue?: { raw?: number };
  }
  const byYear = new Map<number, DeepHistoryYear>();
  const put = (year: number, field: keyof Omit<DeepHistoryYear, "year">, value: number | null) => {
    const row =
      byYear.get(year) ??
      ({
        year,
        revenue: null,
        ebit: null,
        grossProfit: null,
        pat: null,
        eps: null,
        totalAssets: null,
        equity: null,
        totalDebt: null,
        cash: null,
        currentAssets: null,
        currentLiabilities: null,
        inventory: null,
        cfo: null,
        capex: null,
        fcf: null,
      } as DeepHistoryYear);
    if (value != null) row[field] = value;
    byYear.set(year, row);
  };

  for (const { type, data } of fundamentals) {
    if (typeof type !== "string" || !Array.isArray(data)) continue;
    if (!type.startsWith("annual")) continue;
    const base = type.replace(/^annual/, "");
    for (const d of data) {
      if (d == null || typeof d !== "object") continue;
      const point = d as Point;
      if (point.periodType != null && point.periodType !== "12M") continue;
      if (point.currencyCode != null && point.currencyCode !== "INR") continue;
      const yearMatch = typeof point.asOfDate === "string" ? point.asOfDate.match(/(\d{4})/) : null;
      if (!yearMatch) continue;
      const year = Number(yearMatch[1]);
      if (!Number.isInteger(year) || year < MIN_FY_YEAR || year > 2100) continue;
      const raw = point.reportedValue?.raw;
      const num = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      if (num == null) continue;

      switch (base) {
        case "TotalRevenue":
          put(year, "revenue", num / CRORE);
          break;
        case "OperatingIncome":
          put(year, "ebit", num / CRORE);
          break;
        case "NetIncome":
          put(year, "pat", num / CRORE);
          break;
        case "GrossProfit":
          put(year, "grossProfit", num / CRORE);
          break;
        case "TotalAssets":
          put(year, "totalAssets", num / CRORE);
          break;
        case "TotalStockholdersEquity":
          put(year, "equity", num / CRORE);
          break;
        case "TotalDebt":
          put(year, "totalDebt", num / CRORE);
          break;
        case "CashAndCashEquivalents":
          put(year, "cash", num / CRORE);
          break;
        case "CurrentAssets":
          put(year, "currentAssets", num / CRORE);
          break;
        case "CurrentLiabilities":
          put(year, "currentLiabilities", num / CRORE);
          break;
        case "Inventory":
          put(year, "inventory", num / CRORE);
          break;
        case "DilutedEPS":
          put(year, "eps", num);
          break;
        case "OperatingCashFlow":
          put(year, "cfo", num / CRORE);
          break;
        case "CapitalExpenditure":
          put(year, "capex", Math.abs(num) / CRORE);
          break;
        case "FreeCashFlow":
          put(year, "fcf", num / CRORE);
          break;
        default:
          break;
      }
    }
  }

  const out = [...byYear.values()].sort((a, b) => a.year - b.year);

  return out.filter(
    (y) =>
      y.revenue != null ||
      y.pat != null ||
      y.ebit != null ||
      y.totalAssets != null ||
      y.equity != null,
  );
}

async function getYahooDeepHistory(symbol: string): Promise<DeepHistoryYear[]> {
  return cached(`dh:${symbol}`, 12 * 3600_000, async () => {
    const now = Math.floor(Date.now() / 1000);
    const period1 = now - LOOKBACK_YEARS * 365 * 24 * 60 * 60;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const c = await ensureCrumb(attempt > 1);
        const res = await fetchWithTimeout(
          `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v2/finance/timeseries/${encodeURIComponent(symbol)}` +
            `?symbol=${encodeURIComponent(symbol)}&type=${DEEP_TS_TYPES.join(",")}` +
            `&period1=${period1}&period2=${now}&merge=false&diff=true&lang=en-US&region=US&crumb=${encodeURIComponent(c)}`,
          { headers: { Cookie: yahooCookie(), Referer: "https://finance.yahoo.com/" } },
        );
        if (res.status === 401 || res.status === 403) {
          await ensureCrumb(true);
          continue;
        }
        if (!res.ok) throw new Error(`Yahoo deep history HTTP ${res.status}`);

        return extractDeepHistory(JSON.parse(await readBodyBounded(res, 12_000)));
      } catch (err) {
        if (attempt >= 2) throw err;
      }
    }
    throw new Error("Yahoo deep history unavailable after retries");
  }).then((r) => r.value);
}

export async function extendCompanyHistoryFromYahoo(ticker: string): Promise<DeepHistoryResult> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  try {
    const company = await db.company.findUnique({
      where: { ticker: t },
      include: {
        financials: {
          select: {
            id: true,
            year: true,
            sourceRef: true,
            currentAssets: true,
            currentLiabilities: true,
            inventory: true,
            cash: true,
          },
        },
      },
    });
    if (!company) {
      return { ticker: t, ok: false, addedYears: [], yahooYears: 0, firstYear: null, lastYear: null, note: "no Company row in the DB" };
    }
    await ensureUniverse();
    const resolution = await resolveYahooSymbol(t).catch(() => null);
    const sym = resolution?.yahooSymbol ?? null;
    if (!sym) {
      return { ticker: t, ok: false, addedYears: [], yahooYears: 0, firstYear: null, lastYear: null, note: "no Yahoo symbol" };
    }
    const deep = await getYahooDeepHistory(sym);
    if (!deep.length) {
      return { ticker: t, ok: false, addedYears: [], yahooYears: 0, firstYear: null, lastYear: null, note: "Yahoo serves no annual statements for this symbol" };
    }

    const existingYears = new Set(company.financials.map((f) => f.year));
    const toAdd = deep.filter((y) => !existingYears.has(y.year) && (y.revenue != null || y.pat != null));

    const existingByYear = new Map(company.financials.map((f) => [f.year, f]));
    const mergePatches: Array<{ id: string; data: { currentAssets?: number | null; currentLiabilities?: number | null; inventory?: number | null; cash?: number | null } }> = [];
    for (const y of deep) {
      const ex = existingByYear.get(y.year);
      if (!ex) continue;
      const data: { currentAssets?: number | null; currentLiabilities?: number | null; inventory?: number | null; cash?: number | null } = {};
      if (ex.currentAssets == null && y.currentAssets != null) data.currentAssets = y.currentAssets;
      if (ex.currentLiabilities == null && y.currentLiabilities != null) data.currentLiabilities = y.currentLiabilities;
      if (ex.inventory == null && y.inventory != null) data.inventory = y.inventory;
      if (ex.cash == null && y.cash != null) data.cash = y.cash;
      if (Object.keys(data).length) mergePatches.push({ id: ex.id, data });
    }
    let filledFields = 0;
    for (const p of mergePatches) {
      try {
        await db.financialYear.update({ where: { id: p.id }, data: p.data });
        filledFields += Object.keys(p.data).length;
      } catch {
      }
    }

    let prunedYears = 0;
    try {
      prunedYears = (
        await db.financialYear.deleteMany({ where: { companyId: company.id, year: { lt: MIN_FY_YEAR } } })
      ).count;
    } catch {
    }

    if (!toAdd.length) {
      return {
        ticker: t,
        ok: true,
        addedYears: [],
        yahooYears: deep.length,
        firstYear: deep[0]?.year ?? null,
        lastYear: deep[deep.length - 1]?.year ?? null,
        filledFields,
        prunedYears,
        note: filledFields > 0 ? `${filledFields} null cell(s) filled on existing FY rows (screener stays primary — Yahoo fills only the never-published CA/CL/inventory/cash cells)` : "all served years already stored",
      };
    }

    const rows = toAdd.map((y) => ({
      companyId: company.id,
      fiscalYear: `FY${y.year}`,
      year: y.year,
      reportingDate: `${y.year}-03-31`,
      revenue: y.revenue,
      ebitda: null,
      ebit: y.ebit,
      otherIncome: null,
      exceptionalItems: null,
      interestExpense: null,
      tax: null,
      pat: y.pat,
      eps: y.eps,
      cfo: y.cfo,
      capex: y.capex,
      fcf: y.fcf ?? (y.cfo != null && y.capex != null ? y.cfo - y.capex : null),
      equity: y.equity,
      totalDebt: y.totalDebt,
      cash: y.cash,
      shares: y.pat != null && y.eps != null && y.eps > 0 ? y.pat / y.eps : null,
      receivables: null,
      inventory: y.inventory,
      goodwill: null,
      currentAssets: y.currentAssets,
      currentLiabilities: y.currentLiabilities,
      totalAssets: y.totalAssets,
      grossProfit: y.grossProfit,
      histPe: null,
      histPb: null,
      sourceRef: "Yahoo Finance fundamentals-timeseries — deep-history fill (create-only for new years + null-cell merge fills; screener rows stay primary)",
    }));

    try {
      await db.financialYear.createMany({ data: rows });
    } catch {
      for (const r of rows) {
        await db.financialYear.create({ data: r }).catch(() => {

        });
      }
    }

    try {
      const prov = (company.dataProvenance ?? {}) as Record<string, unknown>;
      const parts: string[] = [];
      if (toAdd.length) {
        parts.push(
          ` Deep financial history extended: FY${toAdd[0].year}–FY${toAdd[toAdd.length - 1].year} (${toAdd.length} FY rows) ` +
            `inserted from Yahoo Finance fundamentals-timeseries (create-only for NEW years — existing screener.in-imported years stay primary; ` +
            `Yahoo carries no EBITDA/interest/tax detail for those years, shown as not available).`,
        );
      }
      if (filledFields > 0) {
        parts.push(
          ` Null-cell merge fills: ${filledFields} never-published cells (currentAssets/currentLiabilities/inventory/cash — screener.in serves no CA/CL split) ` +
            `filled into existing FY rows from the same Yahoo series — the 2-to-1 and acid tests now measure across the decade.`,
        );
      }
      if (prunedYears > 0) {
        parts.push(
          ` History cap: ${prunedYears} FY row(s) older than the ${DEEP_HISTORY_CAP_YEARS}-year cap (pre-FY${MIN_FY_YEAR}) pruned — ` +
            `the decade math needs 11 FY rows at most; nothing older is fetched or kept.`,
        );
      }
      const note = parts.join("");
      const methodology = typeof prov.methodology === "string" ? prov.methodology : "";
      const updated: Record<string, unknown> = {
        ...prov,
        methodology: (methodology + note).slice(0, 4000),
        deepHistory: {
          source: "Yahoo Finance fundamentals-timeseries",
          addedYears: toAdd.map((y) => y.year),
          yahooYearsServed: deep.length,
          nullCellsFilled: filledFields,
          prunedYearsBeforeCap: prunedYears,
          asOf: new Date().toISOString(),
        },
      };
      await db.company.update({
        where: { id: company.id },
        data: { dataProvenance: updated as unknown as import("@prisma/client").Prisma.InputJsonValue },
      });
    } catch (err) {
      console.warn(`[deep-history] ${t}: provenance note write failed:`, (err as Error).message?.slice(0, 120));
    }

    console.log(
      `[deep-history] ${t}: +${toAdd.length} FY rows (FY${toAdd[0].year}–FY${toAdd[toAdd.length - 1].year}) from Yahoo deep history${filledFields > 0 ? ` · ${filledFields} null cell(s) merged into existing rows` : ""}${prunedYears > 0 ? ` · ${prunedYears} pre-cap row(s) pruned` : ""}`,
    );
    return {
      ticker: t,
      ok: true,
      addedYears: toAdd.map((y) => y.year),
      yahooYears: deep.length,
      firstYear: deep[0]?.year ?? null,
      lastYear: deep[deep.length - 1]?.year ?? null,
      filledFields,
      prunedYears,
    };
  } catch (err) {
    return {
      ticker: t,
      ok: false,
      addedYears: [],
      yahooYears: 0,
      firstYear: null,
      lastYear: null,
      note: (err as Error).message?.slice(0, 120),
      transient: true,
    };
  }
}

export interface DeepHistoryBatchResult {
  processed: number;
  rowsInserted: number;
  results: DeepHistoryResult[];
}

const G = globalThis as typeof globalThis & {
  __ccDeepHistory?: {
    inFlight: Promise<DeepHistoryBatchResult> | null;
    schedulerArmed: boolean;
    attempted: Set<string>;

    bootDeferLogged?: boolean;

    queue?: string[];
    waiters?: Array<{ tickers: string[]; resolve: (r: DeepHistoryBatchResult) => void }>;
  };
};
G.__ccDeepHistory ??= { inFlight: null, schedulerArmed: false, attempted: new Set(), queue: [], waiters: [] };

G.__ccDeepHistory.queue ??= [];
G.__ccDeepHistory.waiters ??= [];
const S = G.__ccDeepHistory;

export function extendBatch(tickers: string[]): Promise<DeepHistoryBatchResult> {
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const myResult = new Promise<DeepHistoryBatchResult>((resolve) => {
    if (!clean.length) {
      resolve({ processed: 0, rowsInserted: 0, results: [] });
      return;
    }
    S.waiters!.push({ tickers: clean, resolve });
    S.queue!.push(...clean);
  });
  if (!S.inFlight && clean.length) startExtendLoop();
  return myResult;
}

function startExtendLoop(): void {
  if (S.inFlight) return;
  const run = (async (): Promise<DeepHistoryBatchResult> => {
    const resultsByTicker = new Map<string, DeepHistoryResult>();
    let rowsInserted = 0;
    const settleWaiters = () => {
      for (let i = S.waiters!.length - 1; i >= 0; i--) {
        const w = S.waiters![i];
        if (w.tickers.every((t) => resultsByTicker.has(t))) {
          S.waiters!.splice(i, 1);
          const results = w.tickers.map((t) => resultsByTicker.get(t)!);
          w.resolve({
            processed: results.length,
            rowsInserted: results.reduce((sum, r) => sum + r.addedYears.length, 0),
            results,
          });
        }
      }
    };
    while (S.queue!.length) {
      const t = S.queue!.shift()!;
      const r = await extendCompanyHistoryFromYahoo(t);
      if (!r.transient) S.attempted.add(t);
      resultsByTicker.set(t, r);
      rowsInserted += r.addedYears.length;
      settleWaiters();
    }
    settleWaiters();
    return { processed: resultsByTicker.size, rowsInserted, results: [...resultsByTicker.values()] };
  })();
  S.inFlight = run.finally(() => {
    S.inFlight = null;
    if (S.queue!.length) startExtendLoop();
  });
}

const DEEP_HISTORY_FY_TARGET = 12;

export async function pickDeepHistoryScope(limit: number): Promise<string[]> {
  try {
    const rows = await db.$queryRaw<Array<{ ticker: string; fyCount: bigint; marketCapCr: number | null }>>`
      SELECT c.ticker, COUNT(f.id) AS fyCount, c.marketCapCr
      FROM Company c LEFT JOIN FinancialYear f ON f.companyId = c.id
      GROUP BY c.id
      HAVING COUNT(f.id) < ${DEEP_HISTORY_FY_TARGET}
      ORDER BY (COUNT(f.id) < 5) DESC, (c.marketCapCr IS NULL), c.marketCapCr DESC
      LIMIT ${limit}`;
    return rows.map((r) => r.ticker);
  } catch {
    return [];
  }
}

async function pilotPass(): Promise<DeepHistoryBatchResult | null> {
  if (!(await autoFetchEnabled())) return null;

  const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.deepHistory);
  if (graceLeft > 0) {
    if (!S.bootDeferLogged) {
      S.bootDeferLogged = true;
      bootDeferNote("deep-history pilot", graceLeft);
    }
    return null;
  }
  const tickers = (await pickDeepHistoryScope(30)).filter((t) => !S.attempted.has(t));
  if (!tickers.length) return null;
  const res = await extendBatch(tickers);
  console.log(
    `[deep-history] pilot pass: ${res.processed} companies · ${res.rowsInserted} FY rows inserted`,
  );
  return res;
}

export function ensureDeepHistoryScheduler(): void {
  if (S.schedulerArmed) return;
  S.schedulerArmed = true;
  const TICK_MS = 10 * 60 * 1000;
  const timer = setInterval(() => {
    void pilotPass().catch((err: unknown) => {
      console.warn("[deep-history] pilot pass failed:", (err as Error).message?.slice(0, 160));
    });
  }, TICK_MS);
  if (typeof timer.unref === "function") timer.unref();
  setTimeout(() => {
    void pilotPass().catch(() => {});
  }, 120_000).unref?.();
}

export interface DeepHistoryStatus {
  companiesWithFinancials: number;
  companiesWithoutFinancials: number;
  companiesWithDeepFill: number;
  deepFilledYears: number;
  oldestFyYear: number | null;
  avgYearsPerCompany: number | null;
  lastBatchAt: string | null;
  capYears: number;
  minFyYear: number;
}

export async function getDeepHistoryStatus(): Promise<DeepHistoryStatus> {
  try {
    const [agg, deep] = await Promise.all([
      db.$queryRaw<Array<{ withFin: bigint; withoutFin: bigint; totalYears: bigint; oldest: number | null }>>`
        SELECT
          COUNT(*) FILTER (WHERE fyCount > 0) AS withFin,
          COUNT(*) FILTER (WHERE fyCount = 0) AS withoutFin,
          SUM(fyCount) AS totalYears,
          MIN(minYear) AS oldest
        FROM (
          SELECT c.id, COUNT(f.id) AS fyCount, MIN(f.year) AS minYear
          FROM Company c LEFT JOIN FinancialYear f ON f.companyId = c.id
          GROUP BY c.id
        )`,
      db.$queryRaw<Array<{ n: bigint; years: bigint }>>`
        SELECT COUNT(DISTINCT companyId) AS n, COUNT(*) AS years
        FROM FinancialYear
        WHERE sourceRef LIKE 'Yahoo Finance fundamentals-timeseries%'`,
    ]);
    const a = agg[0];
    const withFin = Number(a?.withFin ?? 0);
    const withoutFin = Number(a?.withoutFin ?? 0);
    const oldest = a?.oldest == null ? null : Number(a.oldest);
    return {
      companiesWithFinancials: withFin,
      companiesWithoutFinancials: withoutFin,
      companiesWithDeepFill: Number(deep[0]?.n ?? 0),
      deepFilledYears: Number(deep[0]?.years ?? 0),
      oldestFyYear: oldest,
      avgYearsPerCompany: withFin > 0 ? Math.round((Number(a?.totalYears ?? 0) / withFin) * 10) / 10 : null,
      lastBatchAt: null,
      capYears: DEEP_HISTORY_CAP_YEARS,
      minFyYear: MIN_FY_YEAR,
    };
  } catch {
    return {
      companiesWithFinancials: 0,
      companiesWithoutFinancials: 0,
      companiesWithDeepFill: 0,
      deepFilledYears: 0,
      oldestFyYear: null,
      avgYearsPerCompany: null,
      lastBatchAt: null,
      capYears: DEEP_HISTORY_CAP_YEARS,
      minFyYear: MIN_FY_YEAR,
    };
  }
}
