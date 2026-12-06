import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";

import {
  CAVEATS,
  DEFAULT_MONTHS,
  MAX_MONTHS,
  MIN_CLOSES,
  MIN_FYS,
  RECONSTRUCTED_METHOD,
  loadProgress,
  loadUniverse,
  runWalkForwardReconstruct,
} from "@/lib/market-data/walk-forward-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  try {
    const progress = await loadProgress();

    const universe = await loadUniverse();
    const withEnoughFys = universe.filter((c) => c.fyRows.length >= MIN_FYS);
    let reconstructedTotal = 0;
    try {
      reconstructedTotal = await db.predictionSnapshot.count({ where: { method: RECONSTRUCTED_METHOD } });
    } catch {
      reconstructedTotal = 0;
    }
    return NextResponse.json({
      progress,
      reconstructedTotal,
      universe: {
        companies: universe.length,
        withAtLeastTwoFys: withEnoughFys.length,
        minFys: MIN_FYS,
        minCloses: MIN_CLOSES,
        note:
          withEnoughFys.length === 0
            ? "no company has ≥ 2 stored fiscal years yet — the reconstruction unlocks as fundamentals are swept (status, not a defect; the fetch engines fill it)"
            : `${withEnoughFys.length} of ${universe.length} stored companies have ≥ 2 fiscal years — the honest reconstructable universe (per month-end the ≥ 100-closes floor applies too)`,
      },
      defaults: { months: DEFAULT_MONTHS, maxMonths: MAX_MONTHS, method: RECONSTRUCTED_METHOD },
      caveats: CAVEATS,
      note: "reconstructions are OWNER-TRIGGERED only (never auto-run) and idempotent per (ticker, month-end, method) — re-running a month refreshes the same rows",
    });
  } catch (err) {
    console.error("[api/walk-forward] GET failed:", err);
    return NextResponse.json({ ok: false, error: "The walk-forward status could not be read. Try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string; months?: number }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body?.action !== "reconstruct") {
      return NextResponse.json(
        { ok: false, error: 'Expected { action: "reconstruct", months?: 24 } — the only action this route accepts.' },
        { status: 400 },
      );
    }
    const months = Math.max(1, Math.min(MAX_MONTHS, Math.floor(Number.isFinite(body.months) ? (body.months as number) : DEFAULT_MONTHS)));

    const outcome = await runWalkForwardReconstruct(months);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err) {
    console.error("[api/walk-forward] POST failed:", err);
    return NextResponse.json({ ok: false, error: "The reconstruction pass failed — nothing was half-applied. Try again in a moment." }, { status: 500 });
  }
}
