import { NextResponse } from "next/server";

import { istDateKey } from "@/lib/engine/order-tracking";
import { db } from "@/lib/db";
import { realizedThisFY } from "@/lib/trade-ledger-service";
import { harvestPlan, buildTaxLotLedger } from "@/lib/engine/indian-tax";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 5 * 60 * 1000;
let memo: { at: number; payload: Record<string, unknown> } | null = null;

function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 30) return null;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]!; sb += b[i]!; }
  const ma = sa / n, mb = sb / n;
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i]! - ma, dbv = b[i]! - mb;
    cov += da * dbv; va += da * da; vb += dbv * dbv;
  }
  if (va <= 0 || vb <= 0) return null;
  return cov / Math.sqrt(va * vb);
}

async function compute(): Promise<Record<string, unknown>> {

  const holdings = await db.holding.findMany({
    where: { archivedAt: null },
    select: {
      quantity: true,
      purchasePrice: true,
      purchaseDate: true,
      company: { select: { ticker: true, name: true, sector: true, price: true } },
    },
  });
  const valued = holdings
    .filter((h) => h.quantity != null && h.quantity > 0 && h.company?.price != null && (h.company.price as number) > 0)
    .map((h) => ({
      ticker: h.company!.ticker!,
      name: h.company!.name!,
      sector: h.company!.sector,
      qty: h.quantity as number,
      price: h.company!.price as number,
      value: (h.quantity as number) * (h.company!.price as number),
    }));
  const corpus = valued.reduce((s, h) => s + h.value, 0);

  const base = {
    ok: true,
    asOfKey: istDateKey(Date.now()),
    holdings: valued.length,
    corpusRupees: Math.round(corpus * 100) / 100,
    note: "Computed from stored adj-closes and live prices — Rule 9: a measured reading, never advice.",
  };

  if (valued.length === 0 || corpus <= 0) {
    return {
      ...base,
      concentration: null,
      sectors: null,
      correlation: null,
      varCvar: null,
      drawdown: null,
      realizedThisFY: await realizedThisFY().catch(() => null),
      emptyNote: "No valued holdings — every metric below reads absent rather than guessed. Add holdings with quantity and a live price.",
    };
  }

  const weights = valued.map((h) => ({ ...h, w: h.value / corpus }));
  const hhi = weights.reduce((s, h) => s + h.w * h.w, 0);
  const largest = [...weights].sort((a, b) => b.w - a.w).slice(0, 5).map((h) => ({ ticker: h.ticker, name: h.name, weightPct: Math.round(h.w * 1000) / 10 }));

  const profile = await db.goalProfile.findFirst({ where: { isActive: true }, select: { constitutionJson: true, cashNow: true } });
  let constitution: { maxPositionPct?: number; maxSectorPct?: number; cashFloorPct?: number } = {};
  try {
    constitution = profile?.constitutionJson ? JSON.parse(profile.constitutionJson) : {};
  } catch {
    constitution = {};
  }
  const sectorMap = new Map<string, number>();
  for (const h of weights) sectorMap.set(h.sector, (sectorMap.get(h.sector) ?? 0) + h.w);
  const sectors = [...sectorMap.entries()]
    .map(([sector, w]) => ({
      sector,
      weightPct: Math.round(w * 1000) / 10,
      capPct: constitution.maxSectorPct ?? null,
      breach: constitution.maxSectorPct != null ? w * 100 > constitution.maxSectorPct : null,
    }))
    .sort((a, b) => b.weightPct - a.weightPct);

  const seriesByTicker = new Map<string, Map<string, number>>();
  await Promise.all(
    valued.map(async (h) => {
      const rows = await db.stockPricePoint.findMany({
        where: { ticker: h.ticker },
        orderBy: { dateKey: "desc" },
        take: 201,
        select: { dateKey: true, close: true, adjustedClose: true },
      });
      const m = new Map<string, number>();
      for (const r of rows) {
        const px = r.adjustedClose ?? r.close;
        if (Number.isFinite(px) && px > 0) m.set(r.dateKey, px);
      }
      seriesByTicker.set(h.ticker, m);
    }),
  );
  const rets = (t: string): Array<{ dateKey: string; r: number }> => {
    const m = seriesByTicker.get(t);
    if (!m) return [];
    const keys = [...m.keys()].sort();
    const out: Array<{ dateKey: string; r: number }> = [];
    for (let i = 1; i < keys.length; i++) {
      const a = m.get(keys[i - 1]!)!;
      const b = m.get(keys[i]!)!;
      if (a > 0 && b > 0) out.push({ dateKey: keys[i]!, r: Math.log(b / a) });
    }
    return out;
  };
  const retMaps = new Map(valued.map((h) => [h.ticker, rets(h.ticker)]));
  const corr: Array<{ a: string; b: string; rho: number | null; n: number }> = [];
  for (let i = 0; i < valued.length; i++) {
    for (let j = i + 1; j < valued.length; j++) {
      const A = retMaps.get(valued[i]!.ticker)!;
      const B = retMaps.get(valued[j]!.ticker)!;
      const bByDate = new Map(B.map((x) => [x.dateKey, x.r]));
      const joinedA: number[] = [];
      const joinedB: number[] = [];
      for (const x of A) {
        const y = bByDate.get(x.dateKey);
        if (y !== undefined) { joinedA.push(x.r); joinedB.push(y); }
      }
      corr.push({ a: valued[i]!.ticker, b: valued[j]!.ticker, rho: pearson(joinedA, joinedB), n: joinedA.length });
    }
  }

  const rhos = corr.map((c) => c.rho).filter((r): r is number => r != null);
  const avgCorr = rhos.length > 0 ? rhos.reduce((s, r) => s + r, 0) / rhos.length : null;

  const allDates = new Set<string>();
  for (const [, arr] of retMaps) for (const x of arr) allDates.add(x.dateKey);
  const bookRets: number[] = [];
  for (const d of allDates) {
    let wr = 0;
    let wsum = 0;
    let complete = true;
    for (const h of weights) {
      const r = retMaps.get(h.ticker)!.find((x) => x.dateKey === d)?.r;
      if (r === undefined) { complete = false; break; }
      wr += h.w * r;
      wsum += h.w;
    }
    if (complete && wsum > 0) bookRets.push(wr / wsum);
  }
  let varCvar: Record<string, unknown> | null = null;
  if (bookRets.length >= 60) {
    const sorted = [...bookRets].sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
    const var95 = q(0.05), var99 = q(0.01);
    const tail95 = sorted.slice(0, Math.max(1, Math.floor(0.05 * sorted.length)));
    const tail99 = sorted.slice(0, Math.max(1, Math.floor(0.01 * sorted.length)));
    varCvar = {
      method: "historical simulation on the value-weighted daily book (log returns, aligned dates)",
      observations: bookRets.length,
      var95Pct: Math.round(var95 * 10000) / 100,
      var99Pct: Math.round(var99 * 10000) / 100,
      cvar95Pct: Math.round((tail95.reduce((s, x) => s + x, 0) / tail95.length) * 10000) / 100,
      cvar99Pct: Math.round((tail99.reduce((s, x) => s + x, 0) / tail99.length) * 10000) / 100,
      interpretation: "a one-day loss the book has actually experienced at this percentile over the stored window — a reading, not a promise",
    };
  }

  let drawdown: Record<string, unknown> | null = null;
  const snaps = await db.goalSnapshot.findMany({ orderBy: { asOfKey: "asc" }, take: 800, select: { asOfKey: true, corpus: true } });
  const pts = snaps.filter((s) => s.corpus != null && (s.corpus as number) > 0);
  if (pts.length >= 3) {
    let peak = -Infinity;
    let worst = 0;
    let worstKey: string | null = null;
    const series: Array<{ asOfKey: string; ddPct: number }> = [];
    for (const p of pts) {
      const c = p.corpus as number;
      if (c > peak) peak = c;
      const dd = peak > 0 ? (c / peak - 1) * 100 : 0;
      if (dd < worst) { worst = dd; worstKey = p.asOfKey; }
      series.push({ asOfKey: p.asOfKey, ddPct: Math.round(dd * 100) / 100 });
    }
    drawdown = {
      source: "GoalSnapshot daily corpus (the portfolio's own ledger, not the index)",
      points: series.length,
      currentDdPct: Math.round((series[series.length - 1]?.ddPct ?? 0) * 100) / 100,
      worstDdPct: Math.round(worst * 100) / 100,
      worstDdKey: worstKey,
      series: series.slice(-260),
    };
  }

  const realized = await realizedThisFY().catch(() => null);
  const lots = buildTaxLotLedger(
    holdings.map((h) => ({
      ticker: h.company?.ticker ?? "?",
      quantity: h.quantity,
      purchasePrice: h.purchasePrice,
      purchaseDateKey: h.purchaseDate ?? null,
      currentPrice: h.company?.price ?? null,
    })),
  );
  const harvest = harvestPlan(lots, { alreadyRealizedLtcgRupees: realized?.realizedLtcgRupees ?? 0 });

  return {
    ...base,
    concentration: {
      hhi: Math.round(hhi * 10000) / 10000,
      hhiNote: "Herfindahl over live-value weights (1/n = equal weight, 1.0 = one name)",
      effectiveNames: hhi > 0 ? Math.round((1 / hhi) * 10) / 10 : null,
      largest,
      maxPositionCapPct: constitution.maxPositionPct ?? null,
      positionBreaches: (constitution.maxPositionPct ?? Infinity) < Infinity ? largest.filter((l) => l.weightPct > (constitution.maxPositionPct as number)).map((l) => l.ticker) : [],
    },
    sectors,
    correlation: {
      basis: "pairwise Pearson of daily log returns (adj-close), last ≤200 stored days, ≥30 common days per pair",
      avgRho: avgCorr != null ? Math.round(avgCorr * 1000) / 1000 : null,
      pairs: corr,
    },
    varCvar,
    drawdown,
    realizedThisFY: realized,
    harvestHeadroomRupees: harvest.usable ? Math.round((harvest.taxSavedRupees ?? 0) * 100) / 100 : 0,
    cashNowRupees: profile?.cashNow ?? 0,
  };
}

export async function GET() {
  try {
    if (memo && Date.now() - memo.at < CACHE_TTL_MS) return NextResponse.json(memo.payload);
    const payload = await compute();
    if (payload.holdings !== 0) memo = { at: Date.now(), payload };
    else memo = null;
    return NextResponse.json(payload);
  } catch (error) {
    console.error("portfolio risk route error", error);
    return NextResponse.json({ ok: false, error: "The portfolio risk read failed — nothing is fabricated; try again in a moment." }, { status: 500 });
  }
}
