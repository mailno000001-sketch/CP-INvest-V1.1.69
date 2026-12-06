import { NextResponse } from "next/server";
import { runSwingAiDeepRead, minerviniRulebookStats } from "@/lib/engine/swing-ai-engine";
import { buildSwingAiInputForTicker } from "@/lib/swing-ai-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    const bundle = await buildSwingAiInputForTicker(ticker);
    if ("error" in bundle) {
      return NextResponse.json({ ok: false, error: bundle.error }, { status: bundle.status });
    }

    const verdict = await runSwingAiDeepRead(bundle.input);

    let ledgerWrite: { written: number; skipped: number } | null = null;
    if (!verdict.degraded && verdict.confirmation != null && verdict.confirmation.action !== "ABSTAIN") {
      try {
        const { persistAiConfirmations } = await import("@/lib/signal-ledger-service");
        ledgerWrite = await persistAiConfirmations(new Date(), [
          { ticker: bundle.input.ticker, module: "SWING", confirmation: verdict.confirmation, aiScorePct: verdict.scorePct, summary: verdict.summary },
        ]);
      } catch (err) {
        console.error("swing-ai confirmation ledger persist failed", err);
      }
    }

    return NextResponse.json({
      ok: true,
      ticker: bundle.input.ticker,
      company: bundle.input.companyName,
      deterministic: bundle.deterministic,
      automatedSignal: bundle.input.automatedSignal,
      ai: verdict,
      ledgerWrite,
      rulebook: minerviniRulebookStats(),
      disclaimer:
        "Educational rulebook read of Mark Minervini's published methodology — never investment advice; signals advise, the human decides.",
    });
  } catch (error) {
    console.error("swing-ai error", error);
    return NextResponse.json({ ok: false, error: "The Swing AI deep read failed" }, { status: 500 });
  }
}
