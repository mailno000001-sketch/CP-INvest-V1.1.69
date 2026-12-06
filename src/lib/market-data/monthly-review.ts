import { db } from "@/lib/db";
import {
  assessPredictionAccuracy,
  resolveNearestCloseMove,
  coinFlipBandPct,
  type AccuracyRow,
} from "@/lib/engine/prediction-accuracy";
import { parseWeightSet, parseBiasOffsetStore, PREDICTION_WEIGHTS_SETTING_KEY, PREDICTION_BIAS_OFFSETS_SETTING_KEY } from "@/lib/engine/self-learning-weights";
import { readMasterEvidenceStore } from "./master-evidence-store";

const READ_CAP = 2000;

interface SnapRow {
  ticker: string;
  createdAt: Date;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}

export interface MonthlyPredictionReview {
  generatedAt: string;
  lines: string[];
  note: string;
}

export function isMonthlyReviewDay(dateKey: string): boolean {
  return dateKey.slice(8, 10) === "01";
}

export async function buildMonthlyPredictionReview(nowMs: number = Date.now()): Promise<MonthlyPredictionReview> {
  const lines: string[] = [];
  const now = nowMs;

  let ledger: ReturnType<typeof assessPredictionAccuracy> | null = null;
  try {
    const snapRows = (await db.predictionSnapshot.findMany({
      orderBy: { createdAt: "desc" },
      take: READ_CAP,
    })) as SnapRow[];

    const tickers = [...new Set(snapRows.map((r) => r.ticker))];
    const closesByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
    for (const ticker of tickers) {
      try {
        const pts = await db.stockPricePoint.findMany({
          where: { ticker },
          orderBy: { dateKey: "asc" },
          select: { dateKey: true, close: true },
        });
        closesByTicker.set(ticker, pts.map((p) => ({ dateKey: p.dateKey, close: p.close })));
      } catch {
        closesByTicker.set(ticker, []);
      }
    }

    const resolveRealized = (row: SnapRow, months: number): number | null =>
      resolveNearestCloseMove({
        points: closesByTicker.get(row.ticker) ?? [],
        priceAtPrediction: row.priceAtPrediction,
        dateKey: row.dateKey,
        createdAt: row.createdAt,
        months,
      });

    const accuracyRows: AccuracyRow[] = snapRows.map((r) => ({
      ticker: r.ticker,
      createdAt: r.createdAt,
      dateKey: r.dateKey,
      priceAtPrediction: r.priceAtPrediction,
      horizonMonths: r.horizonMonths,
      basePct: r.basePct,
      bearPct: r.bearPct,
      bullPct: r.bullPct,
      confidence: r.confidence,
      method: r.method,
      refused: r.method === "forward-prediction-refused",
      realizedPct3m: resolveRealized(r, 3),
      realizedPct6m: resolveRealized(r, 6),
      realizedPct12m: resolveRealized(r, 12),
      realizedPct24m: resolveRealized(r, 24),
    }));
    ledger = assessPredictionAccuracy(accuracyRows, now);
  } catch {
    ledger = null;
  }

  lines.push("MONTHLY PREDICTION REVIEW — the terminal's own measured record, one honest page.");
  if (ledger === null || ledger.empty) {
    lines.push(
      "The prediction ledger is empty or unreadable — no stored calls have matured yet. The review starts the month after the first predictions land; no number is invented to fill this page.",
    );
  } else {
    lines.push(`VERDICT: ${ledger.overallVerdict}`);
    for (const c of ledger.checkpoints) {
      if (c.evaluated === 0) continue;

      const band = coinFlipBandPct(c.evaluated);
      const dirRate = (Math.round((c.directionHitRatePct ?? 0) * 10) / 10).toFixed(1);

      const excess =
        c.excessHitRatePct != null
          ? ` · vs market ${(Math.round(c.excessHitRatePct * 10) / 10).toFixed(1)}% (${c.excessHitCount}/${c.excessEvaluated})`
          : "";
      lines.push(
        `${c.checkpointMonths}-month checkpoint: ${c.hitCount}/${c.evaluated} direction hits (${dirRate}%${band != null ? ` ± ${band.toFixed(1)}pp coin band` : ""})${excess}`,
      );
    }

    if (ledger.brierSkillScore != null) {
      lines.push(`BRIER SKILL: ${ledger.brierSkillScore.note}`);
    }

    const excessTotal = ledger.checkpoints.reduce((s, c) => s + c.excessEvaluated, 0);
    if (excessTotal > 0) {
      const excessHits = ledger.checkpoints.reduce((s, c) => s + c.excessHitCount, 0);
      lines.push(
        `AGAINST THE MARKET: beat the benchmark in ${excessHits} of ${excessTotal} scored case${excessTotal === 1 ? "" : "s"} (${(Math.round((excessHits / excessTotal) * 1000) / 10).toFixed(1)}%) — the value-added test (a +10% call in a +20% market is a miss).`,
      );
    }
    const league = ledger.league ?? [];
    if (league.length > 0) {
      lines.push(
        `METHOD LEAGUE: ${league
          .map((m) => {
            const c12 = m.checkpoints.find((x) => x.months === 12);
            const lead =
              c12 && c12.excessEvaluated > 0
                ? `beat-mkt ${(Math.round((c12.excessHitRatePct ?? 0) * 10) / 10).toFixed(1)}% (${c12.excessHitCount}/${c12.excessEvaluated}) of its matured 12m calls`
                : c12 && c12.evaluated > 0
                  ? `${(Math.round((c12.directionHitRatePct ?? 0) * 10) / 10).toFixed(1)}% of ${c12.evaluated}`
                  : "pending";
            return `${m.label ?? m.method} ${lead}`;
          })
          .join(" · ")}`,
      );
    }
    if (ledger.refusals.count > 0) {
      lines.push(
        `REFUSALS: ${ledger.refusals.count} honest refusals of ${ledger.totalSnapshots} stored calls (${ledger.refusals.ratePct != null ? `${(Math.round(ledger.refusals.ratePct * 10) / 10).toFixed(1)}%` : "n/a"}) — counted, never hidden.`,
      );
    }
  }

  try {
    const weightsRow = await db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } });
    const weights = weightsRow ? parseWeightSet(weightsRow.value) : null;
    lines.push(
      weights
        ? `LEARNED WEIGHTS: version ${weights.version} live (${Object.keys(weights.weights).length} factor weight${Object.keys(weights.weights).length === 1 ? "" : "s"}, each clamped [0.50, 1.50]).`
        : "LEARNED WEIGHTS: none learned yet — the engine runs unweighted (honest until the ledger earns an adjustment).",
    );
  } catch {
    lines.push("LEARNED WEIGHTS: store unreadable — reported as none this month (never guessed).");
  }
  try {
    const biasRow = await db.appSetting.findUnique({ where: { key: PREDICTION_BIAS_OFFSETS_SETTING_KEY } });
    const bias = biasRow ? parseBiasOffsetStore(biasRow.value) : null;
    lines.push(
      bias
        ? `BIAS CORRECTIONS: ${bias.sectors ? Object.keys(bias.sectors).length : 0} sector + ${bias.sizeBuckets ? Object.keys(bias.sizeBuckets).length : 0} size-bucket offsets live (each clamped ±5pp).`
        : "BIAS CORRECTIONS: none measured yet — no bucket has cleared the 10-sample floor.",
    );
  } catch {
    lines.push("BIAS CORRECTIONS: store unreadable — reported as none this month (never guessed).");
  }
  try {
    const evidence = await readMasterEvidenceStore();
    lines.push(
      Object.keys(evidence.store).length > 0
        ? `MASTER EVIDENCE: ${Object.keys(evidence.store).length} of 5 masters evidence-weighted in the consensus (${evidence.factors.map((f) => `${f.ruleId} ×${f.factor.toFixed(2)}`).join(", ")}).`
        : "MASTER EVIDENCE: no master has cleared the 5-row honesty floor yet — the consensus rides the rule counts alone (factor 1 for every master).",
    );
  } catch {
    lines.push("MASTER EVIDENCE: store unreadable — reported as none this month (never guessed).");
  }

  lines.push(
    "RITUAL NOTE: this page regenerates on the 1st of every month from the same pure engines the Prediction Scoreboard serves — read it before adjusting anything.",
  );

  return {
    generatedAt: new Date(now).toISOString(),
    lines,
    note: "the monthly prediction review (Phase 5 item 28) — one honest page on the 1st of each month",
  };
}
