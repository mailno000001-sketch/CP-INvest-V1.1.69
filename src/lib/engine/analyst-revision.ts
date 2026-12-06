import { clamp, roundTo } from "./math";

export interface EstimateSnapshot {

  dateKey: string;
  targetMeanPrice?: number | null;
  epsCurrentYear?: number | null;
  epsNextYear?: number | null;
  growthNextYearPct?: number | null;
  recommendationKey?: string | null;
  recommendationMean?: number | null;
  numAnalysts?: number | null;
  epsUp7d?: number | null;
  epsDown7d?: number | null;
  epsUp30d?: number | null;
  epsDown30d?: number | null;
}

export interface AnalystRevisionInput {
  ticker: string;

  price: number | null;
  snapshots: EstimateSnapshot[];
}

export type RevisionVerdict =
  | "STRONG UPGRADE MOMENTUM"
  | "UPGRADE MOMENTUM"
  | "NEUTRAL"
  | "DOWNGRADE MOMENTUM"
  | "STRONG DOWNGRADE MOMENTUM"
  | "NO DATA";

export interface AnalystRevisionResult {
  ticker: string;

  usable: boolean;

  snapshotCount: number;
  firstDateKey: string | null;
  lastDateKey: string | null;

  windowDays: number | null;
  targetMeanPrice: number | null;

  targetUpsidePct: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  numAnalysts: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;

  revisionNet30d: number | null;

  revisionNet7d: number | null;

  revisionBasis: "30d" | "7d" | "none";

  revisionScore: number | null;
  revisionVerdict: RevisionVerdict;

  targetDriftPct: number | null;

  epsDriftPct: number | null;

  tiltPct: number;
  why: string;
  notes: string[];
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isValidDateKey(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return false;
  const leap = month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0);
  const maxDay = leap ? 29 : DAYS_IN_MONTH[month - 1];
  return day >= 1 && day <= maxDay;
}

const DAY_MS = 86_400_000;

function verdictForNet(net: number): RevisionVerdict {
  if (net >= 5) return "STRONG UPGRADE MOMENTUM";
  if (net >= 2) return "UPGRADE MOMENTUM";
  if (net <= -5) return "STRONG DOWNGRADE MOMENTUM";
  if (net <= -2) return "DOWNGRADE MOMENTUM";
  return "NEUTRAL";
}

function tilt30d(net: number): number {
  if (net >= 5) return 2;
  if (net >= 2) return 1;
  if (net <= -5) return -2;
  if (net <= -2) return -1;
  return 0;
}

function tilt7d(net: number): number {
  if (net >= 5) return 1;
  if (net >= 2) return 0.5;
  if (net <= -5) return -1;
  if (net <= -2) return -0.5;
  return 0;
}

interface DriftOutcome {
  pct: number | null;
  firstValue: number | null;
  lastValue: number | null;
  firstDate: string | null;
  lastDate: string | null;
  count: number;
}

function driftOverWindow(
  snaps: EstimateSnapshot[],
  pick: (s: EstimateSnapshot) => number | null | undefined,
): DriftOutcome {
  const withValue = snaps
    .map((s) => ({ dateKey: s.dateKey, value: pick(s) ?? null }))
    .filter((x): x is { dateKey: string; value: number } => x.value !== null);
  if (withValue.length < 2) {
    return { pct: null, firstValue: null, lastValue: null, firstDate: null, lastDate: null, count: withValue.length };
  }
  const first = withValue[0];
  const last = withValue[withValue.length - 1];
  if (first.value <= 0) {
    return { pct: null, firstValue: first.value, lastValue: last.value, firstDate: first.dateKey, lastDate: last.dateKey, count: withValue.length };
  }
  return {
    pct: roundTo(((last.value - first.value) / first.value) * 100, 2),
    firstValue: first.value,
    lastValue: last.value,
    firstDate: first.dateKey,
    lastDate: last.dateKey,
    count: withValue.length,
  };
}

