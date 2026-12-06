import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import {
  explainScore,
  explainSwingSignal,
  explainStockScope,
  explainInvestmentSignal,
  type PredictionSummaryLite,
  type ExitSignalEvidenceLite,
  type ExplainSwingRow,
} from "@/lib/engine/explain";
import type { SwingBoardRow } from "@/lib/engine/swing-board";

import type { StockDetail } from "@/lib/engine/types";

export const dynamic = "force-dynamic";

interface SwingEvidence {
  setup?: string;
  quality?: string;
  entryLow?: number | null;
  entryHigh?: number | null;
  stop?: number | null;
  target?: number | null;
  notes?: string[];
  conviction?: string | null;
  signal?: string | null;
  riskRewardRatio?: number | null;
  generatedAtKey?: string;
  trend?: string | null;
  rsi14?: number | null;
  stopPct?: number | null;
  targetPct?: number | null;
  atr?: number | null;
  reasons?: string[] | null;
  volumeConfirm?: { verdict?: string; upVolDownVolRatio?: number | null; barsUsed?: number | null; note?: string } | null;
  earningsCollision?: { dateKey?: string; daysAway?: number; confirmed?: boolean; note?: string } | null;
}

interface ExitEvidence {
  conviction?: string | null;
  horizonMonths?: number | null;
  reasons?: string[];
  source?: string | null;
}

function swingRowFromEvidence(ticker: string, ev: SwingEvidence): ExplainSwingRow {
  return {
    symbol: ticker,
    trend: (ev.trend === "UP" || ev.trend === "DOWN" || ev.trend === "FLAT" ? ev.trend : "UNKNOWN") as SwingBoardRow["trend"],
    rsi14: ev.rsi14 ?? null,
    setup: (ev.setup === "PULLBACK_TO_SUPPORT" || ev.setup === "DIVERGENCE" || ev.setup === "NO_SETUP" ? ev.setup : null),
    quality: (ev.quality === "A" || ev.quality === "B" || ev.quality === "C" || ev.quality === "D" ? ev.quality : null),
    entryLow: ev.entryLow ?? null,
    entryHigh: ev.entryHigh ?? null,
    stop: ev.stop ?? null,
    target: ev.target ?? null,
    notes: ev.notes ?? [],
    conviction: (ev.conviction === "HIGH" || ev.conviction === "MEDIUM" || ev.conviction === "LOW" ? ev.conviction : null) as SwingBoardRow["conviction"],
    signal: (ev.signal === "BUY" || ev.signal === "WATCH" || ev.signal === "NONE" ? ev.signal : null) as SwingBoardRow["signal"],
    riskRewardRatio: ev.riskRewardRatio ?? null,
    stopPct: ev.stopPct ?? null,
    targetPct: ev.targetPct ?? null,
    atr: ev.atr ?? null,
    reasons: ev.reasons ?? undefined,
    volumeConfirm:
      ev.volumeConfirm &&
      typeof ev.volumeConfirm.verdict === "string" &&
      (ev.volumeConfirm.verdict === "CONFIRMS" || ev.volumeConfirm.verdict === "DRY" || ev.volumeConfirm.verdict === "CHURN" || ev.volumeConfirm.verdict === "ABSTAINS")
        ? {
            upVolDownVolRatio: ev.volumeConfirm.upVolDownVolRatio ?? null,
            verdict: ev.volumeConfirm.verdict,
            barsUsed: ev.volumeConfirm.barsUsed ?? 0,
            note: ev.volumeConfirm.note ?? "",
          }
        : null,
    earningsCollision:
      ev.earningsCollision && typeof ev.earningsCollision.daysAway === "number"
        ? {
            dateKey: ev.earningsCollision.dateKey ?? "",
            daysAway: ev.earningsCollision.daysAway,
            confirmed: ev.earningsCollision.confirmed ?? false,
            note: ev.earningsCollision.note ?? "",
          }
        : null,
  };
}

async function latestPrediction(ticker: string): Promise<PredictionSummaryLite | null> {
  try {
    const row = await db.predictionSnapshot.findFirst({
      where: { ticker, method: "forward-prediction" },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      select: { basePct: true, bearPct: true, bullPct: true, confidence: true },
    });
    if (!row) return null;
    if (row.basePct == null && row.bearPct == null && row.bullPct == null) {
      return { basePct: null, bearPct: null, bullPct: null, confidence: null, insufficientReason: "no usable stored 12-month band for this ticker yet" };
    }
    return { basePct: row.basePct, bearPct: row.bearPct, bullPct: row.bullPct, confidence: row.confidence };
  } catch {
    return null;
  }
}

async function latestSwingSignal(ticker: string): Promise<SwingEvidence | null> {
  try {
    const row = await db.signalRecord.findFirst({
      where: { kind: "SWING", ticker },
      orderBy: [{ generatedAtKey: "desc" }, { createdAt: "desc" }],
      select: { evidenceJson: true, generatedAtKey: true },
    });
    if (!row?.evidenceJson) return null;
    const parsed = JSON.parse(row.evidenceJson) as SwingEvidence;
    return parsed && typeof parsed === "object" ? { ...parsed, generatedAtKey: row.generatedAtKey } : null;
  } catch {
    return null;
  }
}

async function latestExitSignal(ticker: string): Promise<ExitSignalEvidenceLite | null> {
  try {
    const row = await db.signalRecord.findFirst({
      where: { kind: "EXIT", ticker },
      orderBy: [{ generatedAtKey: "desc" }, { createdAt: "desc" }],
      select: { verdict: true, evidenceJson: true, generatedAtKey: true },
    });
    if (!row) return null;
    let evidence: ExitEvidence = {};
    try {
      const parsed = row.evidenceJson ? (JSON.parse(row.evidenceJson) as ExitEvidence) : {};
      if (parsed && typeof parsed === "object") evidence = parsed;
    } catch {
      evidence = {};
    }
    return {
      verdict: row.verdict ?? "",
      conviction: evidence.conviction ?? null,
      horizonMonths: typeof evidence.horizonMonths === "number" ? evidence.horizonMonths : null,
      reasons: Array.isArray(evidence.reasons) ? evidence.reasons.filter((r) => typeof r === "string") : [],
      source: evidence.source ?? null,
      generatedAtKey: row.generatedAtKey ?? null,
    };
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "ticker query parameter required (e.g. ?ticker=RELIANCE)" }, { status: 400 });
    }
    const company = await db.company.findFirst({ where: { ticker }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `no stored company for ticker ${ticker}` }, { status: 404 });
    }
    const detail: StockDetail | null = await getStockDetail(company.id);
    if (!detail) {
      return NextResponse.json({ ok: false, error: `no stored analysis for ticker ${ticker}` }, { status: 404 });
    }

    const [prediction, swingEvidence, exitSignal] = await Promise.all([
      latestPrediction(ticker),
      latestSwingSignal(ticker),
      latestExitSignal(ticker),
    ]);

    const score = explainScore(detail);
    const swing = explainSwingSignal(
      swingEvidence ? swingRowFromEvidence(ticker, swingEvidence) : null,
      null,
    );
    if (swingEvidence?.generatedAtKey) {
      swing.dataCaveat = `Latest stored swing read from ${swingEvidence.generatedAtKey}; the board re-scans regularly.`;
    }
    const scope = explainStockScope(detail, prediction);
    const investment = explainInvestmentSignal(detail, exitSignal);

    return NextResponse.json({
      ok: true,
      ticker,
      score,
      swing,
      scope,
      investment,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message?.slice(0, 200) ?? "explain failed" }, { status: 500 });
  }
}
