import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getFundDetail, sweepFundById } from "@/lib/market-data/mutual-fund-tracker";

export const dynamic = "force-dynamic";

interface HoldingSectorSlice {
  sector: string;
  weightPct: number;
  linked: number;
  unlinked: number;
}

async function holdingSectorsFor(fundId: string): Promise<HoldingSectorSlice[] | null> {
  const holdings = await db.fundHolding.findMany({
    where: { fundId },
    select: { ticker: true, weightPct: true },
  });
  if (holdings.length === 0) return null;

  const tickers = [...new Set(
    holdings
      .map((h) => h.ticker)
      .filter((t): t is string => typeof t === "string" && t.length > 0)
      .map((t) => t.toUpperCase()),
  )];
  const sectorByTicker = new Map<string, string>();
  if (tickers.length > 0) {
    const companies = await db.company.findMany({ where: { ticker: { in: tickers } }, select: { ticker: true, sector: true } });
    for (const c of companies) sectorByTicker.set(c.ticker.toUpperCase(), c.sector);
  }

  const weights = new Map<string, number>();
  const linkedCounts = new Map<string, number>();
  let unlinkedWeight = 0;
  let unlinkedCount = 0;
  for (const h of holdings) {
    const sector = h.ticker != null ? sectorByTicker.get(h.ticker.toUpperCase()) : undefined;
    if (sector) {
      weights.set(sector, (weights.get(sector) ?? 0) + h.weightPct);
      linkedCounts.set(sector, (linkedCounts.get(sector) ?? 0) + 1);
    } else {
      unlinkedWeight += h.weightPct;
      unlinkedCount += 1;
    }
  }

  const sectors: HoldingSectorSlice[] = [...weights.entries()]
    .map(([sector, w]) => ({ sector, weightPct: Math.round(w * 100) / 100, linked: linkedCounts.get(sector) ?? 0, unlinked: 0 }))
    .sort((a, b) => b.weightPct - a.weightPct);
  if (sectors.length === 0) return null;
  if (unlinkedCount > 0) {
    sectors.push({ sector: "Unlinked", weightPct: Math.round(unlinkedWeight * 100) / 100, linked: 0, unlinked: unlinkedCount });
  }
  return sectors;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const detail = await getFundDetail(id);
    if (!detail) {
      return NextResponse.json({ ok: false, error: "Fund not found" }, { status: 404 });
    }

    let holdingSectors: HoldingSectorSlice[] | null = null;
    try {
      holdingSectors = await holdingSectorsFor(detail.fund.id);
    } catch (error) {
      console.error("mutual-fund holdingSectors failed (degraded to null)", error);
    }

    let holdingsChecks: Array<{
      checkedAt: string;
      sourceName: string;
      holdingsAsOfKey: string | null;
      holdingsCountA: number | null;
      holdingsCountB: number | null;
      weightMatchedPct: number | null;
      verdict: string;
      note: string | null;
    }> = [];
    try {
      const checks = await db.fundHoldingsCheck.findMany({
        where: { fundId: detail.fund.id },
        orderBy: { checkedAt: "desc" },
        take: 5,
      });
      holdingsChecks = checks.map((c) => ({
        checkedAt: c.checkedAt.toISOString(),
        sourceName: c.sourceName,
        holdingsAsOfKey: c.holdingsAsOfKey,
        holdingsCountA: c.holdingsCountA,
        holdingsCountB: c.holdingsCountB,
        weightMatchedPct: c.weightMatchedPct,
        verdict: c.verdict,
        note: c.note,
      }));
    } catch (error) {
      console.error("mutual-fund holdingsChecks failed (degraded to empty)", error);
    }
    return NextResponse.json({ ...detail, holdingSectors, holdingsChecks });
  } catch (error) {
    console.error("mutual-fund detail error", error);
    return NextResponse.json({ ok: false, error: "Fund detail failed" }, { status: 500 });
  }
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const fund = await sweepFundById(id);

    if (fund.busy) {
      return NextResponse.json({ action: "fund", fund }, { status: 202 });
    }
    if (!fund.ok && fund.fundName == null) {
      return NextResponse.json({ ok: false, error: fund.error ?? "Fund not found" }, { status: 404 });
    }
    return NextResponse.json({ action: "fund", fund });
  } catch (error) {
    console.error("mutual-fund per-fund sweep error", error);
    return NextResponse.json({ ok: false, error: "Per-fund sweep failed" }, { status: 500 });
  }
}
