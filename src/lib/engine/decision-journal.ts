export const JOURNAL_LINK_WINDOW_DAYS = 7;

export const JOURNAL_MIXED_BAND_PCT = 5;

export const JOURNAL_MATURITY_DAYS = 365;

export const JOURNAL_ACTIONS = ["BUY", "SELL", "ADD", "REDUCE"] as const;
export type JournalAction = (typeof JOURNAL_ACTIONS)[number];

export const JOURNAL_GRADES = ["PENDING", "RIGHT", "WRONG", "MIXED"] as const;
export type JournalOutcomeGrade = (typeof JOURNAL_GRADES)[number];

export interface JournalPredictionRef {
  method: string;
  dateKey: string;
  basePct: number | null;
  confidence: string;
}

export interface LinkDecisionArgs {
  ticker: string;

  dateKey: string;

  snapshots: JournalPredictionRef[];
}

function keyToMs(dateKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey ?? "");
  if (!m) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function linkDecisionToPrediction(args: LinkDecisionArgs): JournalPredictionRef | null {
  const decMs = keyToMs(args.dateKey);
  if (decMs == null || !Array.isArray(args.snapshots)) return null;
  let best: JournalPredictionRef | null = null;
  let bestAgeDays = Number.POSITIVE_INFINITY;
  for (const s of args.snapshots) {
    if (s == null || s.method !== "forward-prediction") continue;
    const snapMs = keyToMs(s.dateKey);
    if (snapMs == null) continue;
    const ageDays = (decMs - snapMs) / 86_400_000;
    if (ageDays < 0 || ageDays > JOURNAL_LINK_WINDOW_DAYS) continue;
    if (ageDays < bestAgeDays) {
      bestAgeDays = ageDays;
      best = {
        method: s.method,
        dateKey: s.dateKey,
        basePct: typeof s.basePct === "number" && Number.isFinite(s.basePct) ? s.basePct : null,
        confidence: typeof s.confidence === "string" ? s.confidence : "",
      };
    }
  }
  return best;
}

export interface GradeDecisionArgs {

  entry: { action: string };

  realizedPct: number | null;
}

export interface DecisionGrade {
  grade: Exclude<JournalOutcomeGrade, "PENDING">;

  reason: string;
}

const ACTION_PAST: Record<JournalAction, string> = {
  BUY: "bought",
  SELL: "sold",
  ADD: "added",
  REDUCE: "reduced",
};

const ACTION_DIRECTION: Record<JournalAction, 1 | -1> = {
  BUY: 1,
  ADD: 1,
  SELL: -1,
  REDUCE: -1,
};

export function gradeDecision(args: GradeDecisionArgs): DecisionGrade | null {
  const action = JOURNAL_ACTIONS.find((a) => a === args?.entry?.action) as JournalAction | undefined;
  if (action == null) return null;
  if (typeof args.realizedPct !== "number" || !Number.isFinite(args.realizedPct)) return null;
  const realized = args.realizedPct;
  const signed = `${realized >= 0 ? "+" : ""}${Math.round(realized * 10) / 10}%`;

  if ((action === "ADD" || action === "REDUCE") && Math.abs(realized) <= JOURNAL_MIXED_BAND_PCT) {
    return {
      grade: "MIXED",
      reason: `You ${ACTION_PAST[action]} with the trailing move at ${signed} (inside the ±${JOURNAL_MIXED_BAND_PCT}% band) — a resize is not a directional call; grade it on the thesis, not the tape.`,
    };
  }

  if (realized === 0) {
    return {
      grade: "MIXED",
      reason: `The price has moved ${signed} since the decision — exactly nowhere; there is no direction to judge.`,
    };
  }

  const direction = ACTION_DIRECTION[action];
  const right = (direction === 1 && realized > 0) || (direction === -1 && realized < 0);
  return {
    grade: right ? "RIGHT" : "WRONG",
    reason: right
      ? `You ${ACTION_PAST[action]} and the price has moved ${signed} since the decision — the direction was right.`
      : `You ${ACTION_PAST[action]} and the price has moved ${signed} since the decision — the direction was wrong.`,
  };
}

