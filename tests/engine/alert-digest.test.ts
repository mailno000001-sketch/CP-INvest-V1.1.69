import { describe, expect, test } from "bun:test";
import {
  buildDailyDigest,
  DEFAULT_BIG_MOVE_THRESHOLD_PCT,
  DEFAULT_MAX_ALERTS,
  DEFAULT_MAX_BIG_MOVERS,
  DEFAULT_MAX_EXIT_SIGNALS,
  DIGEST_DISCLAIMER,
  DIGEST_EMPTY_NO_DATA_TEXT,
  DIGEST_EMPTY_WITH_HOLDINGS_TEXT,
  renderDigestPlainText,
  type DigestAlertEventRow,
  type DigestExitSignalRow,
  type DigestPriceSnapshotRow,
  type PreviousDigestSummary,
} from "../../src/lib/engine/alert-digest";

const DATE = "2026-01-06";

const SIGNALS: DigestExitSignalRow[] = [
  { ticker: "TCS", name: "Tata Consultancy Services", signal: "HOLD", reason: "Thesis review: THESIS UNCHANGED — the fundamentals case is intact." },
  { ticker: "ZZ-STEEL", name: "ZZ Steel", signal: "EXIT REVIEW", reason: "Thesis review: THESIS BROKEN — the exit-review point." },
  { ticker: "ABC-PHARMA", name: "ABC Pharma", signal: "REVIEW SOON", reason: "Thesis review: THESIS WEAKENING." },
  { ticker: "RELIANCE", name: "Reliance Industries", signal: "EXIT REVIEW", reason: "Thesis review: THESIS BROKEN." },
  { ticker: "INFY", name: "Infosys", signal: "HOLD & ACCUMULATE", reason: "Valuation verdict: CHEAP — an accumulation window." },
  { ticker: "MRF", name: "MRF", signal: "REVIEW SOON", reason: "1 URGENT alert escalated one level for an urgent look." },
];

const ALERTS: DigestAlertEventRow[] = [
  { type: "near-52w-low:MRF", ticker: "MRF", title: "MRF is within 5% of its 52-week low", severity: "WATCH" },
  { type: "mega-order:RELIANCE", ticker: "RELIANCE", title: "Mega order win: ~22% of market cap", severity: "URGENT" },
  { type: "at-52w-high:INFY", ticker: "INFY", title: "INFY is at its 52-week high", severity: "INFO" },
  { type: "score-drop:TCS", ticker: "TCS", title: "Engine score dropped 8 points", severity: "WATCH" },
];

const MOVES: DigestPriceSnapshotRow[] = [
  { ticker: "MRF", changePct: -4.2 },
  { ticker: "TCS", changePct: 0.8 },
  { ticker: "INFY", changePct: 3.4 },
  { ticker: "RELIANCE", changePct: null },
  { ticker: "ABC-PHARMA", changePct: -1.2 },
];

const PREVIOUS: PreviousDigestSummary = {
  date: "2026-01-05",
  counts: { exitReview: 1, reviewSoon: 1, hold: 1, holdAndAccumulate: 1, urgentAlerts: 0, watchAlerts: 1 },
};

