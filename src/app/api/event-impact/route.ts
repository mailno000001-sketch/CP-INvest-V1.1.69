import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  aggregateEventImpacts,
  computeEventImpact,
  IMPACT_HORIZON_DAYS,
  HORIZON_MATCH_TOLERANCE_DAYS,
  type EventForImpact,
  type EventKind,
  type EventPriceImpact,
  type PricePointLite,
} from "@/lib/engine/event-price-impact";
import { backfillTickerPriceHistory, backfillBenchmark, markAutoRun } from "@/lib/market-data/price-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const limit = Math.min(400, Math.max(10, Number(url.searchParams.get("limit") ?? 120) || 120));

    const benchmarkRows = await db.stockPricePoint.findMany({
      where: { ticker: "NIFTYBEES" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    const benchmark: PricePointLite[] = benchmarkRows.map((p) => ({ dateKey: p.dateKey, close: p.close }));

    if (ticker) {

      const [orders, trades, actions] = await Promise.all([
        db.orderWin.findMany({
          where: { ticker },
          orderBy: { occurredAt: "desc" },
          take: limit,
          select: { id: true, title: true, occurredAt: true, url: true, valueCr: true },
        }),
        db.sastTrade.findMany({
          where: { ticker },
          orderBy: { occurredAt: "desc" },
          take: limit,
          select: { id: true, title: true, occurredAt: true, sourceUrl: true, person: true, type: true, valueCr: true },
        }),
        db.corporateActionRow.findMany({
          where: { ticker },
          orderBy: { occurredAt: "desc" },
          take: limit,
          select: { id: true, title: true, occurredAt: true, sourceUrl: true, kind: true },
        }),
      ]);

      const events: EventForImpact[] = [
        ...orders.map((o) => ({
          kind: "order" as EventKind,
          ticker,
          eventMs: o.occurredAt.getTime(),
          label: o.title.slice(0, 200),
          url: o.url,
          id: `order:${o.id}`,
        })),
        ...trades.map((t) => ({
          kind: (t.type === "SELL" ? "insider-sell" : "insider-buy") as EventKind,
          ticker,
          eventMs: t.occurredAt.getTime(),
          label: `${t.person}${t.valueCr != null ? ` — ₹${t.valueCr} cr` : ""}: ${t.title}`.slice(0, 200),
          url: t.sourceUrl,
          id: `sast:${t.id}`,
        })),
        ...actions.map((a) => ({
          kind: "corporate-action" as EventKind,
          ticker,
          eventMs: a.occurredAt.getTime(),
          label: `${a.kind}: ${a.title}`.slice(0, 200),
          url: a.sourceUrl,
          id: `ca:${a.id}`,
        })),
      ].sort((a, b) => b.eventMs - a.eventMs);

      const pointCount = await db.stockPricePoint.count({ where: { ticker } });
      let backfillNote: string | null = null;
      if (pointCount < 30) {
        markAutoRun();
        const [stockRes] = await Promise.all([
          backfillTickerPriceHistory(ticker),
          benchmark.length > 0 ? Promise.resolve({ pointsWritten: 0 }) : backfillBenchmark(),
        ]);
        if (stockRes.pointsWritten > 0) {
          backfillNote = `Price history backfilled for the study: +${stockRes.pointsWritten} daily closes.`;
          console.log(`[event-impact] lazy price backfill: ${ticker} +${stockRes.pointsWritten} closes`);
        } else if (!stockRes.ok) {
          backfillNote = `Price history could not be fetched for ${ticker} (${stockRes.note ?? "source unavailable"}) — the study waits for stored prices.`;
        }
      }
      const seriesRows = await db.stockPricePoint.findMany({
        where: { ticker },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      const series: PricePointLite[] = seriesRows.map((p) => ({ dateKey: p.dateKey, close: p.close }));

      const impacts: EventPriceImpact[] = events.map((e) => computeEventImpact(e, series, benchmark));
      const skippedByKind: Record<string, number> = {};
      for (const i of impacts) {
        if (i.baseClose == null) skippedByKind[i.event.kind] = (skippedByKind[i.event.kind] ?? 0) + 1;
      }
      const baseRates = aggregateEventImpacts(
        impacts.filter((i) => i.baseClose != null),
        skippedByKind,
      );
      return NextResponse.json({
        ok: true,
        ticker,
        events: events.length,
        studied: impacts.filter((i) => i.baseClose != null).length,
        skipped: events.length - impacts.filter((i) => i.baseClose != null).length,
        pricePoints: series.length,
        backfillNote,
        impacts,
        baseRates,
      });
    }

    const [orders, trades, actions] = await Promise.all([
      db.orderWin.findMany({
        where: { ticker: { not: null } },
        orderBy: { occurredAt: "desc" },
        take: limit,
        select: { id: true, ticker: true, title: true, occurredAt: true, url: true },
      }),
      db.sastTrade.findMany({
        where: { ticker: { not: null } },
        orderBy: { occurredAt: "desc" },
        take: limit,
        select: { id: true, ticker: true, title: true, occurredAt: true, sourceUrl: true, person: true, type: true },
      }),
      db.corporateActionRow.findMany({
        where: { ticker: { not: null } },
        orderBy: { occurredAt: "desc" },
        take: limit,
        select: { id: true, ticker: true, title: true, occurredAt: true, sourceUrl: true, kind: true },
      }),
    ]);
    const events: EventForImpact[] = [
      ...orders.map((o) => ({ kind: "order" as EventKind, ticker: o.ticker!, eventMs: o.occurredAt.getTime(), label: o.title.slice(0, 200), url: o.url, id: `order:${o.id}` })),
      ...trades.map((t) => ({ kind: (t.type === "SELL" ? "insider-sell" : "insider-buy") as EventKind, ticker: t.ticker!, eventMs: t.occurredAt.getTime(), label: `${t.person}: ${t.title}`.slice(0, 200), url: t.sourceUrl, id: `sast:${t.id}` })),
      ...actions.map((a) => ({ kind: "corporate-action" as EventKind, ticker: a.ticker!, eventMs: a.occurredAt.getTime(), label: `${a.kind}: ${a.title}`.slice(0, 200), url: a.sourceUrl, id: `ca:${a.id}` })),
    ].sort((a, b) => b.eventMs - a.eventMs);

    const MAX_HORIZON_DAYS = Math.max(...IMPACT_HORIZON_DAYS);
    const FORWARD_WINDOW_DAYS = MAX_HORIZON_DAYS + HORIZON_MATCH_TOLERANCE_DAYS + 5;
    const istKeyOfMs = (ms: number): string => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
    const tickers = [...new Set(events.map((e) => e.ticker))];
    const seriesByTicker = new Map<string, PricePointLite[]>();
    if (tickers.length > 0) {
      const eventMsByTicker = new Map<string, number[]>();
      for (const e of events) {
        const list = eventMsByTicker.get(e.ticker) ?? [];
        list.push(e.eventMs);
        eventMsByTicker.set(e.ticker, list);
      }
      const TICKER_CHUNK = 50;
      for (let ci = 0; ci < tickers.length; ci += TICKER_CHUNK) {
        const chunkTickers = tickers.slice(ci, ci + TICKER_CHUNK);
        await Promise.all(chunkTickers.map(async (t) => {
          try {
            const pts: PricePointLite[] = [];

            const first = await db.stockPricePoint.findFirst({
              where: { ticker: t },
              orderBy: { dateKey: "asc" },
              select: { dateKey: true, close: true },
            });
            if (first && first.close > 0) pts.push({ dateKey: first.dateKey, close: first.close });

            const eventKeys = [...new Set((eventMsByTicker.get(t) ?? []).map(istKeyOfMs))].sort();
            let minBaseKey: string | null = null;
            for (const k of eventKeys) {
              const anchor = await db.stockPricePoint.findFirst({
                where: { ticker: t, dateKey: { lte: k } },
                orderBy: { dateKey: "desc" },
                select: { dateKey: true, close: true },
              });
              if (anchor && anchor.close > 0) {
                pts.push({ dateKey: anchor.dateKey, close: anchor.close });
                if (minBaseKey == null || anchor.dateKey < minBaseKey) minBaseKey = anchor.dateKey;
              }
            }

            if (minBaseKey != null && eventKeys.length > 0) {
              const lastEventKey = eventKeys[eventKeys.length - 1]!;
              const upperKey = istKeyOfMs(Date.parse(`${lastEventKey}T00:00:00Z`) + FORWARD_WINDOW_DAYS * 86_400_000);
              const fwd = await db.stockPricePoint.findMany({
                where: { ticker: t, dateKey: { gt: minBaseKey, lte: upperKey } },
                orderBy: { dateKey: "asc" },
                select: { dateKey: true, close: true },
              });
              for (const p of fwd) if (p.close > 0) pts.push({ dateKey: p.dateKey, close: p.close });
            }
            pts.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
            seriesByTicker.set(t, pts);
          } catch {
            seriesByTicker.set(t, []);
          }
        }));
      }
    }
    const impacts: EventPriceImpact[] = events.map((e) =>
      computeEventImpact(e, seriesByTicker.get(e.ticker) ?? [], benchmark),
    );
    const skippedByKind: Record<string, number> = {};
    for (const i of impacts) {
      if (i.baseClose == null) skippedByKind[i.event.kind] = (skippedByKind[i.event.kind] ?? 0) + 1;
    }
    const baseRates = aggregateEventImpacts(
      impacts.filter((i) => i.baseClose != null),
      skippedByKind,
    );
    return NextResponse.json({
      ok: true,
      events: events.length,
      studied: impacts.filter((i) => i.baseClose != null).length,
      skipped: events.length - impacts.filter((i) => i.baseClose != null).length,
      tickersWithSeries: [...seriesByTicker.keys()].length,
      baseRates,
    });
  } catch (error) {
    console.error("event-impact error", error);
    return NextResponse.json({ ok: false, error: "Event impact study failed" }, { status: 500 });
  }
}
