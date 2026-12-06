import { NextResponse } from "next/server";
import { resultSweepPost } from "@/lib/api-helpers";
import {
  getOrderTrackerState,
  getOrderSectors,
  getCompanyOrderHistory,
  sweepOrderWins,
  getOrderSweepSchedule,
  ensureOrderSweepScheduler,
  SWEEP_MIN_INTERVAL_MS,
  type OrderTrackerQuery,
} from "@/lib/market-data/order-tracker";

export const dynamic = "force-dynamic";

const SORT_KEYS: readonly string[] = ["date", "value", "ratio", "completion", "due", "company", "status", "client", "sector"];

export async function GET(request: Request) {
  try {

    ensureOrderSweepScheduler();
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get("days") ?? 30) || 30;
    const days = Math.min(1095, Math.max(1, daysRaw));
    const minCrRaw = Number(url.searchParams.get("minCr"));
    const minCr = Number.isFinite(minCrRaw) && minCrRaw > 0 ? minCrRaw : null;
    const sector = (url.searchParams.get("sector") ?? "").trim() || null;
    const search = (url.searchParams.get("search") ?? "").trim() || null;
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const sortRaw = (url.searchParams.get("sort") ?? "date").trim();
    const sort: OrderTrackerQuery["sort"] = SORT_KEYS.includes(sortRaw) ? (sortRaw as OrderTrackerQuery["sort"]) : "date";
    const dirRaw = (url.searchParams.get("dir") ?? "desc").trim().toLowerCase();
    const dir: OrderTrackerQuery["dir"] = dirRaw === "asc" ? "asc" : "desc";
    const limit = Math.min(500, Math.max(20, Number(url.searchParams.get("limit") ?? 250) || 250));

    const query: OrderTrackerQuery = { days, minCr, sector, search, ticker, sort, dir, limit };
    const state = await getOrderTrackerState(query);

    const sectors = await getOrderSectors().catch(() => [] as string[]);

    const timeline = ticker ? await getCompanyOrderHistory(ticker).catch(() => null) : null;

    return NextResponse.json({
      rows: state.rows,
      stats: state.stats,
      sectors,
      lastSweepAt: state.lastSweepAt,
      sweepStale: state.sweepStale,
      sweepMinIntervalMs: SWEEP_MIN_INTERVAL_MS,
      schedule: getOrderSweepSchedule(),
      backfill: state.backfill,
      ...(timeline ? { timeline } : {}),
    });
  } catch (error) {
    console.error("orders error", error);
    return NextResponse.json({ ok: false, error: "Order tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return resultSweepPost(request, sweepOrderWins, "Order sweep failed");
}
