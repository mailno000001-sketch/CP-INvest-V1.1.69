import type { AlertSeverity } from "./alerts";
import type { ExitSignal } from "./exit-signals";

export interface DigestExitSignalRow {
  ticker: string;
  name: string;
  signal: ExitSignal;

  reason: string;
}

export interface DigestAlertEventRow {

  type: string;
  ticker: string;
  title: string;
  severity: AlertSeverity;
}

export interface DigestPriceSnapshotRow {
  ticker: string;

  changePct: number | null;
}

export interface DigestCounts {
  exitReview: number;
  reviewSoon: number;
  hold: number;
  holdAndAccumulate: number;
  urgentAlerts: number;
  watchAlerts: number;
}

export interface PreviousDigestSummary {

  date: string;
  counts: DigestCounts;
}

export interface DailyDigestHeadline {

  needsAttention: boolean;
  exitReview: number;
  reviewSoon: number;
  hold: number;
  holdAndAccumulate: number;

  newAlerts: number;
  urgentAlerts: number;
  watchAlerts: number;

  bigMovers: number;
}

export interface DigestMoverItem {
  ticker: string;
  changePct: number;
}

export interface DailyDigest {

  date: string;

  summary: { date: string; counts: DigestCounts };
  headline: DailyDigestHeadline;
  sections: {

    exitSignals: DigestExitSignalRow[];

    newAlerts: DigestAlertEventRow[];

    bigMovers: DigestMoverItem[];

    deltasVsYesterday: string[];
  };

  totals: { exitSignals: number; newAlerts: number; bigMovers: number };

  nothingNeedsAttention: boolean;

  emptyStateText: string;

  comparedToDate: string | null;
}

export interface BuildDailyDigestInput {

  date: string;
  exitSignals: DigestExitSignalRow[];
  alertEvents: DigestAlertEventRow[];
  priceSnapshots: DigestPriceSnapshotRow[];

  previous?: PreviousDigestSummary | null;

  maxExitSignals?: number;

  maxAlerts?: number;

  bigMoveThresholdPct?: number;

  maxBigMovers?: number;
}

export const DEFAULT_MAX_EXIT_SIGNALS = 10;
export const DEFAULT_MAX_ALERTS = 12;

export const DEFAULT_BIG_MOVE_THRESHOLD_PCT = 3;
export const DEFAULT_MAX_BIG_MOVERS = 8;

export const DIGEST_EMPTY_WITH_HOLDINGS_TEXT = "Nothing needs attention today — all holdings hold.";

export const DIGEST_EMPTY_NO_DATA_TEXT =
  "Nothing needs attention today — no holdings or watchlist signals to brief yet.";

export const DIGEST_DISCLAIMER =
  "The daily briefing is pure notification — it surfaces REVIEW SOON / EXIT REVIEW signals, new alerts and big moves. It never auto-sells; every decision stays with the owner. Delivery-based investing only — no F&O/options (Rule 9).";

const SIGNAL_RANK: Record<ExitSignal, number> = {
  "EXIT REVIEW": 3,
  "REVIEW SOON": 2,
  HOLD: 1,
  "HOLD & ACCUMULATE": 0,
};

const ALERT_RANK: Record<AlertSeverity, number> = {
  URGENT: 3,
  WATCH: 2,
  INFO: 1,
};

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function fmtSignedPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

