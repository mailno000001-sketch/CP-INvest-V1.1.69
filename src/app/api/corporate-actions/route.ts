import { NextResponse } from "next/server";
import { trackerSweepPost } from "@/lib/api-helpers";
import {
  getCorporateActionsState,
  sweepCorporateActions,
  getCorporateActionsSchedule,
  CA_SWEEP_MIN_INTERVAL_MS,
  CA_WINDOW_DAYS,
  type CorporateActionQuery,
} from "@/lib/market-data/corporate-actions-tracker";
import { CORPORATE_ACTION_KINDS, type CorporateActionKind } from "@/lib/engine/corporate-actions";
import { BACKFILL_STORE_KEYS, pendingHistoryBuckets } from "@/lib/market-data/history-backfill";

export const dynamic = "force-dynamic";

const KINDS = new Set<string>(CORPORATE_ACTION_KINDS);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get("days") ?? 90) || 90;
    const days = Math.min(1095, Math.max(1, daysRaw));
    const kindRaw = (url.searchParams.get("kind") ?? "").trim().toUpperCase();
    const kind = KINDS.has(kindRaw) ? (kindRaw as CorporateActionKind) : null;
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const search = (url.searchParams.get("search") ?? "").trim() || null;
    const limit = Math.min(500, Math.max(20, Number(url.searchParams.get("limit") ?? 250) || 250));

    const query: CorporateActionQuery = { days, kind, ticker, search, limit };
    const state = await getCorporateActionsState(query);

    return NextResponse.json({
      actions: state.actions,
      stats: state.stats,
      lastSweepAt: state.lastSweepAt,
      sweepStale: state.sweepStale,
      sweepMinIntervalMs: CA_SWEEP_MIN_INTERVAL_MS,
      schedule: getCorporateActionsSchedule(),
      backfill: state.backfill,
    });
  } catch (error) {
    console.error("corporate-actions error", error);
    return NextResponse.json({ ok: false, error: "Corporate actions tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return trackerSweepPost(request, {
    tag: "corporate-actions",
    getSchedule: getCorporateActionsSchedule,
    sweep: (opts) => sweepCorporateActions({ force: opts.force, backfill: opts.backfill }),
    failedLabel: "Corporate actions sweep failed",
    backfillMonths: async () => (await pendingHistoryBuckets(BACKFILL_STORE_KEYS.corporateActions, CA_WINDOW_DAYS)).length,
  });
}
