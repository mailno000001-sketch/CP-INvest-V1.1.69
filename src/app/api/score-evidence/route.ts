import { NextResponse } from "next/server";
import { SCORE_EVIDENCE_MIN_ROWS, SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT } from "@/lib/engine/score-ic-spreads";

import { buildEvidenceContext, runScoreEvidenceLearn } from "@/lib/market-data/prediction-learn-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const ctx = await buildEvidenceContext();

    return NextResponse.json({
      perMaster: ctx.perMaster.map((m) => ({ master: m.master, label: m.label, evidence: m.evidence })),
      consensus: ctx.consensus,

      termStructure: ctx.termStructure,

      headline: ctx.headline,
      calibration: ctx.calibration,
      overlap: ctx.overlap,
      capStudy: ctx.capStudy,
      coverage: ctx.coverage,
      read: ctx.read,
      caveats: [
        SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT,
        "the forward returns use the nearest-close rule with a 45-day tolerance on both legs — a return whose close is missing inside the window is null, never guessed",
        `a column needs ≥ ${SCORE_EVIDENCE_MIN_ROWS} usable rows per horizon before any evidence exists (the engine's honesty floor)`,
        "every rank IC rides its 95% Fisher-z confidence interval — an IC whose interval includes 0 is not distinguishable from zero at that sample size (v1.9.3 FIX-G)",
      ],
      note: "the scores must prove they rank futures — a positive spread + a positive rank IC + a top-beats-bottom rate above 50% means higher scores were actually followed by higher forward returns",
    });
  } catch (err) {
    console.error("[api/score-evidence] GET failed:", err);
    return NextResponse.json({ ok: false, error: "The score evidence study failed — could not read the stored snapshots. Try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body?.action !== "learn") {
      return NextResponse.json(
        { ok: false, error: 'Expected { action: "learn" } — the only action this route accepts.' },
        { status: 400 },
      );
    }

    const outcome = await runScoreEvidenceLearn();
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err) {
    console.error("[api/score-evidence] POST failed:", err);
    return NextResponse.json({ ok: false, error: "The evidence learn pass failed — try again in a moment." }, { status: 500 });
  }
}