describe("buildDailyDigest — the canonical known answer", () => {
  const digest = buildDailyDigest({
    date: DATE,
    exitSignals: SIGNALS,
    alertEvents: ALERTS,
    priceSnapshots: MOVES,
    previous: PREVIOUS,
  });

  test("the FULL structured output matches the hand-computed expected object", () => {
    expect(digest).toEqual({
      date: DATE,
      summary: {
        date: DATE,
        counts: {
          exitReview: 2,
          reviewSoon: 2,
          hold: 1,
          holdAndAccumulate: 1,
          urgentAlerts: 1,
          watchAlerts: 2,
        },
      },
      headline: {
        needsAttention: true,
        exitReview: 2,
        reviewSoon: 2,
        hold: 1,
        holdAndAccumulate: 1,
        newAlerts: 4,
        urgentAlerts: 1,
        watchAlerts: 2,
        bigMovers: 2,
      },
      sections: {
        exitSignals: [
          { ticker: "RELIANCE", name: "Reliance Industries", signal: "EXIT REVIEW", reason: "Thesis review: THESIS BROKEN." },
          { ticker: "ZZ-STEEL", name: "ZZ Steel", signal: "EXIT REVIEW", reason: "Thesis review: THESIS BROKEN — the exit-review point." },
          { ticker: "ABC-PHARMA", name: "ABC Pharma", signal: "REVIEW SOON", reason: "Thesis review: THESIS WEAKENING." },
          { ticker: "MRF", name: "MRF", signal: "REVIEW SOON", reason: "1 URGENT alert escalated one level for an urgent look." },
          { ticker: "TCS", name: "Tata Consultancy Services", signal: "HOLD", reason: "Thesis review: THESIS UNCHANGED — the fundamentals case is intact." },
          { ticker: "INFY", name: "Infosys", signal: "HOLD & ACCUMULATE", reason: "Valuation verdict: CHEAP — an accumulation window." },
        ],
        newAlerts: [
          { type: "mega-order:RELIANCE", ticker: "RELIANCE", title: "Mega order win: ~22% of market cap", severity: "URGENT" },
          { type: "near-52w-low:MRF", ticker: "MRF", title: "MRF is within 5% of its 52-week low", severity: "WATCH" },
          { type: "score-drop:TCS", ticker: "TCS", title: "Engine score dropped 8 points", severity: "WATCH" },
          { type: "at-52w-high:INFY", ticker: "INFY", title: "INFY is at its 52-week high", severity: "INFO" },
        ],
        bigMovers: [
          { ticker: "MRF", changePct: -4.2 },
          { ticker: "INFY", changePct: 3.4 },
        ],
        deltasVsYesterday: [
          "1 new EXIT REVIEW vs yesterday",
          "1 new REVIEW SOON vs yesterday",
          "1 new URGENT alert vs yesterday",
          "1 new WATCH alert vs yesterday",
        ],
      },
      totals: { exitSignals: 6, newAlerts: 4, bigMovers: 2 },
      nothingNeedsAttention: false,
      emptyStateText: DIGEST_EMPTY_WITH_HOLDINGS_TEXT,
      comparedToDate: "2026-01-05",
    });
  });

  test("default thresholds/caps are the documented constants", () => {
    expect(DEFAULT_MAX_EXIT_SIGNALS).toBe(10);
    expect(DEFAULT_MAX_ALERTS).toBe(12);
    expect(DEFAULT_MAX_BIG_MOVERS).toBe(8);
    expect(DEFAULT_BIG_MOVE_THRESHOLD_PCT).toBe(3);
  });
});

describe("deterministic ordering (severity, then ticker)", () => {
  test("exit signals: EXIT REVIEW → REVIEW SOON → HOLD → HOLD & ACCUMULATE, ticker A→Z within a rank", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: SIGNALS, alertEvents: [], priceSnapshots: [] });
    expect(d.sections.exitSignals.map((s) => s.ticker)).toEqual([
      "RELIANCE",
      "ZZ-STEEL",
      "ABC-PHARMA",
      "MRF",
      "TCS",
      "INFY",
    ]);
  });

  test("new alerts: URGENT → WATCH → INFO, ticker then type within a rank", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: [], alertEvents: ALERTS, priceSnapshots: [] });
    expect(d.sections.newAlerts.map((a) => `${a.severity}:${a.ticker}`)).toEqual([
      "URGENT:RELIANCE",
      "WATCH:MRF",
      "WATCH:TCS",
      "INFO:INFY",
    ]);
  });

  test("big movers: biggest |day change| first, then ticker; null and sub-threshold moves excluded", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: [], alertEvents: [], priceSnapshots: MOVES });
    expect(d.sections.bigMovers).toEqual([
      { ticker: "MRF", changePct: -4.2 },
      { ticker: "INFY", changePct: 3.4 },
    ]);

    expect(d.sections.bigMovers.some((m) => m.ticker === "RELIANCE")).toBe(false);
    expect(d.totals.bigMovers).toBe(2);
  });

  test("shuffled input order produces the IDENTICAL digest (engine-enforced ordering)", () => {
    const a = buildDailyDigest({
      date: DATE,
      exitSignals: SIGNALS,
      alertEvents: ALERTS,
      priceSnapshots: MOVES,
      previous: PREVIOUS,
    });
    const b = buildDailyDigest({
      date: DATE,
      exitSignals: [...SIGNALS].reverse(),
      alertEvents: [...ALERTS].reverse(),
      priceSnapshots: [...MOVES].reverse(),
      previous: PREVIOUS,
    });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  test("two runs over the same inputs are byte-identical (no clock, no randomness)", () => {
    const a = buildDailyDigest({ date: DATE, exitSignals: SIGNALS, alertEvents: ALERTS, priceSnapshots: MOVES, previous: PREVIOUS });
    const b = buildDailyDigest({ date: DATE, exitSignals: SIGNALS, alertEvents: ALERTS, priceSnapshots: MOVES, previous: PREVIOUS });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});

describe("delta computation vs the previous summary", () => {
  test("fewer / plural wordings, zero deltas omitted, fixed line order", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [
        { ticker: "AAA", name: "A", signal: "EXIT REVIEW", reason: "broken" },
        { ticker: "BBB", name: "B", signal: "HOLD", reason: "intact" },
      ],
      alertEvents: [
        { type: "u1", ticker: "AAA", title: "urgent one", severity: "URGENT" },
        { type: "u2", ticker: "BBB", title: "urgent two", severity: "URGENT" },
      ],
      priceSnapshots: [],
      previous: {
        date: "2026-01-05",
        counts: { exitReview: 3, reviewSoon: 0, hold: 1, holdAndAccumulate: 0, urgentAlerts: 0, watchAlerts: 2 },
      },
    });
    expect(d.sections.deltasVsYesterday).toEqual([
      "2 fewer EXIT REVIEW than yesterday",

      "2 new URGENT alerts vs yesterday",
      "2 fewer WATCH alerts than yesterday",
    ]);
  });

  test("first digest (no previous) → no delta lines, comparedToDate null", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: SIGNALS, alertEvents: ALERTS, priceSnapshots: MOVES, previous: null });
    expect(d.sections.deltasVsYesterday).toEqual([]);
    expect(d.comparedToDate).toBe(null);
  });

  test("the summary round-trips: today's .summary is tomorrow's valid `previous`", () => {
    const day1 = buildDailyDigest({
      date: "2026-01-05",
      exitSignals: [SIGNALS[3]],
      alertEvents: [ALERTS[1]],
      priceSnapshots: [],
      previous: null,
    });
    const day2 = buildDailyDigest({
      date: DATE,
      exitSignals: SIGNALS,
      alertEvents: ALERTS,
      priceSnapshots: [],
      previous: day1.summary,
    });

    expect(day2.comparedToDate).toBe("2026-01-05");
    expect(day2.sections.deltasVsYesterday).toEqual([
      "1 new EXIT REVIEW vs yesterday",
      "2 new REVIEW SOON vs yesterday",
      "2 new WATCH alerts vs yesterday",
    ]);
  });
});

