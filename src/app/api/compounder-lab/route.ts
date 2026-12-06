import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildAutoLabInputs } from "@/lib/engine/compounder-lab";
import { fieldCagr } from "@/lib/engine/metrics";
import { median } from "@/lib/engine/math";
import { istDateKey } from "@/lib/engine/order-tracking";
import type { YearlyFinancials } from "@/lib/engine/types";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }

    const company = await db.company.findUnique({ where: { ticker } });
    if (!company) {
      return NextResponse.json(
        { ok: false, error: `Unknown ticker: ${ticker} — no company with that symbol is stored locally (the lab cannot auto-fill what it does not have).` },
        { status: 404 },
      );
    }

    const fyRows = await db.financialYear.findMany({
      where: { companyId: company.id },
      orderBy: { year: "asc" },
    });
    const fys: YearlyFinancials[] = fyRows.map((f) => ({
      fiscalYear: f.fiscalYear,
      year: f.year,
      revenue: f.revenue,
      eps: f.eps,
      pat: f.pat,
    }));
    const latest = fyRows[fyRows.length - 1] ?? null;
    const revenueCagrPct = fieldCagr(fys, "revenue", 5);
    const epsCagrPct = fieldCagr(fys, "eps", 5);

    const price = company.price ?? null;
    const eps = latest?.eps ?? null;
    const currentPe = price != null && price > 0 && eps != null && eps > 0 ? price / eps : null;

    const histPes = fyRows
      .slice(-5)
      .map((f) => f.histPe)
      .filter((p): p is number => p != null && Number.isFinite(p) && p > 0);
    const medianPe5y = histPes.length > 0 ? median(histPes) : null;

    const cutoffKey = istDateKey(Date.now() - 365 * DAY_MS);
    const divEvents = await db.dividendEvent.findMany({
      where: { ticker, exDateKey: { gte: cutoffKey } },
    });
    const dpsSum12m = divEvents.reduce((s, d) => s + (Number.isFinite(d.amount) ? d.amount : 0), 0);
    const dividendYieldPct =
      price != null && price > 0 && divEvents.length > 0 && dpsSum12m > 0 ? (dpsSum12m / price) * 100 : null;

    const { inputs, anchors, missing } = buildAutoLabInputs({
      growthBasePct: null,
      revenueCagrPct,
      epsCagrPct,
      currentPe,
      medianPe5y,
      dividendYieldPct,
    });

    return NextResponse.json({
      ticker,
      companyName: company.name,
      inputs,
      anchors,
      missing,
      context: {
        price,
        latestEps: eps,
        latestFiscalYear: latest?.fiscalYear ?? null,
        fiscalYearsStored: fyRows.length,
        currentPe: currentPe != null ? Math.round(currentPe * 10) / 10 : null,
        dividendYieldPct: dividendYieldPct != null ? Math.round(dividendYieldPct * 10) / 10 : null,
        note: "Every anchor comes from local storage (imported financials, stored price, dividend events) — nothing was fetched for this fill.",
      },
    });
  } catch (err) {
    console.error("[api/compounder-lab] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Auto-fill failed — could not read the stored record. Try again in a moment." }, { status: 500 });
  }
}
