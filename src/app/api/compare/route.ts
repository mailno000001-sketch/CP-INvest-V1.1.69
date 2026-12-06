import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import { buildComparison } from "@/lib/engine";

import { rebalancingBonus, type RebalancingBonusAsset } from "@/lib/engine/rebalancing-bonus";
import { correlation } from "@/lib/engine/math";
import { isoWeekKey, weeksBetween } from "@/lib/engine/peer-benchmark-history";
import { computeRiskAnalytics, type RiskPoint } from "@/lib/engine/risk-analytics";
import type {
  CompareRebalancingBonus,
  StockDetail,
} from "@/lib/engine/types";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const rawIds: unknown = body?.ids;
    if (!Array.isArray(rawIds)) {
      return NextResponse.json({ ok: false, error: "ids: string[] required" }, { status: 400 });
    }
    const ids = [...new Set(rawIds.filter((x): x is string => typeof x === "string"))].slice(0, 5);
    if (ids.length < 2) {
      return NextResponse.json({ ok: false, error: "Pick at least 2 companies to compare (max 5)." }, { status: 400 });
    }

    const details: StockDetail[] = [];
    for (const id of ids) {
      const d = await getStockDetail(id);
      if (d) details.push(d);
    }
    if (details.length < 2) {
      return NextResponse.json({ ok: false, error: "Not enough valid companies found" }, { status: 404 });
    }

    const comparison = buildComparison(details);

    const portfolioMath = await buildComparePortfolioMath(details).catch(() => null);

    return NextResponse.json({
      ...comparison,
      rebalancingBonus: portfolioMath?.rebalancingBonus ?? null,
    });
  } catch (error) {
    console.error("compare error", error);
    return NextResponse.json({ ok: false, error: "Comparison failed" }, { status: 500 });
  }
}

const COMPARE_PORTFOLIO_MIN_WEEKS = 26;

const COMPARE_CLOSE_READ = 1000;

function weeklyReturnsOf(rows: Array<{ dateKey: string; close: number }>): Map<string, number | null> {

  const weekClose = new Map<string, number>();
  for (const p of rows) {
    if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close <= 0) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.dateKey ?? "");
    if (!m) continue;
    const key = isoWeekKey(new Date(Date.parse(`${p.dateKey}T00:00:00Z`)));
    weekClose.set(key, p.close);
  }
  const keys = [...weekClose.keys()].sort();
  const out = new Map<string, number | null>();
  for (let i = 0; i < keys.length; i++) {
    if (i === 0) {
      out.set(keys[i], null);
      continue;
    }
    const prev = keys[i - 1];
    const consecutive = weeksBetween(prev, keys[i]) === 1;
    const cPrev = weekClose.get(prev) as number;
    const cThis = weekClose.get(keys[i]) as number;
    out.set(
      keys[i],
      consecutive && cPrev > 0 ? (cThis / cPrev - 1) * 100 : null,
    );
  }
  return out;
}

async function buildComparePortfolioMath(
  details: StockDetail[]
): Promise<{ rebalancingBonus: CompareRebalancingBonus | null } | null> {

  const assets = details
    .map((d) => ({ ticker: d.profile.ticker, marketCapCr: d.profile.marketCapCr ?? null }))
    .filter((a) => a.ticker && a.marketCapCr != null && a.marketCapCr > 0);
  if (assets.length < 2) return { rebalancingBonus: null };

  const closesByTicker = new Map<string, RiskPoint[]>();
  const weeklyByTicker = new Map<string, Map<string, number | null>>();
  for (const a of assets) {
    const rows = (await db.stockPricePoint.findMany({
      where: { ticker: a.ticker },
      orderBy: { dateKey: "desc" },
      take: COMPARE_CLOSE_READ,
      select: { dateKey: true, close: true, adjustedClose: true },
    })) as Array<{ dateKey: string; close: number; adjustedClose: number | null }>;
    const ascending = [...rows].reverse();

    const basis = (p: { close: number; adjustedClose: number | null }): number =>
      typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : p.close;
    closesByTicker.set(a.ticker, ascending.map((p) => ({ dateKey: p.dateKey, close: p.close, adjustedClose: p.adjustedClose })));
    weeklyByTicker.set(a.ticker, weeklyReturnsOf(ascending.map((p) => ({ dateKey: p.dateKey, close: basis(p) }))));
  }

  const weekKeys = [...weeklyByTicker.values()]
    .flatMap((m) => [...m.keys()])
    .filter((k, i, arr) => arr.indexOf(k) === i)
    .sort();
  const aligned = weekKeys.filter((k) =>
    [...weeklyByTicker.values()].every((m) => {
      const v = m.get(k);
      return v != null && Number.isFinite(v);
    }),
  );
  if (aligned.length < COMPARE_PORTFOLIO_MIN_WEEKS) {
    return { rebalancingBonus: null };
  }

  const annualVolPct: number[] = [];
  for (const a of assets) {
    const pts = closesByTicker.get(a.ticker) ?? [];
    const vol = computeRiskAnalytics(pts).annualVolPct;
    if (vol == null || !Number.isFinite(vol) || vol <= 0) {
      return { rebalancingBonus: null };
    }
    annualVolPct.push(vol);
  }

  const n = assets.length;
  const series = assets.map((a) => {
    const m = weeklyByTicker.get(a.ticker)!;
    return aligned.map((k) => m.get(k) ?? null);
  });
  const correlations: number[][] = [];
  for (let i = 0; i < n; i++) {
    correlations.push([]);
    for (let j = 0; j < n; j++) {
      if (i === j) {
        correlations[i].push(1);
        continue;
      }
      const rho = correlation(series[i], series[j]);
      if (rho == null || !Number.isFinite(rho)) {
        return { rebalancingBonus: null };
      }
      correlations[i].push(rho);
    }
  }

  const capTotal = assets.reduce((s, a) => s + (a.marketCapCr as number), 0);
  const weights = assets.map((a) => (a.marketCapCr as number) / capTotal);

  const weightPct = weights.map((w) => w * 100);
  const rb = rebalancingBonus(
    assets.map((a, i): RebalancingBonusAsset => ({ name: a.ticker, annualVolPct: annualVolPct[i], weightPct: weightPct[i] })),
    correlations,
  );

  return {
    rebalancingBonus:
      rb === null
        ? null
        : {
            assets: assets.map((a, i) => ({ name: a.ticker, weightPct: weightPct[i], annualVolPct: annualVolPct[i] })),
            nWeeksAligned: aligned.length,
            result: rb,
          },
  };
}