describe("the honest empty / calm states", () => {
  test("completely empty inputs → nothing needs attention, the no-data text, zero headline", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: [], alertEvents: [], priceSnapshots: [] });
    expect(d.nothingNeedsAttention).toBe(true);
    expect(d.headline.needsAttention).toBe(false);
    expect(d.emptyStateText).toBe(DIGEST_EMPTY_NO_DATA_TEXT);
    expect(d.sections.exitSignals).toEqual([]);
    expect(d.sections.newAlerts).toEqual([]);
    expect(d.sections.bigMovers).toEqual([]);
    expect(d.headline.exitReview).toBe(0);
    expect(d.headline.newAlerts).toBe(0);
  });

  test("all holdings HOLD + no alerts → nothing needs attention, the all-hold calm line", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [
        { ticker: "TCS", name: "Tata Consultancy Services", signal: "HOLD", reason: "intact" },
        { ticker: "INFY", name: "Infosys", signal: "HOLD & ACCUMULATE", reason: "cheap" },
      ],
      alertEvents: [],
      priceSnapshots: [],
    });
    expect(d.nothingNeedsAttention).toBe(true);
    expect(d.emptyStateText).toBe(DIGEST_EMPTY_WITH_HOLDINGS_TEXT);

    expect(d.sections.exitSignals.map((s) => s.ticker)).toEqual(["TCS", "INFY"]);
  });

  test("INFO-only alerts do not demand attention (calm line) but stay listed", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [],
      alertEvents: [{ type: "info:1", ticker: "INFY", title: "52w high", severity: "INFO" }],
      priceSnapshots: [],
    });
    expect(d.headline.needsAttention).toBe(false);
    expect(d.nothingNeedsAttention).toBe(true);
    expect(d.sections.newAlerts).toHaveLength(1);
  });
});

