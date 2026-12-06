import { NextResponse } from "next/server";
import { GRADE_THRESHOLDS, gradeThresholdsEvidence } from "@/lib/engine/grade-thresholds";
import { readScoringOutcomeRows } from "@/lib/market-data/scoring-outcome-rows";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const read = await readScoringOutcomeRows();
    const evidence = gradeThresholdsEvidence({
      rows: read.rows.map((r) => ({ score: r.ii, realizedForwardPct: r.realized12mPct })),
    });
    return NextResponse.json({
      evidence,
      GRADE_THRESHOLDS,
      rowsRead: read.rowsRead,
      read: {
        rowsRead: read.rowsRead,
        distinctTickers: read.distinctTickers,
        rowsRealized: read.rowsRealized,
        note: read.note,
      },
      note:
        `${read.note} · measured on the Defensive Strength score column (the flagship whose grade every card prints; the 85/70/55/40 ladder is shared by every 0–100 engine) · ` +
        `the grade cutoffs are hand-set and stand — this is the evidence panel, never a silent change`,
    });
  } catch (err) {
    console.error("[api/grade-thresholds] GET failed:", err);
    return NextResponse.json(
      { ok: false, error: "The grade-thresholds evidence study failed — could not read the stored snapshots. Try again in a moment." },
      { status: 500 },
    );
  }
}
