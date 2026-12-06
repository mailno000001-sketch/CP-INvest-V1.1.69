import { NextResponse } from "next/server";

import { istDateKey } from "@/lib/engine/order-tracking";
import { db } from "@/lib/db";
import { drawdownFromPeak, governorLadder, constitutionTrim } from "@/lib/engine/survival-math";
import { buildUnifiedAllocation, type AllocationHoldingInput, type AllocationTailDependenceInput } from "@/lib/engine/allocation-unified";
import { empiricalTailDependence, TAIL_DEPENDENCE_MIN_PAIRS } from "@/lib/engine/copula-portfolio";
import { evaluateConstitution, type ConstitutionRules } from "@/lib/engine/constitution-guardrails";
import { buildTaxLotLedger, harvestPlan, fyLabelOf } from "@/lib/engine/indian-tax";
import { tradeCostBreakdown, roundTripRatePct } from "@/lib/engine/trade-cost";
import { computeGoalState, ensureGoalProfile } from "@/lib/goal-service";
import { sampleStdev } from "@/lib/engine/math";

export const dynamic = "force-dynamic";

export async function GET() {
  try {

    let profile: Awaited<ReturnType<typeof ensureGoalProfile>> | null = null;
    let corpusValue: number | null = null;
    let monthlySip: number | null = null;
    try {
      profile = await ensureGoalProfile();
      const state = await computeGoalState();
      corpusValue = state.valuation.corpus;
      monthlySip = state.sipNow;
    } catch {
      profile = null;
    }
    let constitution: ConstitutionRules = {};
    if (profile) {
      try {
        constitution = JSON.parse(profile.constitutionJson) as ConstitutionRules;
      } catch {
        constitution = {};
      }
    }

    const niftyRows = await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "desc" },
      take: 500,
      select: { dateKey: true, value: true },
    });
    const niftySeries = niftyRows.map((r) => r.value).reverse();
    const marketDd = drawdownFromPeak(niftySeries);
    const ladder = governorLadder();
    const trim = marketDd !== null && constitution.drawdownLadder
      ? constitutionTrim(marketDd.currentDdPct, constitution.drawdownLadder)
      : null;

    const holdingsRaw = await db.holding.findMany({
      where: { archivedAt: null },
      select: {
        quantity: true,
        purchasePrice: true,
        purchaseDate: true,
        company: { select: { ticker: true, price: true, sector: true } },
      },
    });

    const volByTicker = new Map<string, number | null>();
    const advByTicker = new Map<string, number | null>();

    const closeMapsByTicker = new Map<string, Map<string, number>>();
    if (holdingsRaw.length > 0) {
      const tickers = [...new Set(holdingsRaw.map((h) => h.company?.ticker).filter((t): t is string => Boolean(t)))];
      for (const t of tickers) {
        try {
          const rows = await db.stockPricePoint.findMany({
            where: { ticker: t },
            orderBy: { dateKey: "desc" },

            take: 320,
            select: { dateKey: true, close: true, adjustedClose: true, volume: true },
          });
          const win = rows.slice(0, 91);
          const closes = win.map((r) => r.adjustedClose ?? r.close).filter((v) => typeof v === "number" && v > 0) as number[];
          if (closes.length >= 31) {
            const logs: number[] = [];
            for (let i = 1; i < closes.length; i++) logs.push(Math.log(closes[i]! / closes[i - 1]!));
            const sd = sampleStdev(logs);
            if (sd !== null && sd > 0) volByTicker.set(t, Math.round(sd * Math.sqrt(252) * 100 * 100) / 100);
          }
          const vols = win.map((r) => r.volume).filter((v): v is bigint => v !== null);
          if (vols.length > 0 && closes.length > 0) {
            const avgVol = vols.reduce((s, v) => s + Number(v), 0) / vols.length;
            if (avgVol > 0) advByTicker.set(t, avgVol * closes[closes.length - 1]!);
          }

          const byDate = new Map<string, number>();
          for (const r of rows) {
            const px = r.adjustedClose ?? r.close;
            if (typeof px === "number" && Number.isFinite(px) && px > 0) byDate.set(r.dateKey, px);
          }
          if (byDate.size >= 2) closeMapsByTicker.set(t, byDate);
        } catch (err) {
          console.debug("survival ticker degrade:", err);
        }
      }
    }

    let tailDependence: AllocationTailDependenceInput | null = null;
    if (closeMapsByTicker.size >= 2) {
      const retMaps = new Map<string, Map<string, number>>();
      for (const [t, byDate] of closeMapsByTicker) {
        const keys = [...byDate.keys()].sort();
        const rm = new Map<string, number>();
        for (let i = 1; i < keys.length; i++) {
          const a = byDate.get(keys[i - 1]!)!;
          const b = byDate.get(keys[i]!)!;
          if (a > 0 && b > 0) rm.set(keys[i]!, Math.log(b / a));
        }
        if (rm.size > 0) retMaps.set(t, rm);
      }
      if (retMaps.size >= 2) {
        const pairTickers = [...retMaps.keys()];
        const lambdas: number[] = [];
        let minPairs: number | null = null;
        for (let i = 0; i < pairTickers.length; i++) {
          for (let j = i + 1; j < pairTickers.length; j++) {
            const a = retMaps.get(pairTickers[i]!)!;
            const b = retMaps.get(pairTickers[j]!)!;
            const common = [...a.keys()].filter((k) => b.has(k));
            if (common.length < TAIL_DEPENDENCE_MIN_PAIRS) continue;
            const xs = common.map((k) => -(a.get(k)!));
            const ys = common.map((k) => -(b.get(k)!));
            const tail = empiricalTailDependence({ x: xs, y: ys });
            if (tail != null && Number.isFinite(tail.lambdaUpper)) {
              lambdas.push(tail.lambdaUpper);
              minPairs = minPairs == null ? tail.nPairs : Math.min(minPairs, tail.nPairs);
            }
          }
        }
        if (lambdas.length > 0 && minPairs != null) {
          tailDependence = {
            avgUpperLambda: Math.round((lambdas.reduce((s, l) => s + l, 0) / lambdas.length) * 10000) / 10000,
            pairCount: minPairs,
            source:
              `λ_U (u = 0.90, loss-oriented — identical to λ_L on raw returns) averaged over ${lambdas.length} holding pairs' co-finite daily log returns ` +
              `from the newest ~15 months of stored closes (the minimum pair carried ${minPairs} common observations)`,
          };
        }
      }
    }

    const volsPresent = [...volByTicker.values()].filter((v): v is number => v !== null).sort((a, b) => a - b);
    const volMedian = volsPresent.length ? volsPresent[Math.floor(volsPresent.length / 2)]! : null;
    const allocationInput: AllocationHoldingInput[] = holdingsRaw.map((h) => {
      const ticker = h.company?.ticker ?? "?";
      const price = h.company?.price ?? null;
      const vol = volByTicker.get(ticker) ?? null;
      const value = h.quantity !== null && price !== null ? h.quantity * price : null;
      return {
        ticker,
        sleeve: vol === null || volMedian === null || vol <= volMedian ? "CORE" : "SATELLITE",
        valueRupees: value,
        volPct: vol,
        advRupees: advByTicker.get(ticker) ?? null,
        sector: h.company?.sector ?? null,
      };
    });
    const allocation = buildUnifiedAllocation(allocationInput, {
      corpusValue,
      maxPositionPct: typeof constitution.maxPositionPct === "number" ? constitution.maxPositionPct : 10,
      monthlySip,
      tailDependence,
    });

    let portfolioDdPct: number | null = null;
    let ddBasis: "portfolio" | "market-fallback" | "none" = "none";
    try {
      const snaps = await db.goalSnapshot.findMany({ orderBy: { asOfKey: "asc" }, take: 800, select: { asOfKey: true, corpus: true } });
      const pts = snaps.filter((s) => s.corpus != null && (s.corpus as number) > 0);
      if (pts.length >= 3) {
        let peak = -Infinity;
        let last = 0;
        for (const p of pts) {
          const c = p.corpus as number;
          if (c > peak) peak = c;
          last = peak > 0 ? (c / peak - 1) * 100 : 0;
        }
        portfolioDdPct = Math.round(last * 100) / 100;
        ddBasis = "portfolio";
      }
    } catch {
      portfolioDdPct = null;
    }
    if (portfolioDdPct == null && marketDd?.currentDdPct != null) {
      portfolioDdPct = marketDd.currentDdPct;
      ddBasis = "market-fallback";
    }
    const guardrails = evaluateConstitution(
      constitution,
      {
        positions: allocationInput.map((h) => ({ ticker: h.ticker, sector: h.sector, valueRupees: h.valueRupees })),
        cashRupees: profile?.cashNow ?? 0,
        currentDdPct: portfolioDdPct,
      },
    );

    const lots = buildTaxLotLedger(
      holdingsRaw.map((h) => ({
        ticker: h.company?.ticker ?? "?",
        quantity: h.quantity,
        purchasePrice: h.purchasePrice,
        purchaseDateKey: h.purchaseDate ?? null,
        currentPrice: h.company?.price ?? null,
      })),
    );
    const harvest = harvestPlan(lots);
    const longTermLtcgTotal = lots.filter((l) => l.isLongTerm).reduce((s, l) => s + (l.unrealizedGainRupees ?? 0), 0);

    const sipCost = monthlySip !== null ? tradeCostBreakdown(monthlySip) : null;

    return NextResponse.json({
      asOfKey: istDateKey(Date.now()),
      governor: {
        market: marketDd,
        seriesPoints: niftySeries.length,
        ladder,
        constitutionTrim: trim,
        note:
          marketDd !== null
            ? `The NIFTY 50 sits ${Math.abs(marketDd.currentDdPct).toFixed(1)}% below its stored peak (recovery needed: ${(100 / (1 + marketDd.currentDdPct / 100) - 100).toFixed(1)}%). The ladder shows what every deeper rung costs in recovery years — read BEFORE the drawdown, not after.`
            : "no stored NIFTY 50 series yet — run FETCH ALL; the governor abstains rather than guess",
      },
      allocation: allocation.usable
        ? { ...allocation, sleeveProxyNote: `Sleeve assignment is a stated PROXY: holdings at/below the universe-median 90-day vol are CORE, above it SATELLITE (vol from stored closes, log-return stdev × √252).` }
        : allocation,
      guardrails: {
        ...guardrails,
        cashNote: "S2: the cash floor reads the goal profile's cashNow (the stated un-invested balance; 0 = all-equity).",
        drawdownBasis: ddBasis === "portfolio" ? "the PORTFOLIO'S own daily corpus ledger (GoalSnapshot)" : ddBasis === "market-fallback" ? "NIFTY 50 fallback — no portfolio corpus series yet (labelled, never silent)" : "no drawdown series available",
      },
      tax: {
        fyLabel: fyLabelOf(istDateKey(Date.now())),
        lotsCount: lots.length,
        longTermLots: lots.filter((l) => l.isLongTerm === true).length,
        unvaluedLots: lots.filter((l) => l.unrealizedGainRupees === null).length,
        unrealizedLongTermGainRupees: Math.round(longTermLtcgTotal),
        harvest,
      },
      tradeCost: {
        sipMonthly: monthlySip,
        breakdown: sipCost,
        roundTripRatePct: Math.round(roundTripRatePct() * 100000) / 100000,
        note: "The D14 Indian delivery cost model (brokerage, STT, stamp, exchange, SEBI, GST, 0.10% slippage a side) — the ONE definition every suggestion quotes.",
      },
      note: "Survival math, visibility-only: the governor reads the constitution, the guardrails mirror the portfolio, the harvest plan is arithmetic with its assumptions labelled, and every suggestion carries its cost. Nothing here ever auto-trims, auto-sells or auto-rebalances (Rule 9).",
    });
  } catch (error) {
    console.error("survival error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the survival readout" }, { status: 500 });
  }
}
