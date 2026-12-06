import { NextResponse } from "next/server";
import { runLongTermAiDeepRead, runLongTermAiBestPick, longTermRulebookStats } from "@/lib/engine/longterm-ai-engine";
import {
  buildLongTermAiInputForTicker,
  buildLongTermAiCandidatesBoard,
  bestPickInputOf,
} from "@/lib/lt-ai-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const tickerParam = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    const limitRaw = Number(url.searchParams.get("limit") ?? "6");
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(10, Math.round(limitRaw)) : 6;

    if (tickerParam === "") {
      const board = await buildLongTermAiCandidatesBoard(limit);
      const ai = await runLongTermAiBestPick(bestPickInputOf(board));
      return NextResponse.json({
        ok: true,
        board,
        ai,
        rulebook: longTermRulebookStats(),
        disclaimer:
          "Educational rulebook read of Peter Lynch's and Saurabh Mukherjea's published methodologies — never investment advice; signals advise, the human decides.",
      });
    }

    const bundle = await buildLongTermAiInputForTicker(tickerParam);
    if ("error" in bundle) {
      return NextResponse.json({ ok: false, error: bundle.error }, { status: bundle.status });
    }
    const ticker = bundle.input.ticker;

    const ai = await runLongTermAiDeepRead(bundle.input);

    let ledgerWrite: { written: number; skipped: number } | null = null;
    if (!ai.degraded && ai.aiSignal !== "NONE") {
      try {
        const { persistLongTermReads } = await import("@/lib/signal-ledger-service");
        ledgerWrite = await persistLongTermReads(new Date(), [
          {
            ticker,
            aiSignal: ai.aiSignal,
            aiConviction: ai.aiConviction,
            scorePct: ai.scorePct,
            lynchCategoryRead: ai.lynchCategoryRead,
            mukherjeaFilterRead: ai.mukherjeaFilterRead,
            automatedSignal: bundle.input.automatedSignal?.signal ?? "NONE",
            summary: ai.summary,
            riskFlags: ai.riskFlags,
            confirmation: ai.confirmation,
          },
        ]);
      } catch (err) {
        console.error("longterm-ai ledger persist failed", err);
      }
    }

    if (!ai.degraded && ai.confirmation != null && ai.confirmation.action !== "ABSTAIN") {
      try {
        const { persistAiConfirmations } = await import("@/lib/signal-ledger-service");
        await persistAiConfirmations(new Date(), [
          { ticker, module: "LONG_TERM", confirmation: ai.confirmation, aiScorePct: ai.scorePct, summary: ai.summary },
        ]);
      } catch (err) {
        console.error("longterm-ai confirmation ledger persist failed", err);
      }
    }

    return NextResponse.json({
      ok: true,
      ticker,
      company: bundle.company.name,
      automatedSignal: bundle.input.automatedSignal,
      deterministicNotes: bundle.input.deterministicNotes,
      fundamentalsNote: bundle.input.fundamentalsNote,
      ai,
      ledgerWrite,
      rulebook: longTermRulebookStats(),
      disclaimer:
        "Educational rulebook read of Peter Lynch's and Saurabh Mukherjea's published methodologies — never investment advice; signals advise, the human decides.",
    });
  } catch (error) {
    console.error("longterm-ai error", error);
    return NextResponse.json({ ok: false, error: "The Long-term AI deep read failed" }, { status: 500 });
  }
}
