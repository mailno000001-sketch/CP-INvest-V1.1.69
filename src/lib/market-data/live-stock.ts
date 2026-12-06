import { getQuoteSummary, getChart, type ChartPoint } from "./yahoo";
import { getScreenerData, type ScreenerData } from "./screener";
import { getCompanyIntelligence, type CompanyIntelligence } from "./intelligence";
import { cached, TTL } from "./cache";
import { db } from "../db";
import {
  resolveYahooSymbol,
  ensureUniverse,
  UNIVERSE_BY_TICKER,
  sectorPeers,
} from "./universe";
import { crosscheckVerifiedFetch, type CrosscheckOutcome } from "@/lib/engine/crosscheck-engine";
import { numbersAgree } from "@/lib/engine/data-verification";
import { logVerification } from "./verification-service";

const CROSS_LOG_TTL_MS = 60 * 60_000;
const CROSS_LOG_MEMO = globalThis as typeof globalThis & { __ccDossierCrossLogAt?: Map<string, number> };
if (!CROSS_LOG_MEMO.__ccDossierCrossLogAt) CROSS_LOG_MEMO.__ccDossierCrossLogAt = new Map();

function crossLogDue(ticker: string, force: boolean): boolean {
  const memo = CROSS_LOG_MEMO.__ccDossierCrossLogAt!;
  const last = memo.get(ticker) ?? 0;
  const due = force || Date.now() - last >= CROSS_LOG_TTL_MS;
  if (due) memo.set(ticker, Date.now());
  return due;
}

export interface LiveStockDossier {
  ticker: string;
  name: string;
  yahooSymbol: string | null;
  sector: string | null;
  industry: string | null;
  about: string | null;
  website: string | null;
  exchange: "NSE" | "BSE" | null;
  quote: {
    price: number | null;
    change: number | null;
    changePct: number | null;
    dayHigh: number | null;
    dayLow: number | null;
    prevClose: number | null;
    volume: number | null;
    marketCapCr: number | null;
    week52High: number | null;
    week52Low: number | null;
    marketState: string | null;
    lastUpdated: string | null;

    priceSource: "live" | "screener" | "db-stale";

    lastKnownAt: string | null;
  };
  valuation: {
    trailingPE: number | null;
    forwardPE: number | null;
    priceToBook: number | null;
    dividendYieldPct: number | null;
    beta: number | null;
    epsTrailing: number | null;
    epsForward: number | null;
    bookValue: number | null;
  };
  financials: {
    profitMarginsPct: number | null;
    operatingMarginsPct: number | null;
    returnOnEquityPct: number | null;
    returnOnAssetsPct: number | null;
    revenueGrowthPct: number | null;
    earningsGrowthPct: number | null;
    totalCashCr: number | null;
    totalDebtCr: number | null;
    debtToEquity: number | null;
    freeCashflowCr: number | null;
    earningsQuarterlyGrowthPct: number | null;
  };
  analyst: {
    targetMean: number | null;
    targetHigh: number | null;
    targetLow: number | null;
    targetMedian: number | null;
    recommendation: string | null;
    numberOfAnalysts: number | null;
  };
  chart: { range: string; points: ChartPoint[] };
  screener: {
    available: boolean;
    note: string | null;
    url: string | null;
    ratios: ScreenerData["ratios"] | null;
    quarterly: ScreenerData["quarterly"] | null;
    profitLoss: ScreenerData["profitLoss"] | null;
    balanceSheet: ScreenerData["balanceSheet"] | null;
    cashFlow: ScreenerData["cashFlow"] | null;
    ratiosTable: ScreenerData["ratiosTable"] | null;
    shareholding: ScreenerData["shareholding"] | null;
    peers: ScreenerData["peers"];
    documents: ScreenerData["documents"];
  };
  intelligence: CompanyIntelligence | null;
  sources: { name: string; status: "ok" | "partial" | "unavailable"; note?: string }[];
  fetchedAt: string;
}