export function isJournalEntryMature(dateKey: string, todayKey: string): boolean {
  const decMs = keyToMs(dateKey);
  const todayMs = keyToMs(todayKey);
  if (decMs == null || todayMs == null) return false;
  return todayMs - decMs >= JOURNAL_MATURITY_DAYS * 86_400_000;
}

export const ASSUMPTION_BREAK_MIN_ASSUMED_PCT = 8;

export const ASSUMPTION_BREAK_WATCH_SHARE = 0.6;

export const ASSUMPTION_BREAK_URGENT_SHARE = 0.4;

export function readGrowthAssumption(driversJson: Record<string, unknown> | null | undefined): number | null {
  if (driversJson == null || typeof driversJson !== "object") return null;
  const preferred = driversJson.fundamentalsRatePct;
  if (typeof preferred === "number" && Number.isFinite(preferred)) return preferred;
  const fallback = driversJson.earningsCagrPct;
  if (typeof fallback === "number" && Number.isFinite(fallback)) return fallback;
  return null;
}

export function annualizedPatGrowthPct(patLatest: number | null, patPrev: number | null): number | null {
  if (
    typeof patLatest !== "number" || !Number.isFinite(patLatest) ||
    typeof patPrev !== "number" || !Number.isFinite(patPrev) ||
    patPrev <= 0 || patLatest <= 0
  ) {
    return null;
  }
  return (Math.pow(patLatest / patPrev, 4) - 1) * 100;
}

export interface AssessAssumptionBreakArgs {

  assumedPct: number | null;

  patLatest: number | null;
  patPrev: number | null;

  name?: string;

  latestPeriodLabel?: string | null;
  prevPeriodLabel?: string | null;
}

export interface AssumptionBreakVerdict {
  severity: "WATCH" | "URGENT";

  annualizedPct: number | null;

  deliverySharePct: number;
  title: string;
  detail: string;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

export function assessAssumptionBreak(args: AssessAssumptionBreakArgs): AssumptionBreakVerdict | null {
  const assumed = args?.assumedPct;
  if (typeof assumed !== "number" || !Number.isFinite(assumed) || assumed < ASSUMPTION_BREAK_MIN_ASSUMED_PCT) {
    return null;
  }
  if (args.patLatest == null || args.patPrev == null) return null;
  const name = (args.name ?? "").trim() || "The company";
  const periods =
    args.prevPeriodLabel && args.latestPeriodLabel ? ` (${args.prevPeriodLabel} → ${args.latestPeriodLabel})` : "";

  if (args.patLatest <= 0 && args.patPrev > 0) {
    return {
      severity: "URGENT",
      annualizedPct: null,
      deliverySharePct: 0,
      title: `ASSUMPTION BREAK — ${name}'s stored call assumed ${round1(assumed)}%/yr growth; the latest reported quarter is a LOSS`,
      detail:
        `Assumed ${round1(assumed)}%/yr · the latest reported quarter${periods ? ` ${args.latestPeriodLabel}` : ""} swung to a loss ` +
        `against a profit the quarter before — the growth premise is broken by any measure. Re-check the thesis before adding; the stored ` +
        `prediction stays on the ledger and will be graded honestly at maturity.`,
    };
  }

  const annualized = annualizedPatGrowthPct(args.patLatest, args.patPrev);
  if (annualized === null) return null;

  const share = annualized / assumed;
  if (share >= ASSUMPTION_BREAK_WATCH_SHARE) return null;

  const severity: "WATCH" | "URGENT" = share < ASSUMPTION_BREAK_URGENT_SHARE ? "URGENT" : "WATCH";
  const sharePct = round1(share * 100);
  return {
    severity,
    annualizedPct: round1(annualized),
    deliverySharePct: sharePct,
    title: `ASSUMPTION BREAK — ${name}'s stored call assumed ${round1(assumed)}%/yr growth, the last 2 quarters annualize to ${round1(annualized)}%/yr`,
    detail:
      `Assumed ${round1(assumed)}%/yr · trailing 2 quarters annualize to ${round1(annualized)}%/yr${periods} — ` +
      `${sharePct}% of the assumption. The call's growth premise is running ahead of what the business is reporting — re-check the thesis ` +
      `before adding; the stored prediction stays on the ledger and will be graded honestly at maturity.`,
  };
}
