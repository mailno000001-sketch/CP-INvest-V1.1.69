import { db } from "@/lib/db";
import {
  getEntityFlags,
  nextFlagStates,
  persistFlagUpdates,
  planMultiSourceFetch,
  sourceIdForUrlKind,
  STOCK_FIELDS,
  type FetchPlan,
  type FlagUpdatePlan,
  type SourceFlagLite,
  type SourceOutcome,
} from "@/lib/market-data/source-registry";

export function planStockSourceFetch(
  ticker: string,
  flags: SourceFlagLite[],
  dbHas: string[],
  mode: "gap-fill" | "refresh" = "gap-fill",
  nowMs: number = Date.now(),
): FetchPlan {
  return planMultiSourceFetch({
    kind: "stock",
    entityKey: ticker.trim().toUpperCase(),
    requiredFields: [...STOCK_FIELDS],
    flags,
    dbHas,
    nowMs,
    mode,
  });
}

export interface StockDbContext {
  ticker: string;
  company: { id: string; dataProvenance: unknown } | null;
  financialYears: number;
  liveStock: { price: number | null; feed: string | null; yahooSymbol: string | null } | null;
  researchResult: { deepJson: string | null; verdict: string | null } | null;

  deepResearchRow: { refreshedAt: Date } | null;
}

async function loadStockDbContext(ticker: string): Promise<StockDbContext> {
  const t = ticker.trim().toUpperCase();
  let company: StockDbContext["company"] = null;
  try {
    company = await db.company.findUnique({ where: { ticker: t }, select: { id: true, dataProvenance: true } });
  } catch {
    company = null;
  }
  let financialYears = 0;
  if (company) {
    try {
      financialYears = await db.financialYear.count({ where: { companyId: company.id } });
    } catch {
      financialYears = 0;
    }
  }
  let liveStock: StockDbContext["liveStock"] = null;
  try {
    liveStock = await db.liveStock.findUnique({
      where: { ticker: t },
      select: { price: true, feed: true, yahooSymbol: true },
    });
  } catch {
    liveStock = null;
  }
  let researchResult: StockDbContext["researchResult"] = null;
  try {
    researchResult = await db.researchResult.findUnique({
      where: { ticker: t },
      select: { deepJson: true, verdict: true },
    });
  } catch {
    researchResult = null;
  }
  let deepResearchRow: StockDbContext["deepResearchRow"] = null;
  try {
    deepResearchRow = await db.deepResearchRow.findUnique({
      where: { ticker: t },
      select: { refreshedAt: true },
    });
  } catch {
    deepResearchRow = null;
  }
  return { ticker: t, company, financialYears, liveStock, researchResult, deepResearchRow };
}

export function stockDbHasFrom(ctx: StockDbContext): string[] {
  const has = new Set<string>();
  if (ctx.company) has.add("profile");
  if (ctx.financialYears > 0) {
    has.add("fundamentals");
    has.add("shareholding");
  }
  if (ctx.liveStock?.price != null) has.add("quote");
  if (ctx.deepResearchRow != null) has.add("deepDossier");
  return [...has];
}

export async function getStockFetchPlan(ticker: string): Promise<FetchPlan> {
  const t = ticker.trim().toUpperCase();
  const [flags, dbHas] = await Promise.all([
    getEntityFlags("stock", t).catch(() => [] as SourceFlagLite[]),
    computeStockDbHas(t),
  ]);
  return planStockSourceFetch(t, flags, dbHas);
}

export async function computeStockDbHas(ticker: string): Promise<string[]> {
  return stockDbHasFrom(await loadStockDbContext(ticker));
}

export function stockResearchOutcomes(args: {
  sourceUrls: string[];
  deepDossierServed: boolean;
  newsServed: boolean;
  ctx: StockDbContext;
}): SourceOutcome[] {

  const groups = new Map<string, string[]>();
  for (const url of args.sourceUrls) {
    if (typeof url !== "string" || !url) continue;
    const id = sourceIdForUrlKind(url, "stock") ?? "ai-web";
    const list = groups.get(id);
    if (list) list.push(url);
    else groups.set(id, [url]);
  }

  if ((args.deepDossierServed || args.newsServed) && !groups.has("ai-web")) {
    groups.set("ai-web", []);
  }

  const merged = new Map<string, SourceOutcome>();
  const add = (sourceId: string, servedFields: string[], sourceUrl: string | null) => {
    if (servedFields.length === 0) return;
    const prior = merged.get(sourceId);
    if (!prior) {
      merged.set(sourceId, { sourceId, ok: true, servedFields, sourceUrl });
      return;
    }
    prior.servedFields = [...new Set([...prior.servedFields, ...servedFields])];
    prior.sourceUrl = prior.sourceUrl ?? sourceUrl;
  };

  for (const [sourceId, urls] of groups) {
    const servedFields: string[] = [];
    if (args.newsServed) servedFields.push("news");
    if (sourceId === "ai-web" && args.deepDossierServed) servedFields.push("deepDossier");
    add(sourceId, servedFields, urls[0] ?? null);
  }

  const prov = (args.ctx.company?.dataProvenance ?? {}) as { source?: string };
  if (/screener/i.test(prov.source ?? "") && args.ctx.financialYears > 0) {
    add(
      "screener-in",
      ["fundamentals", "shareholding", "profile"],
      `https://www.screener.in/company/${args.ctx.ticker}/`,
    );
  }

  const feed = args.ctx.liveStock?.feed ?? null;
  if (args.ctx.liveStock?.price != null && (feed === "tt" || feed === "yahoo")) {
    const yahooSymbol = args.ctx.liveStock?.yahooSymbol ?? null;
    add(
      feed === "tt" ? "tickertape" : "yahoo",
      ["quote"],
      feed === "yahoo" && yahooSymbol ? `https://finance.yahoo.com/quote/${yahooSymbol}` : null,
    );
  }

  return [...merged.values()];
}