describe("caps and thresholds", () => {
  const many: DigestExitSignalRow[] = Array.from({ length: 15 }, (_, i) => ({
    ticker: `T${String(i).padStart(2, "0")}`,
    name: `T${i}`,
    signal: i < 4 ? "EXIT REVIEW" : i < 8 ? "REVIEW SOON" : i < 12 ? "HOLD" : "HOLD & ACCUMULATE",
    reason: `reason ${i}`,
  }));

  test("maxExitSignals keeps the TOP N by severity (EXIT REVIEW first)", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: many,
      alertEvents: [],
      priceSnapshots: [],
      maxExitSignals: 5,
    });
    expect(d.sections.exitSignals).toHaveLength(5);
    expect(d.sections.exitSignals.every((s) => s.signal === "EXIT REVIEW" || s.signal === "REVIEW SOON")).toBe(true);
    expect(d.totals.exitSignals).toBe(15);
  });

  test("maxAlerts keeps the most severe alerts; maxBigMovers caps the movers", () => {
    const alerts: DigestAlertEventRow[] = Array.from({ length: 10 }, (_, i) => ({
      type: `k${i}`,
      ticker: `T${i}`,
      title: `t${i}`,
      severity: i < 3 ? "URGENT" : "WATCH",
    }));
    const moves: DigestPriceSnapshotRow[] = Array.from({ length: 6 }, (_, i) => ({
      ticker: `M${i}`,
      changePct: 5 + i,
    }));
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [],
      alertEvents: alerts,
      priceSnapshots: moves,
      maxAlerts: 4,
      maxBigMovers: 2,
    });
    expect(d.sections.newAlerts).toHaveLength(4);
    expect(d.sections.newAlerts.slice(0, 3).every((a) => a.severity === "URGENT")).toBe(true);
    expect(d.totals.newAlerts).toBe(10);
    expect(d.sections.bigMovers).toHaveLength(2);

    expect(d.sections.bigMovers.map((m) => m.ticker)).toEqual(["M5", "M4"]);
  });

  test("custom big-move threshold 1% includes the −1.2% move; null stays excluded; boundary ≥ counts", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [],
      alertEvents: [],
      priceSnapshots: [...MOVES, { ticker: "BOUNDARY", changePct: 3.0 }],
      bigMoveThresholdPct: 1,
    });

    expect(d.sections.bigMovers.map((m) => m.ticker)).toEqual(["MRF", "INFY", "BOUNDARY", "ABC-PHARMA"]);
  });

  test("negative movers sort by |change| among positives", () => {
    const d = buildDailyDigest({
      date: DATE,
      exitSignals: [],
      alertEvents: [],
      priceSnapshots: [
        { ticker: "UP1", changePct: 4.0 },
        { ticker: "DOWN1", changePct: -4.0 },
        { ticker: "UP2", changePct: 3.5 },
      ],
    });

    expect(d.sections.bigMovers.map((m) => m.ticker)).toEqual(["DOWN1", "UP1", "UP2"]);
  });
});

describe("renderDigestPlainText (the .txt download payload)", () => {
  test("a small digest renders the exact expected text", () => {
    const d = buildDailyDigest({
      date: "2026-01-06",
      exitSignals: [
        { ticker: "RELIANCE", name: "Reliance Industries", signal: "EXIT REVIEW", reason: "Thesis review: THESIS BROKEN." },
        { ticker: "TCS", name: "Tata Consultancy Services", signal: "HOLD", reason: "Thesis intact." },
      ],
      alertEvents: [{ type: "mega-order:RELIANCE", ticker: "RELIANCE", title: "Mega order win", severity: "URGENT" }],
      priceSnapshots: [{ ticker: "MRF", changePct: -4.2 }],
      previous: {
        date: "2026-01-05",
        counts: { exitReview: 0, reviewSoon: 0, hold: 1, holdAndAccumulate: 0, urgentAlerts: 0, watchAlerts: 0 },
      },
    });
    const text = renderDigestPlainText(d);
    expect(text).toBe(
      [
        "CP INVEST — DAILY BRIEFING",
        "Date: 2026-01-06 (IST)",
        "",
        "Headline: 1 EXIT REVIEW · 0 REVIEW SOON · 1 HOLD · 0 HOLD & ACCUMULATE · 1 new alert (1 URGENT, 0 WATCH) · 1 big mover",
        "",
        "EXIT / HOLD SIGNALS (severity-ordered)",
        "  RELIANCE [EXIT REVIEW] — Thesis review: THESIS BROKEN.",
        "  TCS [HOLD] — Thesis intact.",
        "",
        "NEW ALERTS",
        "  [URGENT] RELIANCE — Mega order win",
        "",
        "BIG MOVERS (watchlist day moves)",
        "  MRF -4.2%",
        "",
        "VS YESTERDAY (2026-01-05)",
        "  · 1 new EXIT REVIEW vs yesterday",
        "  · 1 new URGENT alert vs yesterday",
        "",
        DIGEST_DISCLAIMER,
      ].join("\n"),
    );
  });

  test("the calm digest carries the honest empty-state line; no sections are fabricated", () => {
    const d = buildDailyDigest({ date: DATE, exitSignals: [], alertEvents: [], priceSnapshots: [] });
    const text = renderDigestPlainText(d);
    expect(text).toContain(DIGEST_EMPTY_NO_DATA_TEXT);
    expect(text).not.toContain("EXIT / HOLD SIGNALS");
    expect(text).not.toContain("NEW ALERTS");

    expect(text).not.toContain("Email/Telegram delivery");
    expect(text.trimEnd().endsWith(DIGEST_DISCLAIMER)).toBe(true);
  });
});
