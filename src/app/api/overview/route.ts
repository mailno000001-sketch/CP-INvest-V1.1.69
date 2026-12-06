import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getFundPositions } from "@/lib/fund-position-service";

export const dynamic = "force-dynamic";

function istDateKey(d: Date): string {
  const ist = new Date(d.getTime() + (5 * 60 + 30) * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export interface OverviewSectorRow {
  sector: string;
  valueRs: number;
  investedRs: number;
  weightPct: number;
  holdings: number;
}

export interface OverviewTopHolding {
  ticker: string;
  name: string;
  sector: string;
  quantity: number;
  valueRs: number;
  weightPct: number;
  costRs: number;
  changePct: number | null;
}

export interface OverviewEvent {
  dateKey: string;
  kind: "EARNINGS" | "CORP_ACTION";
  ticker: string;
  name: string;
  detail: string;
}

export async function GET() {
  try {
    const todayKey = istDateKey(new Date());
    const horizon = new Date(Date.now() + 14 * 24 * 3600 * 1000);
    const horizonKey = istDateKey(horizon);

    const [holdings, cashRow, fp, earnings, corpActions, announcementsToday] = await Promise.all([
      db.holding.findMany({
        where: { archivedAt: null },
        select: {
          quantity: true,
          purchasePrice: true,
          company: { select: { ticker: true, name: true, sector: true, price: true } },
        },
      }),
      db.goalProfile.findFirst({ where: { isActive: true }, select: { cashNow: true } }).catch(() => null),
      getFundPositions().catch(() => null),
      db.earningsDate
        .findMany({ where: { expectedDate: { gte: new Date(), lte: horizon } }, orderBy: { expectedDate: "asc" }, take: 12 })
        .catch(() => []),
      db.corporateActionRow
        .findMany({ where: { OR: [{ exDateKey: { gte: todayKey } }, { recordDateKey: { gte: todayKey } }] }, orderBy: { dateKey: "desc" }, take: 40 })
        .catch(() => []),
      db.announcement.count({ where: { dateKey: todayKey } }).catch(() => 0),
    ]);

    const valued = holdings.filter(
      (h) => h.quantity !== null && h.quantity > 0 && h.company?.price !== null && h.company?.price > 0,
    );
    const totalValue = valued.reduce((s, h) => s + (h.quantity as number) * (h.company.price as number), 0);

    const sectorMap = new Map<string, OverviewSectorRow>();
    for (const h of valued) {
      const sector = h.company.sector || "Unclassified";
      const value = (h.quantity as number) * (h.company.price as number);
      const cost = (h.quantity as number) * h.purchasePrice;
      const row = sectorMap.get(sector) ?? { sector, valueRs: 0, investedRs: 0, weightPct: 0, holdings: 0 };
      row.valueRs += value;
      row.investedRs += cost;
      row.holdings += 1;
      sectorMap.set(sector, row);
    }
    const sectors = [...sectorMap.values()]
      .map((r) => ({ ...r, weightPct: totalValue > 0 ? Number(((r.valueRs / totalValue) * 100).toFixed(2)) : 0 }))
      .sort((a, b) => b.valueRs - a.valueRs);

    const topHoldings: OverviewTopHolding[] = valued
      .map((h) => {
        const value = (h.quantity as number) * (h.company.price as number);
        const cost = (h.quantity as number) * h.purchasePrice;
        return {
          ticker: h.company.ticker,
          name: h.company.name,
          sector: h.company.sector || "Unclassified",
          quantity: h.quantity as number,
          valueRs: value,
          weightPct: totalValue > 0 ? Number(((value / totalValue) * 100).toFixed(2)) : 0,
          costRs: cost,
          changePct: cost > 0 ? Number((((value - cost) / cost) * 100).toFixed(2)) : null,
        };
      })
      .sort((a, b) => b.valueRs - a.valueRs)
      .slice(0, 8);

    const cashNow = cashRow && Number.isFinite(cashRow.cashNow) && cashRow.cashNow > 0 ? cashRow.cashNow : 0;

    const stocksValue = valued.length ? totalValue : null;
    const invested = valued.length
      ? valued.reduce((s, h) => s + (h.quantity as number) * h.purchasePrice, 0)
      : null;

    let funds: { valueRs: number | null; investedRs: number | null; openPositions: number; unvaluedPositions: number; navAsOfKey: string | null; note: string } = {
      valueRs: null,
      investedRs: null,
      openPositions: 0,
      unvaluedPositions: 0,
      navAsOfKey: null,
      note: "No fund units recorded yet — record a purchase in the Mutual Funds view and the position values itself from the terminal's own tracked NAVs.",
    };
    if (fp && fp.openPositions > 0) {
      funds = {
        valueRs: fp.valueRs,
        investedRs: fp.investedRs > 0 ? fp.investedRs : null,
        openPositions: fp.openPositions,
        unvaluedPositions: fp.unvaluedPositions,
        navAsOfKey: fp.navAsOfKey,
        note:
          fp.valueRs == null
            ? `${fp.unvaluedPositions} position(s) have no tracked NAV yet — the fund value renders unvalued (never 0). It fills as the daily AMFI import records NAVs.`
            : `Valued at the terminal's tracked NAVs (as of ${fp.navAsOfKey ?? "—"}). Displayed beside the stock corpus — the goal engine's corpus/XIRR math tracks stocks+cash (flow-aware fund integration is a separate decision).`,
      };
    }

    const events: OverviewEvent[] = [];
    for (const e of earnings) {
      const dk = istDateKey(e.expectedDate);
      if (dk > horizonKey) continue;
      events.push({
        dateKey: dk,
        kind: "EARNINGS",
        ticker: e.ticker,
        name: e.ticker,
        detail: `${e.quarterLabel ?? "Results"} · ${e.confirmed ? "exchange-confirmed" : "estimated"}`,
      });
    }
    for (const a of corpActions) {
      const dk = a.exDateKey ?? a.recordDateKey;
      if (!dk || dk < todayKey || dk > horizonKey) continue;
      events.push({
        dateKey: dk,
        kind: "CORP_ACTION",
        ticker: a.ticker ?? "",
        name: a.companyName,
        detail: `${a.kind}${a.ratio ? ` ${a.ratio}` : ""}${a.valueCr != null ? ` · ₹${a.valueCr.toFixed(0)} cr` : ""} — ${a.exDateKey ? "ex-date" : "record date"}`,
      });
    }
    events.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

    return NextResponse.json({
      asOfKey: todayKey,
      allocation: {
        stocksValueRs: stocksValue,
        investedRs: invested,
        cashNow,
        corpusWithCash: stocksValue == null ? (cashNow > 0 ? cashNow : null) : stocksValue + cashNow,
        valuedHoldings: valued.length,
        unvaluedHoldings: holdings.length - valued.length,
        holdingsTotal: holdings.length,
        sectors,
        topHoldings,
      },
      funds,
      events: events.slice(0, 10),
      announcementsToday,
    });
  } catch (error) {
    console.error("overview error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the overview" }, { status: 500 });
  }
}
