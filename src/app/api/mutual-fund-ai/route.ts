import { NextResponse } from "next/server";
import { runMutualFundAiDeepRead, halanMfRulebookStats } from "@/lib/engine/mutual-fund-ai-engine";
import { buildHalanMfBoard, buildMutualFundAiInputForFund, loadBestFundCandidates } from "@/lib/mutual-fund-ai-service";
import { recommendBestFunds } from "@/lib/engine/fund-recommend";

export const dynamic = "force-dynamic";

const DISCLAIMER =
  "Educational rulebook read of Monika Halan's published two-book methodology (Let's Talk Money 2018 + Let's Talk Mutual Funds 2023) — never investment advice; signals advise, the human decides.";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const idParam = (url.searchParams.get("id") ?? url.searchParams.get("fund") ?? "").trim();
    const nowMs = Date.now();

    if (idParam === "") {
      const board = await buildHalanMfBoard(nowMs);
      return NextResponse.json({
        ok: true,
        board,
        rulebook: halanMfRulebookStats(),
        disclaimer: DISCLAIMER,
      });
    }

    const bundle = await buildMutualFundAiInputForFund(idParam);
    if ("error" in bundle) {
      return NextResponse.json({ ok: false, error: bundle.error }, { status: bundle.status });
    }

    const ai = await runMutualFundAiDeepRead(bundle.input);

    let ledgerWrite: { written: number; skipped: number } | null = null;
    if (!ai.degraded && ai.aiSignal !== "NONE") {
      try {
        const { persistMutualFundReads } = await import("@/lib/signal-ledger-service");
        ledgerWrite = await persistMutualFundReads(new Date(), [
          {
            fundId: bundle.row.id,
            schemeName: bundle.row.schemeName,
            aiSignal: ai.aiSignal,
            aiConviction: ai.aiConviction,
            scorePct: ai.scorePct,
            cellFitRead: ai.cellFitRead,
            deterministicVerdict: bundle.deterministic.signal.verdict,
            hardFails: bundle.deterministic.fit.hardFails,
            summary: ai.summary,
            riskFlags: ai.riskFlags,
            confirmation: ai.confirmation,
          },
        ]);
      } catch (err) {
        console.error("mutual-fund-ai ledger persist failed", err);
      }
    }

    if (!ai.degraded && ai.confirmation != null && ai.confirmation.action !== "ABSTAIN") {
      try {
        const { persistAiConfirmations } = await import("@/lib/signal-ledger-service");
        await persistAiConfirmations(new Date(), [
          { ticker: bundle.row.schemeName.slice(0, 120), module: "MUTUAL_FUND", confirmation: ai.confirmation, aiScorePct: ai.scorePct, summary: ai.summary },
        ]);
      } catch (err) {
        console.error("mutual-fund-ai confirmation ledger persist failed", err);
      }
    }

    return NextResponse.json({
      ok: true,
      fund: { id: bundle.row.id, schemeName: bundle.row.schemeName, category: bundle.row.category, fundHouse: bundle.row.fundHouse },
      deterministic: {
        legs: bundle.deterministic.fit.legs,
        cells: bundle.deterministic.fit.cells,
        measurableLegs: bundle.deterministic.fit.measurableLegs,
        passedLegs: bundle.deterministic.fit.passedLegs,
        hardFails: bundle.deterministic.fit.hardFails,
        note: bundle.deterministic.fit.note,
        signal: bundle.deterministic.signal,
      },
      automatedSignal: bundle.input.automatedSignal,
      ai,
      ledgerWrite,
      rulebook: halanMfRulebookStats(),
      disclaimer: DISCLAIMER,
    });
  } catch (error) {
    console.error("mutual-fund-ai error", error);
    return NextResponse.json({ ok: false, error: "The Mutual fund AI deep read failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    let body: { validateBest?: boolean; topN?: number } = {};
    try {
      body = (await request.json()) as { validateBest?: boolean; topN?: number };
    } catch {
      body = {};
    }
    if (body.validateBest !== true) {
      return NextResponse.json({ ok: false, error: 'POST body must be { "validateBest": true, "topN": 3-10 }' }, { status: 400 });
    }
    const topN = Math.min(10, Math.max(3, Number(body.topN ?? 6) || 6));

    const { candidates } = await loadBestFundCandidates();
    const result = recommendBestFunds(candidates, { perCategory: 3, overallCount: topN });
    const picks = result.overall;

    const reads: Array<{
      rank: number;
      fundId: string;
      schemeName: string;
      category: string | null;
      compositeScore: number | null;
      fundScore: number | null;
      ai: Awaited<ReturnType<typeof runMutualFundAiDeepRead>>;
    }> = [];

    for (const pick of picks) {
      const bundle = await buildMutualFundAiInputForFund(pick.fundId, { rank: pick.rank, compositeScore: pick.compositeScore });
      if ("error" in bundle) continue;
      const ai = await runMutualFundAiDeepRead(bundle.input);
      reads.push({
        rank: pick.rank,
        fundId: pick.fundId,
        schemeName: pick.schemeName,
        category: pick.category,
        compositeScore: pick.compositeScore,
        fundScore: pick.fundScore,
        ai,
      });

      if (!ai.degraded && ai.confirmation != null && ai.confirmation.action !== "ABSTAIN") {
        try {
          const { persistAiConfirmations } = await import("@/lib/signal-ledger-service");
          await persistAiConfirmations(new Date(), [
            { ticker: pick.schemeName.slice(0, 120), module: "MUTUAL_FUND", confirmation: ai.confirmation, aiScorePct: ai.scorePct, summary: ai.summary },
          ]);
        } catch (err) {
          console.error("mutual-fund-ai best-validation confirmation persist failed", err);
        }
      }
      if (!ai.degraded && ai.aiSignal !== "NONE") {
        try {
          const { persistMutualFundReads } = await import("@/lib/signal-ledger-service");
          await persistMutualFundReads(new Date(), [
            {
              fundId: pick.fundId,
              schemeName: pick.schemeName,
              aiSignal: ai.aiSignal,
              aiConviction: ai.aiConviction,
              scorePct: ai.scorePct,
              cellFitRead: ai.cellFitRead,
              deterministicVerdict: `BEST PICK #${pick.rank}`,
              hardFails: [],
              summary: ai.summary,
              riskFlags: ai.riskFlags,
              confirmation: ai.confirmation,
            },
          ]);
        } catch (err) {
          console.error("mutual-fund-ai best-validation persist failed", err);
        }
      }
    }

    const confirmed = reads.filter((r) => r.ai.confirmation?.action === "CONFIRM" || r.ai.confirmation?.action === "UPGRADE").length;
    const challenged = reads.filter((r) => r.ai.confirmation?.action === "DOWNGRADE" || r.ai.confirmation?.action === "REJECT").length;

    return NextResponse.json({
      ok: true,
      podiumSize: picks.length,
      fundsEvaluated: candidates.length,
      reads,
      summary:
        picks.length === 0
          ? "No stored deep funds carry enough measured data for the best-funds composite — the podium is honestly empty, never guessed."
          : `The AI rulebook engine re-read the automated podium of ${picks.length}: ${confirmed} CONFIRM/UPGRADE, ${challenged} DOWNGRADE/REJECT${reads.length - confirmed - challenged > 0 ? `, ${reads.length - confirmed - challenged} abstain` : ""} — every verdict carries its reason and the decisive rule ids.`,
      rulebook: halanMfRulebookStats(),
      disclaimer: DISCLAIMER,
    });
  } catch (error) {
    console.error("mutual-fund-ai validateBest error", error);
    return NextResponse.json({ ok: false, error: "The best-funds AI validation failed" }, { status: 500 });
  }
}
