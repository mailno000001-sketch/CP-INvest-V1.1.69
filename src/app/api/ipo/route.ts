import { NextResponse } from "next/server";
import { resultSweepPost } from "@/lib/api-helpers";
import {
  getIpoState,
  sweepIpos,
  getIpoSchedule,
  ensureIpoSweepScheduler,
  IPO_SWEEP_MIN_INTERVAL_MS,
  type IpoQuery,
} from "@/lib/market-data/ipo-tracker";
import { IPO_SORTS, type IpoSort, type SortDir } from "@/lib/engine/ipo-tracking";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {

    ensureIpoSweepScheduler();
    const url = new URL(request.url);
    const status = (url.searchParams.get("status") ?? "").trim().toLowerCase() || null;
    const category = (url.searchParams.get("category") ?? "").trim().toLowerCase() || null;
    const search = (url.searchParams.get("search") ?? "").trim() || null;
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const sortRaw = (url.searchParams.get("sort") ?? "date").trim() as IpoSort;
    const sort: IpoSort = (IPO_SORTS as readonly string[]).includes(sortRaw) ? sortRaw : "date";
    const dirRaw = (url.searchParams.get("dir") ?? "desc").trim();
    const dir: SortDir = dirRaw === "asc" ? "asc" : "desc";
    const limit = Math.min(500, Math.max(10, Number(url.searchParams.get("limit") ?? 250) || 250));

    const query: IpoQuery = { status, category, search, ticker, sort, dir, limit };
    const state = await getIpoState(query);

    return NextResponse.json({
      rows: state.rows,
      stats: state.stats,
      lastSweepAt: state.lastSweepAt,
      sweepStale: state.sweepStale,
      sweepMinIntervalMs: IPO_SWEEP_MIN_INTERVAL_MS,
      schedule: getIpoSchedule(),
    });
  } catch (error) {
    console.error("ipo error", error);
    return NextResponse.json({ ok: false, error: "IPO tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return resultSweepPost(request, sweepIpos, "IPO sweep failed");
}