export function assessAnalystRevisions(input: AnalystRevisionInput): AnalystRevisionResult {
  const ticker = typeof input?.ticker === "string" ? input.ticker : "";
  const price = input?.price ?? null;
  const raw = Array.isArray(input?.snapshots) ? input.snapshots : [];
  const notes: string[] = [];

  const valid = raw.filter(
    (s) => s && typeof s.dateKey === "string" && isValidDateKey(s.dateKey),
  );
  const dropped = raw.length - valid.length;
  if (dropped > 0) {
    notes.push(`${dropped} snapshot(s) dropped — missing or malformed dateKey (expected YYYY-MM-DD).`);
  }
  const byDate = new Map<string, EstimateSnapshot>();
  let duplicates = 0;
  for (const s of valid) {
    if (byDate.has(s.dateKey)) duplicates++;
    byDate.set(s.dateKey, s);
  }
  if (duplicates > 0) {
    notes.push(`${duplicates} duplicate dateKey(s) collapsed — the last fetch for a day wins.`);
  }
  const snaps = [...byDate.values()].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

  const usable = snaps.length >= 1;
  const firstDateKey = snaps.length > 0 ? snaps[0].dateKey : null;
  const lastDateKey = snaps.length > 0 ? snaps[snaps.length - 1].dateKey : null;
  const latest = snaps.length > 0 ? snaps[snaps.length - 1] : null;
  const windowDays =
    firstDateKey && lastDateKey
      ? Math.round((Date.parse(lastDateKey) - Date.parse(firstDateKey)) / DAY_MS)
      : null;

  const targetMeanPrice = latest?.targetMeanPrice ?? null;
  const recommendationKey = latest?.recommendationKey ?? null;
  const recommendationMean = latest?.recommendationMean ?? null;
  const numAnalysts = latest?.numAnalysts ?? null;
  const epsCurrentYear = latest?.epsCurrentYear ?? null;
  const epsNextYear = latest?.epsNextYear ?? null;
  const growthNextYearPct = latest?.growthNextYearPct ?? null;

  const targetUpsidePct =
    targetMeanPrice != null && price != null && price > 0
      ? roundTo(((targetMeanPrice - price) / price) * 100, 2)
      : null;
  if (targetMeanPrice != null && (price == null || price <= 0)) {
    notes.push("price unavailable — the upside to the consensus target is not computable (left null, never guessed).");
  }
  if (targetMeanPrice == null && usable) {
    notes.push("consensus target price not served in the latest snapshot.");
  }

  const revisionNet30d =
    latest && latest.epsUp30d != null && latest.epsDown30d != null ? latest.epsUp30d - latest.epsDown30d : null;
  const revisionNet7d =
    latest && latest.epsUp7d != null && latest.epsDown7d != null ? latest.epsUp7d - latest.epsDown7d : null;

  let revisionBasis: "30d" | "7d" | "none" = "none";
  let revisionScore: number | null = null;
  let revisionVerdict: RevisionVerdict = "NO DATA";
  let tiltPct = 0;

  if (revisionNet30d != null) {
    revisionBasis = "30d";
    revisionScore = roundTo(50 + clamp(revisionNet30d * 6, -50, 50), 2);
    revisionVerdict = verdictForNet(revisionNet30d);
    tiltPct = clamp(tilt30d(revisionNet30d), -2, 2);
  } else if (revisionNet7d != null) {
    revisionBasis = "7d";
    revisionScore = roundTo(50 + clamp(revisionNet7d * 10, -50, 50), 2);
    revisionVerdict = verdictForNet(revisionNet7d);
    tiltPct = clamp(tilt7d(revisionNet7d), -2, 2);
    notes.push("revision counts served for 7 days only — falling back to the 7-day net (noisier than the 30-day window).");
  } else if (usable) {
    const earlierHadCounts = snaps.slice(0, -1).some(
      (s) => (s.epsUp30d != null && s.epsDown30d != null) || (s.epsUp7d != null && s.epsDown7d != null),
    );
    notes.push(
      earlierHadCounts
        ? "the latest snapshot carries no revision counts (an earlier one did) — counts are read from the LATEST snapshot only, so the readout says NO DATA instead of re-serving stale numbers."
        : "revision counts not served yet — score and verdict stay NO DATA rather than guessing a neutral 50.",
    );
  }

  const targetDrift = driftOverWindow(snaps, (s) => s.targetMeanPrice);
  const epsDrift = driftOverWindow(snaps, (s) => s.epsCurrentYear);
  const targetDriftPct = targetDrift.pct;
  const epsDriftPct = epsDrift.pct;

  if (targetDrift.pct !== null) {
    notes.push(
      `consensus target drifted ${targetDrift.pct >= 0 ? "+" : ""}${targetDrift.pct}% across the window (₹${targetDrift.firstValue} on ${targetDrift.firstDate} → ₹${targetDrift.lastValue} on ${targetDrift.lastDate}, ${targetDrift.count} snapshots with targets).`,
    );
  }
  if (epsDrift.pct !== null) {
    notes.push(
      `current-year EPS consensus drifted ${epsDrift.pct >= 0 ? "+" : ""}${epsDrift.pct}% across the window (₹${epsDrift.firstValue} on ${epsDrift.firstDate} → ₹${epsDrift.lastValue} on ${epsDrift.lastDate}, ${epsDrift.count} snapshots with EPS).`,
    );
  } else if (epsDrift.count >= 2 && epsDrift.firstValue !== null && epsDrift.firstValue <= 0) {
    notes.push(
      `EPS at the window start is ₹${epsDrift.firstValue} (at/below zero) — a % drift from a non-positive base is meaningless, left null.`,
    );
  }

  if (!usable) {
    notes.push("no valid estimate snapshots — nothing to assess (usable=false).");
  } else if (snaps.length === 1) {
    notes.push(
      `single snapshot (${lastDateKey}) — no drift is measurable yet; the revision counts still carry the momentum information.`,
    );
  } else if (windowDays !== null && windowDays < 90) {
    notes.push(
      `short history: only ${windowDays} day(s) between the first and last snapshot — drift over a window this tight is indicative, not conclusive.`,
    );
  }
  if (numAnalysts != null && numAnalysts < 3) {
    notes.push(
      `thin coverage: ${numAnalysts} analyst(s) — the consensus can swing on one or two estimate changes.`,
    );
  }

  const why =
    "Analyst revision momentum: upgrades start with estimate revisions, so the engine reads the NET count of EPS estimate revisions (up minus down) from the latest snapshot — " +
    "30-day window preferred, 7-day fallback at a noisier double weight. Score 0–100 = 50 + net × 6 (30d) or net × 10 (7d), clamped ±50 — each net revision is worth ~6 points around a neutral 50. " +
    "Verdict bands on the active net: ≥ +5 STRONG UPGRADE MOMENTUM · ≥ +2 UPGRADE MOMENTUM · ≤ −5 STRONG DOWNGRADE MOMENTUM · ≤ −2 DOWNGRADE MOMENTUM · else NEUTRAL. " +
    "targetDriftPct/epsDriftPct measure how the consensus target and current-year EPS moved between the FIRST and LAST snapshot in our own fetch window — a second, slower momentum signal. " +
    "tiltPct is the bounded −2..+2 % input for the forward-prediction engine (30d basis ±2/±1, 7d fallback ±1/±0.5, clamped). " +
    "Honesty: missing revision counts → NO DATA (never a fabricated neutral 50); missing price → null upside; fewer than 2 snapshots carrying a value → null drift; counts are read from the LATEST snapshot only.";

  return {
    ticker,
    usable,
    snapshotCount: snaps.length,
    firstDateKey,
    lastDateKey,
    windowDays,
    targetMeanPrice,
    targetUpsidePct,
    recommendationKey,
    recommendationMean,
    numAnalysts,
    epsCurrentYear,
    epsNextYear,
    growthNextYearPct,
    revisionNet30d,
    revisionNet7d,
    revisionBasis,
    revisionScore,
    revisionVerdict,
    targetDriftPct,
    epsDriftPct,
    tiltPct,
    why,
    notes,
  };
}