export async function buildLiveDossier(
  ticker: string,
  options?: { exchange?: "NSE" | "BSE"; withIntel?: boolean; range?: "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "max" },
): Promise<LiveStockDossier> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  await ensureUniverse();

  const resolution = await resolveYahooSymbol(t);

  const sym = resolution?.yahooSymbol ?? null;
  const exchange = options?.exchange ?? resolution?.exchange ?? null;
  const range = options?.range ?? "1y";
  const universeEntry = UNIVERSE_BY_TICKER.get(t) ?? null;

  const INTEL_DEADLINE_MS = 9_000;
  const intelLeg: Promise<CompanyIntelligence | null> =
    options?.withIntel === false
      ? Promise.resolve(null)
      : getCompanyIntelligence(t, universeEntry?.name ?? t).catch(() => null);

  const [quoteRes, summaryRes, chartRes, screenerRes, intelRes] = await Promise.allSettled([

    sym
      ? cached(`q:${sym}`, TTL.quote, () => import("./quote-fallback").then((m) => m.getQuotesReliable([sym])))
      : Promise.reject(new Error("no Yahoo symbol (unresolvable ticker)")),
    sym
      ? cached(`sum:${sym}`, TTL.fundamentals, () => getQuoteSummary(sym))
      : Promise.reject(new Error("no Yahoo symbol (unresolvable ticker)")),
    sym
      ? cached(`chart:${sym}:${range}`, TTL.chart, () => getChart(sym, range, "1d"))
      : Promise.reject(new Error("no Yahoo symbol (unresolvable ticker)")),
    cached(`scr:${t}`, TTL.fundamentals, () => getScreenerData(t)),
    Promise.race([
      intelLeg,
      new Promise<null>((resolve) => {
        const timer = setTimeout(() => resolve(null), INTEL_DEADLINE_MS);
        if (typeof timer === "object" && timer != null && "unref" in timer) {
          (timer as { unref(): void }).unref();
        }
      }),
    ]),
  ]);

  const quote = quoteRes.status === "fulfilled" ? quoteRes.value.value[0] ?? null : null;
  const summary = summaryRes.status === "fulfilled" ? summaryRes.value.value : null;
  const chartPts = chartRes.status === "fulfilled" ? chartRes.value.value : [];
  const screener =
    screenerRes.status === "fulfilled" ? ((screenerRes.value?.value ?? null) as ScreenerData | null) : null;

  const intel = intelRes.status === "fulfilled" ? ((intelRes.value ?? null) as CompanyIntelligence | null) : null;

  const scr = screener?.ratios ?? null;
  const screenerPB =
    scr && scr.currentPrice != null && scr.bookValue != null && scr.bookValue > 0
      ? scr.currentPrice / scr.bookValue
      : null;

  const quoteFields =
    quote?.price != null
      ? { price: quote.price, marketCapCr: quote.marketCapCr, week52High: quote.week52High, week52Low: quote.week52Low }
      : null;
  const screenerFields =
    scr?.currentPrice != null
      ? { price: scr.currentPrice, marketCapCr: scr.marketCapCr ?? null, week52High: scr.high52 ?? null, week52Low: scr.low52 ?? null }
      : null;
  const arbitrationNeeded =
    quoteFields != null &&
    screenerFields != null &&
    !numbersAgree(quoteFields.price as number, screenerFields.price as number, 2);

  let crossOutcome: CrosscheckOutcome | null = null;
  if (quoteFields != null || screenerFields != null) {
    crossOutcome = await crosscheckVerifiedFetch({
      entityKey: t,
      legs: [
        { sourceId: quote?.sourceTier ?? "yahoo", fetch: async () => quoteFields },
        { sourceId: "screener-in", fetch: async () => screenerFields },
        {
          sourceId: "tradingview",
          fetch: async () => {
            if (!arbitrationNeeded) return null;
            try {
              const mod = await import("./tradingview");
              const tv = await cached(`tvq:${t}`, 10 * 60_000, () => mod.tradingViewQuotes([t]));
              const best = mod.tradingViewBestByTicker(tv.value).get(t) ?? null;
              return best?.price != null
                ? { price: best.price, marketCapCr: best.marketCapCr ?? null, week52High: best.week52High ?? null, week52Low: best.week52Low ?? null }
                : null;
            } catch {
              return null;
            }
          },
        },
        {
          sourceId: "google-finance",
          fetch: async () => {
            if (!arbitrationNeeded) return null;
            try {
              const gf = await cached(`gfq:${t}`, 6 * 3600_000, () =>
                import("./google-finance").then((m) => m.googleFinanceQuote(t, exchange ?? "NSE")),
              );
              return gf.value?.price != null
                ? { price: gf.value.price, marketCapCr: null, week52High: gf.value.week52High ?? null, week52Low: gf.value.week52Low ?? null }
                : null;
            } catch {
              return null;
            }
          },
        },
      ],
    });
  }

  const sources: LiveStockDossier["sources"] = [];

  let priceSource: LiveStockDossier["quote"]["priceSource"] = "live";
  let lastKnownAt: string | null = null;
  let fallbackPrice = quote?.price ?? null;
  let fallbackMcap = quote?.marketCapCr ?? null;
  let fallbackW52H = quote?.week52High ?? null;
  let fallbackW52L = quote?.week52Low ?? null;
  if (fallbackPrice == null) {
    priceSource = scr?.currentPrice != null ? "screener" : "live";
    fallbackPrice = scr?.currentPrice ?? null;
    fallbackMcap = fallbackMcap ?? scr?.marketCapCr ?? summary?.quote?.marketCapCr ?? null;
    fallbackW52H = fallbackW52H ?? scr?.high52 ?? null;
    fallbackW52L = fallbackW52L ?? scr?.low52 ?? null;
  }
  if (fallbackPrice == null) {
    try {
      const ls = await db.liveStock.findUnique({ where: { ticker: t } });
      if (ls?.price != null) {
        fallbackPrice = ls.price;
        fallbackMcap = fallbackMcap ?? ls.marketCapCr;
        fallbackW52H = fallbackW52H ?? ls.week52High;
        fallbackW52L = fallbackW52L ?? ls.week52Low;
        lastKnownAt = ls.updatedAt.toISOString();
        priceSource = "db-stale";
      } else {
        const pt = await db.stockPricePoint.findFirst({
          where: { ticker: t },
          orderBy: { dateKey: "desc" },
        });
        if (pt) {
          fallbackPrice = pt.close;
          lastKnownAt = pt.dateKey;
          priceSource = "db-stale";
        }
      }
    } catch (err) {
      console.debug("live-stock fallback read:", err);
    }
  }

  const quoteSrc =
    quote?.sourceTier === "tradingview"
      ? "TradingView (live quote — Yahoo tier unavailable)"
      : quote?.sourceTier === "google-finance"
        ? "Google Finance (live quote — Yahoo + TradingView tiers unavailable)"
        : "Yahoo Finance (live quote)";

  let crossNote = "";
  if (crossOutcome && crossOutcome.verdict === "VERIFIED") {
    crossNote = `Price cross-verified across ${crossOutcome.confirmedBy.length} independent sources (${crossOutcome.confirmedBy.join(" + ")}) — agreed within 2%`;
    if (crossLogDue(t, false)) {
      void logVerification({
        entityKind: "stock-quote",
        entityKey: t,
        verdict: "VERIFIED",
        field: "price",
        reason: crossOutcome.reason,
        values: { primary: crossOutcome.servedBy ?? undefined, confirmedBy: crossOutcome.confirmedBy.join(", ") },
      });
    }
  } else if (crossOutcome && crossOutcome.verdict === "PARTIAL") {
    crossNote = `Price cross-verified (${crossOutcome.confirmedBy.join(" + ")}); lagging derived fields kept primary: ${crossOutcome.lagging.join(", ")}`;
    if (crossLogDue(t, false)) {
      void logVerification({
        entityKind: "stock-quote",
        entityKey: t,
        verdict: "PARTIAL",
        field: "price",
        reason: crossOutcome.reason,
        values: { primary: crossOutcome.servedBy ?? undefined, confirmedBy: crossOutcome.confirmedBy.join(", ") },
      });
    }
  } else if (crossOutcome && crossOutcome.verdict === "REPAIRED" && crossOutcome.accepted.price != null) {
    fallbackPrice = crossOutcome.accepted.price;
    fallbackMcap = crossOutcome.accepted.marketCapCr ?? fallbackMcap;
    fallbackW52H = crossOutcome.accepted.week52High ?? fallbackW52H;
    fallbackW52L = crossOutcome.accepted.week52Low ?? fallbackW52L;
    crossNote = `Price AUTO-REPAIRED via ${crossOutcome.servedBy} (2-of-3 majority — the original ${crossOutcome.dissentBy.join(", ")} value was the outlier; repaired value ${crossOutcome.accepted.price})`;
    if (crossLogDue(t, true)) {
      void logVerification({
        entityKind: "stock-quote",
        entityKey: t,
        verdict: "VERIFIED",
        field: "price",
        reason: `auto-repair: ${crossOutcome.reason}`,
        values: { repairedBy: crossOutcome.servedBy ?? undefined, dissent: crossOutcome.dissentBy.join(", ") },
      });
    }
  } else if (crossOutcome && crossOutcome.verdict === "REJECTED") {
    crossNote = `Price conflict between independent sources (${crossOutcome.reason}) — the primary value is kept for display and NEVER written unverified`;
    if (crossLogDue(t, true)) {
      void logVerification({
        entityKind: "stock-quote",
        entityKey: t,
        verdict: "REJECTED",
        field: "price",
        reason: crossOutcome.reason,
        values: { primary: crossOutcome.servedBy ?? undefined, dissent: crossOutcome.dissentBy.join(", ") },
      });
    }
  }

  sources.push(
    quote && quote.price != null
      ? { name: quoteSrc, status: "ok", ...(crossNote ? { note: crossNote } : {}) }
      : priceSource === "db-stale"
        ? {
            name: "Local database (last known price)",
            status: "partial",
            note: `Live quote unavailable — serving the last known price recorded ${lastKnownAt?.slice(0, 10) ?? "earlier"} (offline-safe, honestly stale)`,
          }
        : { name: "Live quote (all tiers)", status: "unavailable", note: "Quote fetch failed on every tier (Yahoo, TradingView, Google)" },
  );
  sources.push(
    summary ? { name: "Yahoo fundamentals/analyst", status: "ok" } : { name: "Yahoo fundamentals/analyst", status: "unavailable" },
  );
  sources.push(
    chartPts.length ? { name: "Yahoo price history", status: "ok" } : { name: "Yahoo price history", status: "unavailable" },
  );
  sources.push(
    screener && screener.profitLoss.rows.length
      ? { name: "Screener.in (10y statements)", status: "ok" }
      : { name: "Screener.in (10y statements)", status: screener ? "partial" : "unavailable", note: screener?.name ? undefined : "Page fetch failed" },
  );
  if (options?.withIntel !== false) {
    sources.push(
      intel
        ? { name: "Live news & intelligence", status: "ok" }
        : {
            name: "Live news & intelligence",
            status: "unavailable",
            note: "Live search is slow or rate-limited right now — price, statements and fundamentals below are fresh; reopen or refresh in a few minutes for the news/orders/plans briefing.",
          },
    );
  }

  return {
    ticker: t,
    name: summary?.quote?.name ?? screener?.name ?? universeEntry?.name ?? t,
    yahooSymbol: sym,
    sector: summary?.profile.sector ?? universeEntry?.sector ?? null,
    industry: summary?.profile.industry ?? null,
    about: summary?.profile.description ?? screener?.about ?? null,
    website: summary?.profile.website ?? screener?.website ?? null,
    exchange,
    quote: {
      price: fallbackPrice,
      change: quote?.change ?? null,
      changePct: quote?.changePct ?? null,
      dayHigh: quote?.dayHigh ?? null,
      dayLow: quote?.dayLow ?? null,
      prevClose: quote?.prevClose ?? null,
      volume: quote?.volume ?? null,
      marketCapCr: fallbackMcap,
      week52High: fallbackW52H,
      week52Low: fallbackW52L,
      marketState: quote?.marketState ?? null,
      lastUpdated: quote?.lastUpdated ?? null,
      priceSource,
      lastKnownAt,
    },
    valuation: {

      trailingPE: scr?.stockPE ?? summary?.fundamentals.trailingPE ?? null,
      forwardPE: summary?.fundamentals.forwardPE ?? null,
      priceToBook: screenerPB ?? summary?.fundamentals.priceToBook ?? null,
      dividendYieldPct: scr?.dividendYieldPct ?? summary?.fundamentals.dividendYieldPct ?? null,
      beta: summary?.fundamentals.beta ?? null,
      epsTrailing: summary?.fundamentals.epsTrailing ?? null,
      epsForward: summary?.fundamentals.epsForward ?? null,
      bookValue: scr?.bookValue ?? summary?.fundamentals.bookValue ?? null,
    },
    financials: {
      profitMarginsPct: summary?.fundamentals.profitMarginsPct ?? null,
      operatingMarginsPct: summary?.fundamentals.operatingMarginsPct ?? null,
      returnOnEquityPct: scr?.roePct ?? summary?.fundamentals.returnOnEquityPct ?? null,
      returnOnAssetsPct: summary?.fundamentals.returnOnAssetsPct ?? null,
      revenueGrowthPct: summary?.fundamentals.revenueGrowthPct ?? null,
      earningsGrowthPct: summary?.fundamentals.earningsGrowthPct ?? null,
      totalCashCr: summary?.fundamentals.totalCashCr ?? null,
      totalDebtCr: summary?.fundamentals.totalDebtCr ?? null,
      debtToEquity: summary?.fundamentals.debtToEquity ?? null,
      freeCashflowCr: summary?.fundamentals.freeCashflowCr ?? null,
      earningsQuarterlyGrowthPct: summary?.fundamentals.earningsQuarterlyGrowthPct ?? null,
    },
    analyst: summary?.analyst ?? {
      targetMean: null,
      targetHigh: null,
      targetLow: null,
      targetMedian: null,
      recommendation: null,
      numberOfAnalysts: null,
    },
    chart: { range, points: chartPts },
    screener: {
      available: Boolean(screener && screener.profitLoss.rows.length),
      note: screener ? null : "Screener.in page unavailable for this symbol (may be BSE-only or renamed).",
      url: screener?.url ?? `https://screener.in/company/${t}/`,
      ratios: screener?.ratios ?? null,
      quarterly: screener?.quarterly ?? null,
      profitLoss: screener?.profitLoss ?? null,
      balanceSheet: screener?.balanceSheet ?? null,
      cashFlow: screener?.cashFlow ?? null,
      ratiosTable: screener?.ratiosTable ?? null,
      shareholding: screener?.shareholding ?? null,
      peers: screener?.peers?.length
        ? screener.peers
        : sectorPeers(t, 10).map((p) => ({ ticker: p.ticker, name: p.name })),
      documents: screener?.documents ?? [],
    },
    intelligence: intel,
    sources,
    fetchedAt: new Date().toISOString(),
  };
}
