import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildMonthlyPredictionReview } from "@/lib/market-data/monthly-review";
import { computeGoalState } from "@/lib/goal-service";
import { buildPillarEvidence } from "@/lib/engine/pillar-evidence";
import { classifyMaturedPrediction } from "@/lib/engine/error-taxonomy";
import { checkpointDate, resolveNearestCloseMove } from "@/lib/engine/prediction-accuracy";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const nowMs = Date.now();
    const monthKey = new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 7);
    const existing = await db.monthlyDiaryRow.findUnique({ where: { monthKey } });
    if (existing) {

      try {
        return NextResponse.json({
          monthKey,
          persisted: true,
          generatedAtKey: existing.generatedAtKey,
          review: JSON.parse(existing.reviewJson),
          goal: JSON.parse(existing.goalJson),
          evidence: JSON.parse(existing.evidenceJson),
          challenge: JSON.parse(existing.challengeJson),
          note: "this month's page is already written (first-observation-wins — the diary is a record, not a chalkboard)",
        });
      } catch {
        console.warn("[monthly-review] corrupt diary row for", monthKey, "— regenerating this month's page");
      }
    }

    const review = await buildMonthlyPredictionReview(nowMs);

    let goal: Record<string, unknown> | null = null;
    try {
      const state = await computeGoalState();
      goal = {
        asOfKey: state.asOfKey,
        corpus: state.valuation.corpus,
        invested: state.valuation.invested,
        requiredCagrNowPct: state.requiredCagrNowPct,
        pathPercentile: state.pathPercentile,
        pGoalPct: state.pGoalPct,

        pGoalPrimaryPct: state.pGoalPrimaryPct,
        pGoalPrimaryBasis: state.pGoalPrimaryBasis,
        pGoalPrimaryNote: state.pGoalPrimaryNote,
        xirrOverallPct: state.xirrOverallPct,
        xirrExcess3yPct: state.xirrExcess3yPct,
        phaseLabel: state.phaseLabel,
        alertFlags: state.alertFlags,
        levers: state.levers,
      };
    } catch {
      goal = null;
    }

    let evidence: ReturnType<typeof buildPillarEvidence> | null = null;
    try {
      const snapRows = await db.predictionSnapshot.findMany({
        orderBy: { createdAt: "desc" },
        take: 1200,
        select: { ticker: true, createdAt: true, dateKey: true, priceAtPrediction: true, horizonMonths: true, basePct: true, bearPct: true, bullPct: true, confidence: true, method: true, driversJson: true },
      });
      const matured = snapRows.filter((r) => r.method === "forward-prediction" && r.basePct !== null && nowMs >= checkpointDate(r.createdAt, 12).getTime());

      const tickers = [...new Set(matured.map((r) => r.ticker))];
      const closesByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
      if (tickers.length > 0) {
        const boundsByTicker = new Map<string, { lo: string; hi: string }>();
        for (const r of matured) {
          const checkpointKey = new Date(checkpointDate(r.createdAt, 12).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
          const b = boundsByTicker.get(r.ticker);
          if (!b) boundsByTicker.set(r.ticker, { lo: r.dateKey, hi: checkpointKey });
          else {
            if (r.dateKey < b.lo) b.lo = r.dateKey;
            if (checkpointKey > b.hi) b.hi = checkpointKey;
          }
        }
        await Promise.all([...boundsByTicker.entries()].map(async ([t, b]) => {
          try {
            const closeRows = await db.stockPricePoint.findMany({
              where: { ticker: t, dateKey: { gte: b.lo, lte: b.hi } },
              orderBy: { dateKey: "asc" },
              select: { dateKey: true, close: true, adjustedClose: true },
            });
            const arr: Array<{ dateKey: string; close: number }> = [];
            for (const c of closeRows) {
              const close = c.adjustedClose ?? c.close;
              if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) continue;
              arr.push({ dateKey: c.dateKey, close });
            }
            closesByTicker.set(t, arr);
          } catch {
            closesByTicker.set(t, []);
          }
        }));
      }
      const categoryRows: Array<{ category: string; passPct: number | null; forwardReturnPct: number | null }> = [];
      const misses: Array<{ cause: string }> = [];
      for (const r of matured) {
        const realized = resolveNearestCloseMove({
          points: closesByTicker.get(r.ticker) ?? [],
          priceAtPrediction: r.priceAtPrediction,
          dateKey: r.dateKey,
          createdAt: r.createdAt,
          months: 12,
        });
        if (realized === null) continue;

        let drivers: Array<{ factor: string; contributionPct: number }> = [];
        try {
          drivers = (JSON.parse(r.driversJson) as Array<{ factor: string; contributionPct: number }>) ?? [];
        } catch {
          drivers = [];
        }
        for (const d of drivers) {
          if (typeof d.contributionPct !== "number" || !Number.isFinite(d.contributionPct)) continue;
          const cat = d.factor.split(":")[0]?.trim() || d.factor;
          categoryRows.push({ category: cat, passPct: d.contributionPct, forwardReturnPct: realized });
        }

        if (Math.sign(realized) !== Math.sign(r.basePct as number)) {
          let echo: import("@/lib/engine/error-taxonomy").DecompositionEcho | null = null;
          try {
            echo = ((JSON.parse(r.driversJson) as { decomposition?: import("@/lib/engine/error-taxonomy").DecompositionEcho }).decomposition) ?? null;
          } catch {
            echo = null;
          }
          const cls = classifyMaturedPrediction({ basePct: r.basePct, realizedPct: realized, bearPct: r.bearPct, bullPct: r.bullPct, driversJsonEcho: echo });
          if (cls) misses.push({ cause: cls.tag });
        }
      }
      evidence = buildPillarEvidence(categoryRows, misses);
    } catch {
      evidence = null;
    }

    let challenge: { attempts: number; lastLogLine: string | null; note: string } = { attempts: 0, lastLogLine: null, note: "no learn attempts recorded this quarter" };
    try {
      const since = new Date(nowMs - 90 * 86_400_000);
      const logs = await db.weightLearnLog.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 10 });
      const lastWithChallenge = logs.find((l) => l.summary.includes("[challenge]"));
      challenge = {
        attempts: logs.length,
        lastLogLine: lastWithChallenge ? (lastWithChallenge.summary.match(/\[challenge\][^·]*/)?.[0] ?? null) : null,
        note: logs.length
          ? `${logs.length} learn attempt(s) this quarter${lastWithChallenge ? " — the latest gate verdict above; no weight change promotes without a logged DM+DSR pass" : " — none yet carried the champion-challenger gate (pre-W6.2 attempts)"}`
          : "no learn attempts recorded this quarter",
      };
    } catch {
    }

    const generatedAtKey = new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
    try {
      await db.monthlyDiaryRow.create({
        data: {
          monthKey,
          generatedAtKey,
          reviewJson: JSON.stringify(review),
          goalJson: JSON.stringify(goal),
          evidenceJson: JSON.stringify(evidence),
          challengeJson: JSON.stringify(challenge),
        },
      });
    } catch (err) {
      console.debug("monthly-review diary race:", err);
    }
    return NextResponse.json({
      monthKey,
      persisted: true,
      generatedAtKey,
      review,
      goal,
      evidence,
      challenge,
      note: "the month's page, written once — the 40-year diary's entry (regenerate only via a new month; the record is the record)",
    });
  } catch (error) {
    console.error("monthly-review error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the monthly review" }, { status: 500 });
  }
}
