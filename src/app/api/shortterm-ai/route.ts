import { NextResponse } from "next/server";
import { runShortTermAiDeepRead, greenblattRulebookStats } from "@/lib/engine/shortterm-ai-engine";
import { buildSituationsBoard, buildShortTermAiInputForTicker } from "@/lib/shortterm-ai-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const tickerParam = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    const nowMs = Date.now();

    if (tickerParam === "") {
      const board = await buildSituationsBoard(nowMs);
      return NextResponse.json({
        ok: true,
        board,
        rulebook: greenblattRulebookStats(),
        disclaimer:
          "Educational rulebook read of Joel Greenblatt's published three-book methodology — never investment advice; signals advise, the human decides.",
      });
    }

    const bundle = await buildShortTermAiInputForTicker(tickerParam);
    if ("error" in bundle) {
      return NextResponse.json({ ok: false, error: bundle.error }, { status: bundle.status });
    }
    const ticker = bundle.input.ticker;
    const signal = bundle.deterministic.signal;

    const ai = await runShortTermAiDeepRead(bundle.input);

    let ledgerWrite: { written: number; skipped: number } | null = null;
    if (!ai.degraded && ai.aiSignal !== "NONE") {
      try {
        const { persistShortTermReads } = await import("@/lib/signal-ledger-service");
        ledgerWrite = await persistShortTermReads(new Date(), [
          {
            ticker,
            aiSignal: ai.aiSignal,
            aiConviction: ai.aiConviction,
            scorePct: ai.scorePct,
            situationClassification: ai.situationClassification,
            deterministicSignal: signal.verdict,
            situationCount: bundle.deterministic.events.situationCount,
            flagKinds: bundle.deterministic.events.flags.map((f) => f.kind),
            marginOfSafetyRead: ai.marginOfSafetyRead,
            insiderRead: ai.insiderRead,
            summary: ai.summary,
            riskFlags: ai.riskFlags,
            confirmation: ai.confirmation,
          },
        ]);
      } catch (err) {
        console.error("shortterm-ai ledger persist failed", err);
      }
    }

    if (!ai.degraded && ai.confirmation != null && ai.confirmation.action !== "ABSTAIN") {
      try {
        const { persistAiConfirmations } = await import("@/lib/signal-ledger-service");
        await persistAiConfirmations(new Date(), [
          { ticker, module: "SHORT_TERM", confirmation: ai.confirmation, aiScorePct: ai.scorePct, summary: ai.summary },
        ]);
      } catch (err) {
        console.error("shortterm-ai confirmation ledger persist failed", err);
      }
    }

    return NextResponse.json({
      ok: true,
      ticker,
      company: bundle.company.name,
      deterministic: bundle.deterministic,
      automatedSignal: bundle.input.automatedSignal,
      ai,
      ledgerWrite,
      rulebook: greenblattRulebookStats(),
      disclaimer:
        "Educational rulebook read of Joel Greenblatt's published three-book methodology — never investment advice; signals advise, the human decides.",
    });
  } catch (error) {
    console.error("shortterm-ai error", error);
    return NextResponse.json({ ok: false, error: "The Short-term AI deep read failed" }, { status: 500 });
  }
}
