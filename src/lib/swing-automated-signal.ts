import { db } from "@/lib/db";
import type { AutomatedSignalContext } from "@/lib/engine/ai-signal-confirmation";
import { swingSetup, type SwingBar } from "@/lib/engine/swing-setup";
import { buildTickerContext, validThesisStatus } from "@/lib/exit-signal-context";
import { buildExitSignal } from "@/lib/engine/exit-signals";

export async function automatedSwingSignalForTicker(
  tickerRaw: string,
  bars: readonly SwingBar[],
  dbx: typeof db = db,
): Promise<AutomatedSignalContext | null> {
  const ticker = tickerRaw.trim().toUpperCase();
  if (ticker.length === 0) return null;
  const setup = swingSetup(ticker, bars);
  const setupReasons = setup.reasons ?? [];
  const setupSignal = setup.signal ?? (setup.setup === "NO_SETUP" ? "NONE" : "WATCH");
  const boardNote =
    `swing-board engine: setup ${setup.setup} · signal ${setupSignal} · conviction ${setup.conviction ?? "not graded"} · quality ${setup.quality}` +
    (setupReasons.length > 0 ? ` — ${setupReasons.slice(0, 3).join(" · ")}` : "");
  let out: AutomatedSignalContext | null =
    setupSignal === "NONE" && setup.setup === "NO_SETUP"
      ? null
      : { signal: setupSignal, note: boardNote, source: "swing-board engine (deterministic Minervini structures + conviction modifiers)" };
  try {
    const [holding, watched] = await Promise.all([
      dbx.holding.findFirst({
        where: { archivedAt: null, company: { ticker } },
        select: { id: true, purchaseDate: true, reviews: { select: { date: true, status: true } } },
      }),
      dbx.watchlistItem.findFirst({ where: { kind: "STOCK", ticker }, select: { id: true } }),
    ]);
    if (holding == null && watched == null) return out;
    const ctx = await buildTickerContext(ticker);
    let thesisStatus: Parameters<typeof buildExitSignal>[0]["thesisStatus"] = null;
    let holdingDays: number | null = null;
    if (holding != null) {
      const sortedReviews = [...(holding.reviews ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));
      thesisStatus = validThesisStatus(sortedReviews[0]?.status);
      holdingDays =
        holding.purchaseDate != null
          ? Math.max(0, Math.round((Date.now() - new Date(holding.purchaseDate).getTime()) / 86_400_000))
          : null;
    }
    const result = buildExitSignal({
      ticker,
      holdingDays,
      thesisStatus,
      predictionDirection: { basePct12m: ctx.predictionBasePct, confidence: ctx.predictionConfidence },
      technicalTrend: ctx.technicalTrend,
      valuationVerdict: ctx.valuationVerdict as "Cheap" | "Fair" | "Expensive" | null,
      scoreTrendPct: ctx.scoreTrendPct,
      alertsActive: ctx.alerts,
      coffeeCanStatus: ctx.coffeeCanStatus as "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null,
      realizedVolPct: ctx.realizedVolPct,
    });
    const exitSignal =
      result.signal === "EXIT REVIEW" ? "SELL" : result.signal === "REVIEW SOON" ? "REVIEW SOON" : result.signal;
    const exitNote =
      `exit-signals engine (${holding != null ? "holding" : "watchlist"}): ${result.signal} · conviction ${result.conviction}` +
      (result.reasons.length > 0 ? ` — ${result.reasons.slice(0, 3).join(" · ")}` : "");
    out = {
      signal: exitSignal,
      note: `${exitNote} · alongside: ${boardNote}`,
      source: `exit-signals engine + swing-board engine (${holding != null ? "a held name" : "a watchlist name"})`,
    };
  } catch {
  }
  return out;
}