export async function recordStockResearchSources(args: {
  ticker: string;
  companyName: string;
  sourceUrls: string[];
  deepDossierServed: boolean;
  newsServed: boolean;
  nowMs?: number;
}): Promise<FlagUpdatePlan | null> {
  try {
    const t = args.ticker.trim().toUpperCase();
    const nowMs = args.nowMs ?? Date.now();
    const [flags, ctx] = await Promise.all([
      getEntityFlags("stock", t).catch(() => [] as SourceFlagLite[]),
      loadStockDbContext(t),
    ]);
    const outcomes = stockResearchOutcomes({
      sourceUrls: args.sourceUrls,
      deepDossierServed: args.deepDossierServed,
      newsServed: args.newsServed,
      ctx,
    });
    if (outcomes.length === 0) return null;
    const plan = planStockSourceFetch(t, flags, stockDbHasFrom(ctx), "gap-fill", nowMs);
    const update = nextFlagStates({
      requiredFields: [...STOCK_FIELDS],
      flags,
      outcomes,
      plan,
      nowMs,

      aiSearchesUsed: 6,
    });
    await persistFlagUpdates({ kind: "stock", entityKey: t, entityName: args.companyName, update });
    return update;
  } catch (err) {
    console.warn(
      `[stock-flags] research writeback failed for ${args.ticker} (non-fatal):`,
      err instanceof Error ? err.message.slice(0, 120) : String(err),
    );
    return null;
  }
}

export async function recordStockImportSources(args: {
  ticker: string;
  companyName: string;
  screenerOk: boolean;
  screenerUrl?: string | null;
  yahooServedFields?: string[];
  yahooUrl?: string | null;

  quoteSourceId?: "yahoo" | "tradingview" | "google-finance";
  nowMs?: number;
}): Promise<FlagUpdatePlan | null> {
  try {
    const t = args.ticker.trim().toUpperCase();
    const nowMs = args.nowMs ?? Date.now();
    const yahooFields = (args.yahooServedFields ?? []).filter(
      (f): f is (typeof STOCK_FIELDS)[number] =>
        typeof f === "string" && (STOCK_FIELDS as readonly string[]).includes(f),
    );

    const quoteSourceId = args.quoteSourceId ?? "yahoo";
    const nonQuoteYahooFields = yahooFields.filter((f) => f !== "quote");
    const quoteServed = yahooFields.includes("quote");
    if (!args.screenerOk && yahooFields.length === 0) return null;
    const [flags, ctx] = await Promise.all([
      getEntityFlags("stock", t).catch(() => [] as SourceFlagLite[]),
      loadStockDbContext(t),
    ]);
    const outcomes: SourceOutcome[] = [];
    if (args.screenerOk) {
      outcomes.push({
        sourceId: "screener-in",
        ok: true,
        servedFields: ["fundamentals", "shareholding", "profile"],
        sourceUrl: args.screenerUrl ?? null,
      });
    }
    if (nonQuoteYahooFields.length > 0 || (quoteServed && quoteSourceId === "yahoo")) {

      const served = quoteServed && quoteSourceId === "yahoo" ? [...nonQuoteYahooFields, "quote"] : nonQuoteYahooFields;
      outcomes.push({ sourceId: "yahoo", ok: true, servedFields: [...new Set(served)], sourceUrl: args.yahooUrl ?? null });
    }
    if (quoteServed && quoteSourceId !== "yahoo") {

      const url =
        quoteSourceId === "tradingview"
          ? "https://in.tradingview.com/symbols/"
          : "https://www.google.com/finance/";
      outcomes.push({ sourceId: quoteSourceId, ok: true, servedFields: ["quote"], sourceUrl: url });
    }
    const plan = planStockSourceFetch(t, flags, stockDbHasFrom(ctx), "gap-fill", nowMs);
    const update = nextFlagStates({
      requiredFields: [...STOCK_FIELDS],
      flags,
      outcomes,
      plan,
      nowMs,
    });
    await persistFlagUpdates({ kind: "stock", entityKey: t, entityName: args.companyName, update });
    return update;
  } catch (err) {
    console.warn(
      `[stock-flags] import writeback failed for ${args.ticker} (non-fatal):`,
      err instanceof Error ? err.message.slice(0, 120) : String(err),
    );
    return null;
  }
}

