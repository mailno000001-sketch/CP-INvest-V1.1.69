export interface MomentumInput {

  closes: number[];

  adjustedCloses?: (number | null | undefined)[];

  volumes?: (number | null)[];

  benchmarkCloses?: number[];

  price?: number | null;
}

export interface MomentumComponent {
  key: string;
  label: string;
  value: number | null;
  note: string;
}

export type MomentumVerdict = "STRONG" | "BUILDING" | "NEUTRAL" | "WEAK" | "NEGATIVE";

export interface MomentumResult {

  mom12_1Pct: number | null;
  mom6mPct: number | null;
  mom3mPct: number | null;
  near52wHighPct: number | null;
  relStrengthPct: number | null;
  volumeTrendPct: number | null;

  score: number | null;
  verdict: MomentumVerdict | null;

  scoreBreakdown: {
    momentumPts: number;
    relativeStrengthPts: number;
    near52wHighPts: number;
    volumeConfirmPts: number;

    maxAchievable: number;
  };

  components: MomentumComponent[];

  honestyNotes: string[];

  usable: boolean;
}

const isFinitePositive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;

export function computeMomentumScore(input: MomentumInput): MomentumResult {

  const rawCloses = Array.isArray(input.closes) ? input.closes : [];
  const rawAdj = Array.isArray(input.adjustedCloses) ? input.adjustedCloses : [];
  const rawVols = Array.isArray(input.volumes) ? input.volumes : [];
  const closes: number[] = [];
  const volumes: (number | null)[] = [];
  for (let i = 0; i < rawCloses.length; i++) {
    if (!isFinitePositive(rawCloses[i])) continue;
    const adj = rawAdj[i];
    closes.push(isFinitePositive(adj) ? (adj as number) : rawCloses[i]);
    const v = rawVols[i];
    volumes.push(typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  }
  const benchmark = (Array.isArray(input.benchmarkCloses) ? input.benchmarkCloses : []).filter(isFinitePositive);
  const n = closes.length;
  const t = n - 1;

  const honestyNotes: string[] = [];

  let mom12_1Pct: number | null = null;
  if (n >= 253) {
    mom12_1Pct = (closes[t - 21] / closes[t - 252] - 1) * 100;
  } else {
    honestyNotes.push(
      n === 0
        ? "No stored closes — momentum cannot be measured at all (nothing is estimated)."
        : `Only ${n} close${n === 1 ? "" : "s"} stored — the classic 12-minus-1 momentum needs 253, so the score is not computed (never guessed).`,
    );
  }

  const mom6mPct = n >= 127 ? (closes[t] / closes[t - 126] - 1) * 100 : null;
  const mom3mPct = n >= 64 ? (closes[t] / closes[t - 63] - 1) * 100 : null;

  let near52wHighPct: number | null = null;
  if (n >= 1) {
    const window = closes.slice(Math.max(0, n - 252));
    const winMax = Math.max(...window);
    const latest = isFinitePositive(input.price) ? (input.price as number) : closes[t];
    near52wHighPct = (latest / winMax - 1) * 100;
  } else {
    honestyNotes.push("Distance from the 52-week high is not computable without stored closes.");
  }

  let relStrengthPct: number | null = null;
  if (n >= 253 && benchmark.length >= 253) {
    const stock12 = (closes[t] / closes[t - 252] - 1) * 100;
    const b = benchmark.length - 1;
    const bench12 = (benchmark[b] / benchmark[b - 252] - 1) * 100;
    relStrengthPct = stock12 - bench12;
  } else if (mom12_1Pct !== null) {
    honestyNotes.push(
      benchmark.length === 0
        ? "No benchmark (NIFTY) closes stored — relative strength vs the index is not scored (the leg scores 0 points, never the midpoint)."
        : `Only ${benchmark.length} benchmark closes stored — relative strength needs 253, so that leg is not scored.`,
    );
  }

  let volumeTrendPct: number | null = null;
  const nonNullVols = volumes.filter((v): v is number => v !== null);
  if (nonNullVols.length >= 40) {
    const recent = nonNullVols.slice(-20);
    const prior = nonNullVols.slice(-40, -20);
    const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    const p = avg(prior);
    if (p > 0) volumeTrendPct = (avg(recent) / p - 1) * 100;
  }
  if (volumeTrendPct === null && closes.length > 0) {
    honestyNotes.push(
      nonNullVols.length === 0
        ? "No stored volumes — volume confirmation is not part of this score (stated, never faked)."
        : `Only ${nonNullVols.length} stored volume day${nonNullVols.length === 1 ? "" : "s"} — the 20-vs-20 volume trend needs 40, so that leg is not scored.`,
    );
  }

  const momentumPts = mom12_1Pct !== null ? clamp(((mom12_1Pct + 50) / 100) * 60, 0, 60) : 0;
  const relativeStrengthPts = relStrengthPct !== null ? clamp(((relStrengthPct + 30) / 60) * 20, 0, 20) : 0;
  const near52wHighPts = near52wHighPct !== null ? clamp(((near52wHighPct + 50) / 50) * 10, 0, 10) : 0;

  let volumeConfirmPts = 0;
  if (mom12_1Pct !== null && mom12_1Pct !== 0 && volumeTrendPct !== null) {
    volumeConfirmPts = clamp((volumeTrendPct / 20) * 10, -10, 10) * Math.sign(mom12_1Pct);
  }
  const maxAchievable =
    60 + (relStrengthPct !== null ? 20 : 0) + (near52wHighPct !== null ? 10 : 0) + (volumeTrendPct !== null ? 10 : 0);

  const score = mom12_1Pct !== null ? round2(momentumPts + relativeStrengthPts + near52wHighPts + volumeConfirmPts) : null;
  const verdict: MomentumVerdict | null =
    score === null
      ? null
      : score >= 75
        ? "STRONG"
        : score >= 60
          ? "BUILDING"
          : score >= 40
            ? "NEUTRAL"
            : score >= 25
              ? "WEAK"
              : "NEGATIVE";

  const fmt = (v: number | null): string => (v === null ? "n/a" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`);

  const components: MomentumComponent[] = [
    {
      key: "mom12_1Pct",
      label: "12−1 momentum",
      value: mom12_1Pct === null ? null : round2(mom12_1Pct),
      note:
        mom12_1Pct === null
          ? "needs 253 stored closes (12 months minus the latest month)"
          : `return from 12 months ago to one month ago — the classic academic momentum window`,
    },
    {
      key: "mom6mPct",
      label: "6-month return",
      value: mom6mPct === null ? null : round2(mom6mPct),
      note: mom6mPct === null ? "needs 127 stored closes" : "context — the shorter trend",
    },
    {
      key: "mom3mPct",
      label: "3-month return",
      value: mom3mPct === null ? null : round2(mom3mPct),
      note: mom3mPct === null ? "needs 64 stored closes" : "context — the shortest trend",
    },
    {
      key: "near52wHighPct",
      label: "Distance from 52-week high",
      value: near52wHighPct === null ? null : round2(near52wHighPct),
      note:
        near52wHighPct === null
          ? "needs stored closes"
          : near52wHighPct <= 0
            ? `${fmt(near52wHighPct)} vs the highest close of the last 252 trading days`
            : "the live price sits ABOVE the stored 52-week window max — fresh highs (reported honestly, not clamped)",
    },
    {
      key: "relStrengthPct",
      label: "Relative strength vs NIFTY",
      value: relStrengthPct === null ? null : round2(relStrengthPct),
      note:
        relStrengthPct === null
          ? "needs 253 stock closes AND 253 benchmark closes"
          : "stock 12-month return minus the benchmark's over the same span",
    },
    {
      key: "volumeTrendPct",
      label: "Volume trend (20d vs prior 20d)",
      value: volumeTrendPct === null ? null : round2(volumeTrendPct),
      note:
        volumeTrendPct === null
          ? "needs 40 stored volume days"
          : volumeTrendPct !== 0 && mom12_1Pct !== null && Math.sign(volumeTrendPct) === Math.sign(mom12_1Pct)
            ? "volume CONFIRMS the momentum direction"
            : volumeTrendPct !== 0 && mom12_1Pct !== null
              ? "volume does NOT confirm the momentum direction"
              : "volume is flat or the pillar is missing — no confirmation points",
    },
  ];

  return {
    mom12_1Pct: mom12_1Pct === null ? null : round2(mom12_1Pct),
    mom6mPct: mom6mPct === null ? null : round2(mom6mPct),
    mom3mPct: mom3mPct === null ? null : round2(mom3mPct),
    near52wHighPct: near52wHighPct === null ? null : round2(near52wHighPct),
    relStrengthPct: relStrengthPct === null ? null : round2(relStrengthPct),
    volumeTrendPct: volumeTrendPct === null ? null : round2(volumeTrendPct),
    score,
    verdict,
    scoreBreakdown: {
      momentumPts: round2(momentumPts),
      relativeStrengthPts: round2(relativeStrengthPts),
      near52wHighPts: round2(near52wHighPts),
      volumeConfirmPts: round2(volumeConfirmPts),
      maxAchievable,
    },
    components,
    honestyNotes,
    usable: mom12_1Pct !== null,
  };
}
