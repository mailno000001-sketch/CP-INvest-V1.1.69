import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { programFv } from "@/lib/engine/goal-math";
import { checkpointDate, LEAGUE_EXCLUDED_METHOD } from "@/lib/engine/prediction-accuracy";
import { loadAccuracyContext, BENCHMARK_TICKER } from "@/lib/market-data/prediction-learn-service";

export const dynamic = "force-dynamic";

const MIN_N = 20;

const CACHE_TTL_MS = 30 * 60 * 1000;

const ABSTAIN_NOTE =
  "needs ≥ 20 matured predictions — the ledger must accumulate first (predictions grade themselves 12 months after they are made)";

const Z_95 = 1.959963984540054;

const CR = 1e7;

interface MetaEdgeEdge {

  n: number;

  meanRealizedPct: number;

  meanBenchmarkPct: number;

  edgePct: number;

  window: string;
}

interface MetaEdgePwin {

  hitRatePct: number;

  wilsonLowPct: number;

  wilsonHighPct: number;
  n: number;
}

interface MetaEdgeGoal {
  assumedCagrPct: number;
  measuredInformedPct: number;
  corpusAtAssumedCr: number;
  corpusAtMeasuredCr: number;
  deltaCr: number;
  note: string;
}

interface MetaEdgeResponse {
  ok: boolean;
  edge: MetaEdgeEdge | null;
  pwin: MetaEdgePwin | null;
  goal: MetaEdgeGoal | null;
  note: string;
}

function wilson95(k: number, n: number): { lowPct: number; highPct: number } {
  const p = k / n;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (Z_95 / denom) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return {
    lowPct: Math.max(0, (center - half) * 100),
    highPct: Math.min(100, (center + half) * 100),
  };
}

let cache: { at: number; payload: MetaEdgeResponse } | null = null;

export async function GET() {
  try {

    if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
      return NextResponse.json(cache.payload);
    }

    const { snapRows, accuracyRows } = await loadAccuracyContext();
    const nowMs = Date.now();

    const legsByKey = new Map<string, { realized: number | null; benchmark: number | null }>();
    for (const a of accuracyRows) {
      const key = `${a.ticker}|${a.dateKey}|${a.method}`;
      if (!legsByKey.has(key)) {
        legsByKey.set(key, { realized: a.realizedPct12m ?? null, benchmark: a.benchmarkPct12m ?? null });
      }
    }

    const calls = new Map<string, { realized: number; benchmark: number }>();
    for (const row of snapRows) {
      if (row.method === LEAGUE_EXCLUDED_METHOD) continue;
      if (row.basePct == null || !(row.basePct > 0)) continue;
      if (nowMs < checkpointDate(row.createdAt, 12).getTime()) continue;
      const key = `${row.ticker}|${row.dateKey}|${row.method}`;
      if (calls.has(key)) continue;
      const legs = legsByKey.get(key);
      if (!legs || legs.realized == null || legs.benchmark == null) continue;
      calls.set(key, { realized: legs.realized, benchmark: legs.benchmark });
    }

    const rows = [...calls.values()];
    const n = rows.length;

    if (n < MIN_N) {
      return NextResponse.json({ ok: false, edge: null, pwin: null, goal: null, note: ABSTAIN_NOTE } satisfies MetaEdgeResponse);
    }

    const meanRealizedPct = rows.reduce((s, r) => s + r.realized, 0) / n;
    const meanBenchmarkPct = rows.reduce((s, r) => s + r.benchmark, 0) / n;
    const edgePct = meanRealizedPct - meanBenchmarkPct;

    const hits = rows.filter((r) => r.realized > r.benchmark).length;
    const wilson = wilson95(hits, n);

    let goal: MetaEdgeGoal | null = null;
    let goalNoteExtra = "";
    try {
      const profile = await db.goalProfile.findFirst({ where: { isActive: true }, orderBy: { createdAt: "desc" } });
      if (profile) {
        const program = { startCapital: profile.startCapital, monthlySip: profile.monthlySip, stepUpPct: profile.stepUpPct };

        const measuredInformedPct = Math.min(30, Math.max(5, profile.assumedCagrPct + edgePct / 2));
        const corpusAtAssumed = programFv(program, profile.assumedCagrPct, profile.horizonYears);
        const corpusAtMeasured = programFv(program, measuredInformedPct, profile.horizonYears);
        if (corpusAtAssumed !== null && corpusAtMeasured !== null) {
          goal = {
            assumedCagrPct: profile.assumedCagrPct,
            measuredInformedPct,
            corpusAtAssumedCr: corpusAtAssumed / CR,
            corpusAtMeasuredCr: corpusAtMeasured / CR,
            deltaCr: (corpusAtMeasured - corpusAtAssumed) / CR,
            note:
              `measured-informed pace = the assumed ${profile.assumedCagrPct}%/yr + half the measured edge ` +
              `(${edgePct >= 0 ? "+" : ""}${edgePct / 2}pp), clamped to [5, 30]%/yr — half-weighted because one edge ` +
              `estimate over a short ledger is evidence, not gospel; the corpus difference is over the whole program ` +
              `(start capital + the stepping-up monthly SIP) at the profile's own ${profile.horizonYears}y horizon.`,
          };
        } else {
          goalNoteExtra = "the goal profile's numbers did not survive the goal-math kernel's own validation — the goal sensitivity line stays unsaid";
        }
      } else {
        goalNoteExtra = "no active goal profile is stored — the goal sensitivity line stays unsaid";
      }
    } catch (err) {
      console.debug("meta-edge goal read:", err);
      goalNoteExtra = "the goal profile could not be read — the goal sensitivity line stays unsaid";
    }

    const payload: MetaEdgeResponse = {
      ok: true,
      edge: { n, meanRealizedPct, meanBenchmarkPct, edgePct, window: `12m vs ${BENCHMARK_TICKER}` },
      pwin: { hitRatePct: (hits / n) * 100, wilsonLowPct: wilson.lowPct, wilsonHighPct: wilson.highPct, n },
      goal,
      note:
        `Pure local read: the same matured 12-month predicted-up calls the prediction-accuracy ledger grades ` +
        `(n = ${n}, one row per call — the newest stored snapshot wins; rows whose benchmark leg did not resolve are ` +
        `excluded pairwise). Realized moves and the ${BENCHMARK_TICKER} benchmark legs (a NIFTY 50 total-return ` +
        `tracker) both resolve by the ledger's own nearest-close discipline over the same 12-month windows. ` +
        `P(win) = the share of those calls that beat the benchmark — the ledger's primary excess convention.` +
        (goalNoteExtra ? ` ${goalNoteExtra}.` : ""),
    };
    cache = { at: Date.now(), payload };
    return NextResponse.json(payload);
  } catch (error) {
    console.error("meta-edge error", error);
    return NextResponse.json(
      { ok: false, edge: null, pwin: null, goal: null, note: "the prediction ledger could not be read — the measured edge abstains" } satisfies MetaEdgeResponse,
    );
  }
}