export function buildDailyDigest(input: BuildDailyDigestInput): DailyDigest {
  const date = input.date;
  const maxExitSignals = input.maxExitSignals ?? DEFAULT_MAX_EXIT_SIGNALS;
  const maxAlerts = input.maxAlerts ?? DEFAULT_MAX_ALERTS;
  const maxBigMovers = input.maxBigMovers ?? DEFAULT_MAX_BIG_MOVERS;
  const bigMoveThreshold = input.bigMoveThresholdPct ?? DEFAULT_BIG_MOVE_THRESHOLD_PCT;
  const previous = input.previous ?? null;

  const signals = input.exitSignals;
  const counts: DigestCounts = {
    exitReview: signals.filter((s) => s.signal === "EXIT REVIEW").length,
    reviewSoon: signals.filter((s) => s.signal === "REVIEW SOON").length,
    hold: signals.filter((s) => s.signal === "HOLD").length,
    holdAndAccumulate: signals.filter((s) => s.signal === "HOLD & ACCUMULATE").length,
    urgentAlerts: input.alertEvents.filter((a) => a.severity === "URGENT").length,
    watchAlerts: input.alertEvents.filter((a) => a.severity === "WATCH").length,
  };

  const exitSignalsSection = [...signals]
    .sort((a, b) => {
      const bySeverity = SIGNAL_RANK[b.signal] - SIGNAL_RANK[a.signal];
      return bySeverity !== 0 ? bySeverity : cmpStr(a.ticker, b.ticker);
    })
    .slice(0, Math.max(0, maxExitSignals));

  const newAlertsSection = [...input.alertEvents]
    .sort((a, b) => {
      const bySeverity = ALERT_RANK[b.severity] - ALERT_RANK[a.severity];
      if (bySeverity !== 0) return bySeverity;
      const byTicker = cmpStr(a.ticker, b.ticker);
      return byTicker !== 0 ? byTicker : cmpStr(a.type, b.type);
    })
    .slice(0, Math.max(0, maxAlerts));

  const moversAll = input.priceSnapshots
    .filter((p) => p.changePct != null && Math.abs(p.changePct) >= bigMoveThreshold)
    .map((p) => ({ ticker: p.ticker, changePct: p.changePct as number }))
    .sort((a, b) => {
      const byMagnitude = Math.abs(b.changePct) - Math.abs(a.changePct);
      return byMagnitude !== 0 ? byMagnitude : cmpStr(a.ticker, b.ticker);
    });
  const bigMoversSection = moversAll.slice(0, Math.max(0, maxBigMovers));

  const deltas: string[] = [];
  if (previous != null) {
    const push = (delta: number, moreLine: (n: number) => string, fewerLine: (n: number) => string) => {
      if (delta > 0) deltas.push(moreLine(delta));
      else if (delta < 0) deltas.push(fewerLine(-delta));
    };
    push(
      counts.exitReview - previous.counts.exitReview,
      (n) => `${n} new EXIT REVIEW vs yesterday`,
      (n) => `${n} fewer EXIT REVIEW than yesterday`,
    );
    push(
      counts.reviewSoon - previous.counts.reviewSoon,
      (n) => `${n} new REVIEW SOON vs yesterday`,
      (n) => `${n} fewer REVIEW SOON than yesterday`,
    );
    push(
      counts.urgentAlerts - previous.counts.urgentAlerts,
      (n) => `${n} new URGENT alert${n === 1 ? "" : "s"} vs yesterday`,
      (n) => `${n} fewer URGENT alert${n === 1 ? "" : "s"} than yesterday`,
    );
    push(
      counts.watchAlerts - previous.counts.watchAlerts,
      (n) => `${n} new WATCH alert${n === 1 ? "" : "s"} vs yesterday`,
      (n) => `${n} fewer WATCH alert${n === 1 ? "" : "s"} than yesterday`,
    );
  }

  const needsAttention =
    counts.exitReview > 0 || counts.reviewSoon > 0 || counts.urgentAlerts > 0 || counts.watchAlerts > 0;
  const nothingNeedsAttention = !needsAttention;
  const fullyEmpty = signals.length === 0 && input.alertEvents.length === 0;
  const emptyStateText = fullyEmpty ? DIGEST_EMPTY_NO_DATA_TEXT : DIGEST_EMPTY_WITH_HOLDINGS_TEXT;

  return {
    date,
    summary: { date, counts },
    headline: {
      needsAttention,
      exitReview: counts.exitReview,
      reviewSoon: counts.reviewSoon,
      hold: counts.hold,
      holdAndAccumulate: counts.holdAndAccumulate,
      newAlerts: input.alertEvents.length,
      urgentAlerts: counts.urgentAlerts,
      watchAlerts: counts.watchAlerts,
      bigMovers: bigMoversSection.length,
    },
    sections: {
      exitSignals: exitSignalsSection,
      newAlerts: newAlertsSection,
      bigMovers: bigMoversSection,
      deltasVsYesterday: deltas,
    },
    totals: {
      exitSignals: signals.length,
      newAlerts: input.alertEvents.length,
      bigMovers: moversAll.length,
    },
    nothingNeedsAttention,
    emptyStateText,
    comparedToDate: previous != null ? previous.date : null,
  };
}

export function renderDigestPlainText(digest: DailyDigest): string {
  const lines: string[] = [];
  lines.push("CP INVEST — DAILY BRIEFING");
  lines.push(`Date: ${digest.date} (IST)`);
  lines.push("");
  lines.push(
    `Headline: ${digest.headline.exitReview} EXIT REVIEW · ${digest.headline.reviewSoon} REVIEW SOON · ` +
      `${digest.headline.hold} HOLD · ${digest.headline.holdAndAccumulate} HOLD & ACCUMULATE · ` +
      `${digest.headline.newAlerts} new alert${digest.headline.newAlerts === 1 ? "" : "s"} ` +
      `(${digest.headline.urgentAlerts} URGENT, ${digest.headline.watchAlerts} WATCH) · ` +
      `${digest.headline.bigMovers} big mover${digest.headline.bigMovers === 1 ? "" : "s"}`,
  );
  lines.push("");

  if (digest.nothingNeedsAttention) {
    lines.push(digest.emptyStateText);
    lines.push("");
  }

  if (digest.sections.exitSignals.length > 0) {
    lines.push("EXIT / HOLD SIGNALS (severity-ordered)");
    for (const s of digest.sections.exitSignals) {
      lines.push(`  ${s.ticker} [${s.signal}] — ${s.reason}`);
    }
    if (digest.totals.exitSignals > digest.sections.exitSignals.length) {
      lines.push(`  … ${digest.totals.exitSignals - digest.sections.exitSignals.length} more signal(s) not shown`);
    }
    lines.push("");
  }

  if (digest.sections.newAlerts.length > 0) {
    lines.push("NEW ALERTS");
    for (const a of digest.sections.newAlerts) {
      lines.push(`  [${a.severity}] ${a.ticker} — ${a.title}`);
    }
    if (digest.totals.newAlerts > digest.sections.newAlerts.length) {
      lines.push(`  … ${digest.totals.newAlerts - digest.sections.newAlerts.length} more alert(s) not shown`);
    }
    lines.push("");
  }

  if (digest.sections.bigMovers.length > 0) {
    lines.push("BIG MOVERS (watchlist day moves)");
    for (const m of digest.sections.bigMovers) {
      lines.push(`  ${m.ticker} ${fmtSignedPct(m.changePct)}`);
    }
    if (digest.totals.bigMovers > digest.sections.bigMovers.length) {
      lines.push(`  … ${digest.totals.bigMovers - digest.sections.bigMovers.length} more mover(s) not shown`);
    }
    lines.push("");
  }

  if (digest.sections.deltasVsYesterday.length > 0) {
    lines.push(`VS YESTERDAY${digest.comparedToDate ? ` (${digest.comparedToDate})` : ""}`);
    for (const d of digest.sections.deltasVsYesterday) lines.push(`  · ${d}`);
    lines.push("");
  }

  lines.push(DIGEST_DISCLAIMER);
  return lines.join("\n");
}
