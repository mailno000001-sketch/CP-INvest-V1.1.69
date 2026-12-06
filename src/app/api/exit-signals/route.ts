import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildTickerContext, validThesisStatus, type TickerContext } from "@/lib/exit-signal-context";
import { buildExitSignal, EXIT_SIGNALS_DISCLAIMER, type ExitSignalResult, type ThesisStatusForExit } from "@/lib/engine/exit-signals";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export interface ExitSignalItem {
  kind: "HOLDING" | "WATCHLIST";

  holdingId?: string;
  portfolioId?: string;
  ticker: string;
  name: string;
  signal: ExitSignalResult["signal"];
  conviction: ExitSignalResult["conviction"];
  holdHorizonMonths: number | null;
  reasons: string[];
  plainEnglish: string;
  underlying: {
    predictionBasePct: number | null;
    predictionConfidence: string | null;
    thesisStatus: ThesisStatusForExit | null;
    technicalTrend: string | null;
    valuation: string | null;
  };
}

export async function GET() {
  try {

    const [holdings, watchItems] = await Promise.all([
      db.holding.findMany({
        where: { archivedAt: null },
        include: {
          company: { select: { id: true, ticker: true, name: true } },
          reviews: { select: { date: true, status: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      db.watchlistItem.findMany({
        where: { kind: "STOCK" },
        select: { ticker: true, name: true },
        orderBy: { addedAt: "asc" },
      }),
    ]);

    const ctxCache = new Map<string, TickerContext>();
    const ctxOf = async (ticker: string): Promise<TickerContext> => {
      let ctx = ctxCache.get(ticker);
      if (!ctx) {
        ctx = await buildTickerContext(ticker);
        ctxCache.set(ticker, ctx);
      }
      return ctx;
    };

    const items: ExitSignalItem[] = [];

    for (const h of holdings) {
      const ticker = h.company?.ticker;
      if (!ticker) continue;
      let ctx: TickerContext;
      try {
        ctx = await ctxOf(ticker);
      } catch (e) {
        const d = degradedItem("HOLDING", ticker, h.company?.name ?? ticker, (e as Error).message);
        d.holdingId = h.id;
        d.portfolioId = h.portfolioId;
        items.push(d);
        continue;
      }

      const sortedReviews = [...(h.reviews ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));
      const latest = sortedReviews[0];
      const thesisStatus = validThesisStatus(latest?.status);
      const holdingDays =
        h.purchaseDate != null
          ? Math.max(0, Math.round((Date.now() - new Date(h.purchaseDate).getTime()) / 86_400_000))
          : null;

      const result = buildExitSignal({
        ticker,
        holdingDays,
        thesisStatus,
        predictionDirection: {
          basePct12m: ctx.predictionBasePct,
          confidence: ctx.predictionConfidence,
        },
        technicalTrend: ctx.technicalTrend,
        valuationVerdict: ctx.valuationVerdict as "Cheap" | "Fair" | "Expensive" | null,
        scoreTrendPct: ctx.scoreTrendPct,
        alertsActive: ctx.alerts,
        coffeeCanStatus: ctx.coffeeCanStatus as "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null,
        realizedVolPct: ctx.realizedVolPct,
      });
      items.push({
        kind: "HOLDING",
        holdingId: h.id,
        portfolioId: h.portfolioId,
        ticker,
        name: h.company?.name ?? ticker,
        ...pickResult(result),
        underlying: {
          predictionBasePct: ctx.predictionBasePct,
          predictionConfidence: ctx.predictionConfidence,
          thesisStatus,
          technicalTrend: ctx.technicalTrend?.trend ?? null,
          valuation: ctx.valuationVerdict,
        },
      });
    }

    for (const w of watchItems) {
      let ctx: TickerContext;
      try {
        ctx = await ctxOf(w.ticker);
      } catch (e) {
        items.push(degradedItem("WATCHLIST", w.ticker, w.name, (e as Error).message));
        continue;
      }
      const result = buildExitSignal({
        ticker: w.ticker,
        thesisStatus: null,
        predictionDirection: {
          basePct12m: ctx.predictionBasePct,
          confidence: ctx.predictionConfidence,
        },
        technicalTrend: ctx.technicalTrend,
        valuationVerdict: ctx.valuationVerdict as "Cheap" | "Fair" | "Expensive" | null,
        scoreTrendPct: ctx.scoreTrendPct,
        alertsActive: ctx.alerts,
        coffeeCanStatus: ctx.coffeeCanStatus as "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null,
        realizedVolPct: ctx.realizedVolPct,
      });
      items.push({
        kind: "WATCHLIST",
        ticker: w.ticker,
        name: w.name,
        ...pickResult(result),
        underlying: {
          predictionBasePct: ctx.predictionBasePct,
          predictionConfidence: ctx.predictionConfidence,
          thesisStatus: null,
          technicalTrend: ctx.technicalTrend?.trend ?? null,
          valuation: ctx.valuationVerdict,
        },
      });
    }

    const bySignal: Record<string, number> = {};
    for (const it of items) bySignal[it.signal] = (bySignal[it.signal] ?? 0) + 1;

    return NextResponse.json({
      items,
      computedAt: new Date().toISOString(),
      disclaimer: EXIT_SIGNALS_DISCLAIMER,
      counts: {
        holdings: items.filter((i) => i.kind === "HOLDING").length,
        watchlist: items.filter((i) => i.kind === "WATCHLIST").length,
        bySignal,
      },
    });
  } catch (err) {
    console.error("exit-signals error", err);
    return NextResponse.json({ ok: false, error: "Exit signals failed" }, { status: 500 });
  }
}

function pickResult(r: ExitSignalResult) {
  return {
    signal: r.signal,
    conviction: r.conviction,
    holdHorizonMonths: r.holdHorizonMonths,
    reasons: [...r.reasons],
    plainEnglish: r.plainEnglish,
  };
}

function degradedItem(kind: "HOLDING" | "WATCHLIST", ticker: string, name: string, err: string): ExitSignalItem {
  return {
    kind,
    ticker,
    name,
    signal: "REVIEW SOON",
    conviction: "low",
    holdHorizonMonths: null,
    reasons: [
      `signal computation failed for this ticker (${err.slice(0, 120)}) — treated as a data gap, never a guessed HOLD`,
    ],
    plainEnglish: `The signal for ${ticker} could not be computed right now — review once the data is available.`,
    underlying: {
      predictionBasePct: null,
      predictionConfidence: null,
      thesisStatus: null,
      technicalTrend: null,
      valuation: null,
    },
  };
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body?.action !== "research") {
      return NextResponse.json({ ok: false, error: 'Expected { action: "research" }' }, { status: 400 });
    }
    const { sweepUserListResearch, countUserListResearchPending } = await import(
      "@/lib/market-data/user-list-research"
    );
    const sweep = await sweepUserListResearch({ force: true });
    const pendingAfter = await countUserListResearchPending().catch(() => 0);
    return NextResponse.json({
      ok: true,
      action: "research",
      sweep: {
        tickers: sweep.tickers,
        refreshed: sweep.refreshed,
        alreadyFresh: sweep.alreadyFresh,
        remaining: sweep.remaining,
        refreshes: sweep.refreshes,
        error: sweep.error,
      },
      pendingAfter,
      note:
        sweep.error != null
          ? `The research pass hit an error: ${sweep.error}`
          : sweep.refreshed === 0 && sweep.tickers > 0
            ? `All ${sweep.tickers} dossiers on your list are fresh (< 24 h) — zero tokens spent. The next scheduled refresh comes with the 2-hourly sweep.`
            : sweep.remaining > 0
              ? `${sweep.refreshed} dossier${sweep.refreshed === 1 ? "" : "s"} refreshed now; ${sweep.remaining} more are queued — press again or wait for the 2-hourly auto sweep.`
              : `${sweep.refreshed} dossier${sweep.refreshed === 1 ? "" : "s"} refreshed — your whole list is now fresh.`,
    });
  } catch (err) {
    console.error("exit-signals research action failed", err);
    return NextResponse.json({ ok: false, error: "Research sweep failed" }, { status: 500 });
  }
}
