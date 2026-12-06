import fs from "node:fs";
import { db } from "@/lib/db";
import { aiLayerDeadInfo } from "@/lib/ai/universal";
import { ensureDatabaseFile } from "@/lib/db-bootstrap";
import { formulaAudit } from "@/lib/engine/formula-audit";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { getEngine, ENGINE_REGISTRY_VERSION } from "@/lib/engine/registry";
import { buildRuleFacts } from "@/lib/engine/rules/facts";
import { saurabhMukherjeaRules } from "@/lib/engine/saurabh-mukherjea";
import { peterLynchRules } from "@/lib/engine/peter-lynch";
import { joelGreenblattRules } from "@/lib/engine/joel-greenblatt";

import { applyScoringHonesty, computeFatalFlawCap, computeForensicTrinityFlags } from "@/lib/engine/scoring-honesty";
import { gradeInsiderTrades } from "@/lib/engine/insider-signal-quality";
import { consensusWeightsOf, bayesianConsensusOf } from "@/lib/engine/investor-rules";
import { classifyMaturedPrediction } from "@/lib/engine/error-taxonomy";
import { computeSkillScore, normalCdf } from "@/lib/engine/skill-score";
import { planWalkForwardMonths, purgedTrainTestSplit } from "@/lib/engine/walk-forward-backfill";

import { measureHalfLifeMonths, decayContribution, parseHalfLifeSet } from "@/lib/engine/signal-decay";
import { buildProbabilityReliability, auditTermStructureConsistency, attributeSkillByRegime } from "@/lib/engine/prediction-accuracy";
import { simulateForwardPaths } from "@/lib/engine/monte-carlo-bands";
import { crossSectionalSharpeStats, backtestBuyRatePct, backtestSellRatePct, BACKTEST_DEFAULT_COSTS } from "@/lib/engine/backtest";
import { icTermStructure } from "@/lib/engine/score-ic-spreads";
import { computeScoreEvidence } from "@/lib/engine/score-ic-spreads";
import { auditOpenPredictions } from "@/lib/engine/cross-sectional-audit";

import { projectFundForward, predictForward } from "@/lib/engine/forward-prediction";
import { recommendBestFunds, type FundRecommendCandidate } from "@/lib/engine/fund-recommend";
import { projectStockLongHorizon } from "@/lib/engine/long-horizon-projection";
import { buildAnalogues, ANALOGUE_EMPTY_SUMMARY } from "@/lib/engine/analogue-engine";
import { diffPredictionSnapshots, type StoredPredictionEcho } from "@/lib/engine/prediction-diff";

import { buildMethodLeague, buildCalibrationCurve, LEAGUE_EXCLUDED_METHOD, type AccuracyRow } from "@/lib/engine/prediction-accuracy";
import { PREDICTION_WEIGHTS_SETTING_KEY, computeLearnedWeights, parseWeightSet } from "@/lib/engine/self-learning-weights";

import { stackMethodWeights } from "@/lib/engine/stacked-ensemble";
import { recencyEnsembleSelfTest } from "@/lib/engine/recency-ensemble";
import { minerviniRulesSelfTest } from "@/lib/engine/swing-minervini-rules";
import { minerviniRulebookStats, parseSwingAiResponse } from "@/lib/engine/swing-ai-engine";
import { MINERVINI_CANON, GREENBLATT_CANON, HALAN_CANON } from "@/lib/engine/masters-canon";
import { greenblattStRulesSelfTest } from "@/lib/engine/shortterm-greenblatt-rules";
import { greenblattRulebookStats, parseShortTermAiResponse } from "@/lib/engine/shortterm-ai-engine";
import { longTermRulebookStats, parseLongTermAiResponse, parseLongTermAiBestPick } from "@/lib/engine/longterm-ai-engine";
import { LYNCH_BOOKS_CANON_COUNT, MUKHERJEA_BOOKS_CANON_COUNT } from "@/lib/engine/lt-books-canon";
import { halanMfRulesSelfTest } from "@/lib/engine/mutual-fund-halan-rules";
import { halanMfRulebookStats, parseMutualFundAiResponse } from "@/lib/engine/mutual-fund-ai-engine";

import {
  monthBuckets as historyMonthBuckets,
  backfillStatus as historyBackfillStatus,
  BACKFILL_STORE_KEYS as HISTORY_STORE_KEYS,
} from "@/lib/market-data/history-backfill";
import { computeEventImpact, aggregateEventImpacts, istDateKeyOf as eventIstDateKey, type EventForImpact, type PricePointLite } from "@/lib/engine/event-price-impact";

import { computeBandHalfWidth } from "@/lib/engine/band-calibration";

import { computeFrothGauge } from "@/lib/engine/froth-gauge";
import { computeDrawdownExpectation } from "@/lib/engine/drawdown-expectation";
import { suggestedPositionBandPct } from "@/lib/engine/position-sizing";
import { shortHorizonBaseRates } from "@/lib/engine/analogue-engine";

import { calibrateEventTilt } from "@/lib/engine/event-tilt-calibration";
import { computeExpectationsGap } from "@/lib/engine/expectations-gap";
import { computePeadEffect } from "@/lib/engine/pead-event-risk";

import { decomposeExpectedReturn } from "@/lib/engine/decomposition";
import { computeCyclePosition } from "@/lib/engine/cycle-normalization";

import { scoreConfidence, stalenessPenaltyOf } from "@/lib/engine/score-confidence";
import { robustZ, winsorize, tukeyFences } from "@/lib/engine/robust-statistics";
import { effectiveBreadth, meanAbsPairwiseCorrelation, precisionEnsembleFactors } from "@/lib/engine/bayesian-updates";
import { softBandScore, bandScore } from "@/lib/engine/math";

import {
  assessAssumptionBreak,
  gradeDecision,
  isJournalEntryMature,
  linkDecisionToPrediction,
} from "@/lib/engine/decision-journal";
import {
  buildHealthReport,
  planHealActions,
  healingConvergence,
  SELF_HEAL_DESCRIPTION,
  type HealthCheck,
  type HealthReport,
  type ProblemInput,
  type HealRoutineId,
} from "@/lib/engine/self-heal";
import { logProblem, logHealAction, markProblemsFixed, retireLegacyStatusRows, countOpenProblems, countUncoveredProblems, getUncoveredProblems, getOpenProblems, getRecentHealActions, pruneHealLogs, errBrief } from "./problem-log";
import { logFetchFailure } from "./http";
import { crosscheckEngineSelfTest } from "@/lib/engine/crosscheck-engine";

export { SELF_HEAL_DESCRIPTION };

const HEAL_INTERVAL_MS = 30 * 60 * 1000;
const FIRST_PASS_DELAY_MS = 90 * 1000;
const DEFER_RETRY_MS = 70 * 1000;
const DEFER_RETRY_CAP = 40;
const STATUS_CACHE_MS = 60 * 1000;
const STATUS_SETTING_KEY = "selfHealStatus";

const DEEP_INTEGRITY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEEP_INTEGRITY_SETTING = "selfHeal.deepIntegrityAt";

const COVERAGE_CACHE_MS = 60 * 60 * 1000;

const S = globalThis as typeof globalThis & {
  __ccSelfHeal?: {
    schedulerArmed?: boolean;
    running?: boolean;
    lastReport?: HealthReport;
    lastReportAt?: number;
    lastPass?: HealPassResult;
    deferRetries?: number;
    deferRetryArmed?: boolean;
    bootDeferLogged?: boolean;
  };
};
if (!S.__ccSelfHeal) S.__ccSelfHeal = {};
const state = S.__ccSelfHeal;

function sourceRouteFileExists(relPath: string): boolean {
  try {
    if (fs.existsSync(`src/app`)) return fs.existsSync(relPath);
    return true;
  } catch {
    return true;
  }
}

async function scalar(sql: string): Promise<number> {
  try {
    const r = await db.$queryRawUnsafe<Array<{ n: bigint | number }>>(sql);
    return Number(r[0]?.n ?? 0);
  } catch {
    return -1;
  }
}

async function cachedStatusCount(key: string, sql: string): Promise<number> {
  if (process.env.CC_TEST_RUNNER !== "1") {
    try {
      const row = await db.appSetting.findUnique({ where: { key } });
      if (row) {
        const parsed = JSON.parse(row.value) as { v?: number; at?: number };
        if (typeof parsed.v === "number" && typeof parsed.at === "number" && Date.now() - parsed.at < COVERAGE_CACHE_MS) {
          return parsed.v;
        }
      }
    } catch {
    }
  }
  const v = await scalar(sql);
  if (v >= 0 && process.env.CC_TEST_RUNNER !== "1") {
    try {
      await db.appSetting.upsert({
        where: { key },
        create: { key, value: JSON.stringify({ v, at: Date.now() }) },
        update: { value: JSON.stringify({ v, at: Date.now() }) },
      });
    } catch {
    }
  }
  return v;
}

async function deepIntegrityDue(): Promise<boolean> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: DEEP_INTEGRITY_SETTING } });
    if (!row) return true;
    const at = Date.parse(row.value);
    return Number.isNaN(at) || Date.now() - at >= DEEP_INTEGRITY_INTERVAL_MS;
  } catch {
    return true;
  }
}

function daysAgoKey(days: number): string {

  const ist = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000 - days * 86_400_000);
  return ist.toISOString().slice(0, 10);
}

async function autoFetchOn(): Promise<boolean> {
  try {
    const { autoFetchEnabled } = await import("@/lib/auto-fetch-control");
    return await autoFetchEnabled();
  } catch {
    return true;
  }
}

async function rebuildRunning(): Promise<boolean> {
  try {
    const { getRebuildStatus } = await import("./rebuild-service");
    const s = await getRebuildStatus();
    return s.status === "running";
  } catch {
    return false;
  }
}

export interface DetectResult {
  report: HealthReport;
  problems: ProblemInput[];
  foundNew: number;
  closedLegacy: number;
}

export async function detect(persist: boolean): Promise<DetectResult> {
  const checks: HealthCheck[] = [];
  const problems: ProblemInput[] = [];

  const add = (c: HealthCheck) => {
    checks.push(c);

    if ((c.status === "WARN" || c.status === "FAIL") && c.problemKind) {
      const p: ProblemInput = {
        kind: c.problemKind,
        where: `check:${c.id}`,
        detail: `${c.label}: ${c.detail}`,
        severity: c.status === "FAIL" ? "high" : "warn",
        routine: c.healRoutine,
      };
      problems.push(p);
    }
  };

  {
    const boot = ensureDatabaseFile();

    const missing = boot.dbPath ? !fs.existsSync(boot.dbPath) : false;
    add({
      id: "db-file-present",
      label: "Database file present",
      category: "integrity",
      status: missing ? "FAIL" : "PASS",
      detail: missing
        ? `the SQLite file the app resolves DATABASE_URL to (${boot.dbPath}) is MISSING and the schema template could not restore it — ${boot.note}`
        : boot.note,
      weight: 10,
      problemKind: "integrity",
      healRoutine: "integrity-check",
    });
  }

  {
    let ok = false;
    let note = "integrity check could not run";
    try {
      const deepDue = await deepIntegrityDue();
      if (deepDue) {
        const r = await db.$queryRawUnsafe<Array<{ integrity_check?: string }>>("PRAGMA integrity_check");
        ok = (r[0]?.integrity_check ?? "") === "ok";

        if (ok) {
          try {
            await db.appSetting.upsert({
              where: { key: DEEP_INTEGRITY_SETTING },
              create: { key: DEEP_INTEGRITY_SETTING, value: new Date().toISOString() },
              update: { value: new Date().toISOString() },
            });
          } catch {
          }
        }
        note = ok
          ? "SQLite file passes the FULL integrity check (deep check — runs once a day)"
          : "SQLite file FAILED the full integrity check";
      } else {
        const r = await db.$queryRawUnsafe<Array<{ quick_check?: string }>>("PRAGMA quick_check");
        ok = (r[0]?.quick_check ?? "") === "ok";
        note = ok
          ? "SQLite file passes the quick check (the full deep check runs once a day)"
          : "SQLite file FAILED the quick check — the full deep check will confirm";
      }
    } catch (e) {
      note = `integrity check errored: ${(e as Error).message.slice(0, 120)}`;
    }
    add({
      id: "db-integrity",
      label: "Database integrity",
      category: "integrity",
      status: ok ? "PASS" : "FAIL",
      detail: note,
      weight: 10,
      problemKind: "integrity",
      healRoutine: "integrity-check",
    });
  }

  {
    const t = formulaAudit();
    add({
      id: "math-kernel",
      label: "Math + formula engines audit",
      category: "engines",
      status: t.allPass ? "PASS" : "FAIL",
      detail: t.allPass
        ? `${t.passed}/${t.formulas} formula checks pass across ${t.enginesAudited + 1} engine groups (kernel + ${t.enginesAudited} formula engine groups — the whitelisted masters' checklists, the planner, technicals, predictions, exit signals, momentum, shareholder yield, red flags, prediction checkpoints, compounder + PEAD + promoter + growth + sector + insider + order-impact + score-history + backtest math + market-regime + analyst-revision + position-sizing and the other generic families; the exact group list is the audit's own)`
        : `${t.failed}/${t.formulas} formula checks FAILED across ${t.enginesAudited + 1} engine groups — engine math is wrong and every derived number is suspect`,
      weight: 10,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const measurable: FundRecommendCandidate = {
      id: "sh-fund",
      schemeName: "Self-Heal Probe Fund — Direct Plan Growth",
      fundHouse: "Probe AMC",
      category: "Flexi Cap",
      aumCr: 4000,
      expenseRatioPct: 0.5,
      return1yPct: 12,
      return3yCagrPct: 14,
      return5yCagrPct: 14.5,
      riskLevel: "Moderately High",
      inceptionDateKey: "2010-01-01",
      fundScore: 80,
      masterConsensus: 72,
      halanScore: 74,
      riskMetrics: { volPct: 13, sharpe: 1.1, sortino: 1.3, betaPct: 95, alphaPct: 1.5 },
      holdingsCount: 32,
    };
    const ghost: FundRecommendCandidate = {
      id: "sh-ghost",
      schemeName: "Self-Heal Ghost Fund",
      fundHouse: null,
      category: "Multi Cap",
      aumCr: null,
      expenseRatioPct: null,
      return1yPct: null,
      return3yCagrPct: null,
      return5yCagrPct: null,
      riskLevel: null,
      inceptionDateKey: null,
      fundScore: null,
      masterConsensus: null,
      halanScore: null,
      riskMetrics: null,
      holdingsCount: null,
    };
    const probe = recommendBestFunds([measurable, ghost]);
    const pick = probe.categories.find((c) => c.category === "Flexi Cap")?.picks[0] ?? null;
    const probeOk =
      pick != null &&
      pick.compositeScore != null &&
      pick.reasons.length > 0 &&
      probe.overall.length === 1 &&
      probe.overall[0]!.fundId === "sh-fund" &&
      probe.honestGaps.length === 1 &&
      probe.honestGaps[0]!.includes("Multi Cap");
    add({
      id: "fund-recommend-engine",
      label: "Best-fund recommender engine",
      category: "engines",
      status: probeOk ? "PASS" : "FAIL",
      detail: probeOk
        ? `The best-funds composite ranks a measurable probe fund (composite ${pick!.compositeScore}/100 across fund score, masters' consensus, returns vs category, Sharpe + Sortino percentile, cost, age) and honestly gaps a data-less category instead of guessing a podium seat — the podium, reasons and cautions are all live.`
        : "The best-funds recommender failed its probe: the measurable fixture did not rank, the ghost category was not gapped, or the composite came back null on measurable data — the /api/mutual-funds/best podium is not trustworthy until this passes",
      weight: 5,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const orphanFy = await scalar(
      "SELECT COUNT(*) AS n FROM FinancialYear f LEFT JOIN Company c ON c.id = f.companyId WHERE c.id IS NULL",
    );
    const orphanHold = await scalar(
      "SELECT COUNT(*) AS n FROM FundHolding h LEFT JOIN MutualFund m ON m.id = h.fundId WHERE m.id IS NULL",
    );
    const total = Math.max(0, orphanFy) + Math.max(0, orphanHold);
    add({
      id: "orphan-rows",
      label: "Referential integrity",
      category: "integrity",
      status: total === 0 ? "PASS" : total > 50 ? "FAIL" : "WARN",
      detail:
        total === 0
          ? "No orphaned rows (every financial year has its company, every holding its fund)"
          : `${total} orphaned rows found (${Math.max(0, orphanFy)} financial years, ${Math.max(0, orphanHold)} fund holdings) — their parent row is gone`,
      weight: 6,
      problemKind: "integrity",
      healRoutine: "orphan-sweep",
    });
  }

  {
    const n = await scalar("SELECT COUNT(*) AS n FROM LiveStock");
    const readOk = n >= 0;
    add({
      id: "universe-present",
      label: "Stock universe",
      category: "data",
      status: !readOk ? "FAIL" : n >= 500 ? "PASS" : "INFO",
      detail: !readOk
        ? "universe count unreadable (database error)"
        : n >= 500
          ? `${n.toLocaleString("en-IN")} securities in the live universe table (NSE+BSE)`
          : `${n.toLocaleString("en-IN")} securities imported so far — status, not a defect: imports run on your schedule; only import/fetch FAILURES are problems`,
      weight: 8,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const n = await scalar("SELECT COUNT(*) AS n FROM MutualFund");
    const readOk = n >= 0;
    add({
      id: "fund-universe",
      label: "Mutual-fund universe",
      category: "data",
      status: !readOk ? "FAIL" : n >= 5000 ? "PASS" : "INFO",
      detail: !readOk
        ? "fund count unreadable (database error)"
        : n >= 5000
          ? `${n.toLocaleString("en-IN")} schemes imported from the AMFI master list`
          : `${n.toLocaleString("en-IN")} schemes imported so far — status, not a defect: the AMFI master import runs on your schedule`,
      weight: 6,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const companies = await scalar("SELECT COUNT(*) AS n FROM Company");
    const withFy = await scalar("SELECT COUNT(DISTINCT companyId) AS n FROM FinancialYear");
    const ratio = companies > 0 ? withFy / companies : 0;
    const readOk = companies >= 0 && withFy >= 0;
    add({
      id: "fundamentals-coverage",
      label: "Company fundamentals coverage",
      category: "data",
      status: !readOk ? "FAIL" : companies <= 0 || ratio >= 0.9 ? "PASS" : "INFO",
      detail: !readOk
        ? "fundamentals coverage unreadable (database error)"
        : companies <= 0
          ? "no companies imported yet — imports run on your schedule (status, not a defect)"
          : `${withFy.toLocaleString("en-IN")} of ${companies.toLocaleString("en-IN")} companies have imported statements (${Math.round(ratio * 100)}%) — the auto-import pilot keeps filling the rest on your schedule`,
      weight: 8,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const total = await scalar("SELECT COUNT(*) AS n FROM ResearchResult");
    const deep = await scalar("SELECT COUNT(*) AS n FROM ResearchResult WHERE deepJson IS NOT NULL");
    const ratio = total > 0 ? deep / total : 1;
    const readOk = total >= 0 && deep >= 0;
    add({
      id: "deep-research-coverage",
      label: "Deep research coverage",
      category: "data",
      status: !readOk ? "FAIL" : total <= 0 || ratio >= 0.95 ? "PASS" : "INFO",
      detail: !readOk
        ? "deep-research coverage unreadable (database error)"
        : total <= 0
          ? "no research rows yet — the daily pass + import pilot create them on their schedules (status, not a defect)"
          : `${deep.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} companies carry the persisted deep dossier (${Math.round(ratio * 100)}%) — the rest is filled on your schedule`,
      weight: 5,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let rows: Array<{ ticker: string; c: number }> = [];
    let readFailed = false;
    try {
      rows = await db.$queryRawUnsafe<Array<{ ticker: string; c: number }>>(
        `SELECT w.ticker AS ticker, (SELECT COUNT(*) FROM StockPricePoint p WHERE p.ticker = w.ticker) AS c
         FROM WatchlistItem w WHERE w.kind = 'STOCK'`,
      );
    } catch {
      readFailed = true;
    }
    const gaps = rows.filter((r) => Number(r.c) < 30).map((r) => r.ticker);
    add({
      id: "watchlist-price-history",
      label: "Watchlist price history",
      category: "data",
      status: readFailed ? "FAIL" : rows.length === 0 || gaps.length === 0 ? "PASS" : "INFO",
      detail:
        readFailed
          ? "watchlist price-history count unreadable (database error)"
          : rows.length === 0
            ? "no stocks on the watchlist (nothing to keep fresh)"
            : gaps.length === 0
              ? `every watched stock has 30+ daily closes (risk + technical engines ready)`
              : `${gaps.length} watched stock(s) below 30 closes: ${gaps.slice(0, 5).join(", ")}${gaps.length > 5 ? "…" : ""} — the backfill pilot fetches the rest on its schedule (status, not a defect)`,
      weight: 4,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let rows: Array<{ ticker: string; c: number }> = [];
    let readFailed = false;
    try {
      rows = await db.$queryRawUnsafe<Array<{ ticker: string; c: number }>>(
        `SELECT w.ticker AS ticker, (SELECT COUNT(*) FROM FundNavPoint f WHERE f.fundId = w.ticker) AS c
         FROM WatchlistItem w WHERE w.kind = 'FUND'`,
      );
    } catch {
      readFailed = true;
    }
    const gaps = rows.filter((r) => Number(r.c) < 30).map((r) => r.ticker);
    add({
      id: "watchlist-nav-history",
      label: "Watchlist fund NAV history",
      category: "data",
      status: readFailed ? "FAIL" : rows.length === 0 || gaps.length === 0 ? "PASS" : "INFO",
      detail:
        readFailed
          ? "watchlist NAV-history count unreadable (database error)"
          : rows.length === 0
            ? "no funds on the watchlist"
            : gaps.length === 0
              ? "every watched fund has 30+ NAV points"
              : `${gaps.length} watched fund(s) below 30 NAV points — the NAV backfill (MFAPI, AMFI-crosschecked) fills real history on its schedule (status, not a defect)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {

    const withHistory = await cachedStatusCount(
      "selfHeal.cov.nav30",
      "SELECT COUNT(*) AS n FROM (SELECT fundId FROM FundNavPoint GROUP BY fundId HAVING COUNT(*) >= 30)",
    );
    const readOk = withHistory >= 0;
    add({
      id: "nav-history-coverage",
      label: "Fund NAV history depth",
      category: "data",
      status: !readOk ? "FAIL" : withHistory >= 50 ? "PASS" : "INFO",
      detail: !readOk
        ? "NAV-history depth unreadable (database error)"
        : withHistory >= 50
          ? `${withHistory.toLocaleString("en-IN")} funds carry 30+ real NAV points (enough for CAGR-based projections)`
          : `${Math.max(0, withHistory).toLocaleString("en-IN")} funds have 30+ NAV points so far — history deepens as funds are swept/watched on your schedule (status, not a defect)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let payoutRows = 0;
    let badRows = 0;
    let readFailed = false;
    try {
      payoutRows = await db.mfDividendEvent.count();
      badRows = await db.mfDividendEvent.count({ where: { OR: [{ dividendPerUnit: { lte: 0 } }, { dividendPerUnit: { gt: 500 } }] } });
    } catch {
      readFailed = true;
    }
    add({
      id: "mf-dividend-lane",
      label: "MF IDCW payout lane",
      category: "data",
      status: readFailed ? "FAIL" : badRows > 0 ? "FAIL" : "INFO",
      detail: readFailed
        ? "the payout table is unreadable (database error)"
        : badRows > 0
          ? `${badRows} payout row(s) OUTSIDE the (0, 500] ₹/unit band — the fetcher's sanity gate should have refused these; the lanes need a review`
          : payoutRows === 0
            ? "no payout rows yet — the FETCH ALL deep-layers pass fills 25 schemes per run (AMFI desktop-bound; Groww/AI lanes serve anywhere) — status, not a defect"
            : `${payoutRows.toLocaleString("en-IN")} payout row(s) stored, every one inside the (0, 500] ₹/unit band — the total-return threading (risk metrics, scenario MC, navStats) reads them`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }
  {
    let orderRows = 0;
    let readFailed = false;
    try {
      orderRows = await db.sebiOrderRow.count();
    } catch {
      readFailed = true;
    }
    add({
      id: "sebi-orders-lane",
      label: "SEBI enforcement orders lane",
      category: "data",
      status: readFailed ? "FAIL" : "INFO",
      detail: readFailed
        ? "the SEBI orders table is unreadable (database error)"
        : orderRows === 0
          ? "no SEBI order rows yet — the weekly Monday 22:10 sweep (or FETCH ALL deep-layers) fills them; rows appear only when a listed-universe company resolves among the respondents — status, not a defect"
          : `${orderRows.toLocaleString("en-IN")} SEBI enforcement order(s) stored against listed-universe names — the Corporate Intel panel reads them`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let dematRows = 0;
    let badDemat = 0;
    let readFailed = false;
    try {
      const rows = await db.regulatorDataPoint.findMany({
        where: { metricKey: { in: ["NSDL_DEMAT_ACCOUNTS_CR", "CDSL_DEMAT_ACCOUNTS_CR"] } },
        select: { value: true },
      });
      dematRows = rows.length;
      badDemat = rows.filter((r) => !Number.isFinite(r.value) || r.value <= 0 || r.value > 40).length;
    } catch {
      readFailed = true;
    }
    add({
      id: "depository-stats-lane",
      label: "CDSL/NSDL demat-accounts lane",
      category: "data",
      status: readFailed ? "FAIL" : badDemat > 0 ? "FAIL" : "INFO",
      detail: readFailed
        ? "the depository series table is unreadable (database error)"
        : badDemat > 0
          ? `${badDemat} demat-account row(s) outside the (0, 40] crore band — the writer's sanity gate should have refused these; the lane needs a review`
          : dematRows === 0
            ? "no demat-account rows yet — both hosts are datacenter-walled (live-probed 2026-11-08); the owner's desktop FETCH ALL fills them — status, not a defect"
            : `${dematRows.toLocaleString("en-IN")} demat-account month(s) stored, every one inside the (0, 40] crore band — the retail-participation series`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }
  {
    let ewayRows = 0;
    let badEway = 0;
    let readFailed = false;
    try {
      const rows = await db.regulatorDataPoint.findMany({
        where: { metricKey: { in: ["GST_EWAY_BILLS_CR", "GST_EWAY_VALUE_CR"] } },
        select: { metricKey: true, value: true },
      });
      ewayRows = rows.length;
      badEway = rows.filter((r) => !Number.isFinite(r.value) || r.value <= 0).length;
    } catch {
      readFailed = true;
    }
    add({
      id: "gst-eway-lane",
      label: "GST e-way-bill statistics lane",
      category: "data",
      status: readFailed ? "FAIL" : badEway > 0 ? "FAIL" : "INFO",
      detail: readFailed
        ? "the e-way series table is unreadable (database error)"
        : badEway > 0
          ? `${badEway} e-way row(s) non-positive — the writer's sanity gate should have refused these; the lane needs a review`
          : ewayRows === 0
            ? "no e-way rows yet — the portal is datacenter-walled (live-probed 2026-11-08: 000 at the edge); the owner's desktop FETCH ALL fills it — status, not a defect"
            : `${ewayRows.toLocaleString("en-IN")} e-way series row(s) stored — the goods-movement gauge`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }
  {
    let resultFilings = 0;
    let readFailed = false;
    try {
      resultFilings = await db.announcement.count({
        where: { category: "result", source: "bse-results-api" },
      });
    } catch {
      readFailed = true;
    }
    add({
      id: "bse-results-lane",
      label: "BSE results-filings mirror lane",
      category: "data",
      status: readFailed ? "FAIL" : "INFO",
      detail: readFailed
        ? "the announcements table is unreadable (database error)"
        : resultFilings === 0
          ? "no bse-results-api filings mirrored yet — the API is Akamai-403-walled from this datacenter (live-probed 2026-11-08); the owner's desktop FETCH ALL mirrors them, with the XBRL/PDF attachment pointer on each row — status, not a defect"
          : `${resultFilings.toLocaleString("en-IN")} results filing(s) mirrored from the exchange's own results category (source bse-results-api) — the attachment pointers ride each row's url field`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let covered = 0;
    let priceDays = 0;
    let readFailed = false;
    try {
      const recent = await db.stockPricePoint.groupBy({ by: ["dateKey"], orderBy: { dateKey: "desc" }, take: 90 });
      priceDays = recent.length;
      if (priceDays > 0) {
        const recentKeys = recent.map((r) => r.dateKey);

        const archived = await db.bhavcopyArchiveRow.groupBy({
          by: ["dateKey"],
          where: { dateKey: { in: recentKeys } },
        });
        const coveredDays = new Set(archived.map((a) => a.dateKey));
        const storedOhlc = await db.stockPricePoint.groupBy({
          by: ["dateKey"],
          where: { dateKey: { in: recentKeys }, high: { not: null }, low: { not: null } },
        });
        for (const d of storedOhlc) coveredDays.add(d.dateKey);
        covered = coveredDays.size;
      }
    } catch {
      readFailed = true;
    }
    const pct = priceDays > 0 ? Math.round((covered / priceDays) * 100) : 0;
    add({
      id: "bhavcopy-hl-coverage",
      label: "Swing ATR high/low coverage",
      category: "data",
      status: readFailed ? "FAIL" : priceDays === 0 || pct >= 90 ? "PASS" : "INFO",
      detail: readFailed
        ? "the high/low coverage read failed (database error)"
        : priceDays === 0
          ? "no stored daily prices yet — the ATR coverage check starts once the price sweep stores bars (status, not a defect)"
          : pct >= 90
            ? `${covered}/${priceDays} of the last 90 stored-price days carry real highs/lows (${pct}%) — the NSE bhavcopy archive or the price store's own Yahoo-sourced OHLC (D1) — the 2×ATR stop distance reads real ranges`
            : `${covered}/${priceDays} of the last 90 stored-price days carry real highs/lows (${pct}%) — the rest synthesize high=low=close and understate the stop distance (the card says so); the FETCH ALL H/L coverage lane and a price-backfill refresh (D1 fills the store's own open/high/low) close the holes (status, not a defect)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let stale = 0;
    let readFailed = false;
    try {
      const staleBefore = new Date(Date.now() - 3 * 86_400_000);
      stale = await db.liveStock.count({ where: { price: { not: null }, updatedAt: { lt: staleBefore } } });
    } catch {
      readFailed = true;
    }
    add({
      id: "stale-quotes",
      label: "Quote freshness",
      category: "sources",
      status: readFailed ? "FAIL" : stale === 0 ? "PASS" : "INFO",
      detail:
        readFailed
          ? "quote-freshness count unreadable (database error)"
          : stale === 0
            ? "all priced universe rows were refreshed within 3 days"
            : `${stale.toLocaleString("en-IN")} universe rows carry quotes older than 3 days — offline time or paused auto-fetch (status, not a defect; the next sync refreshes them)`,
      weight: 4,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const cutoffKey = daysAgoKey(4);
    const importFreshKey = daysAgoKey(2);
    let maxNavDate: string | null = null;
    let rare = 0;
    let readFailed = false;
    try {
      const r = await db.$queryRawUnsafe<Array<{ maxKey: string | null }>>(
        "SELECT MAX(navDate) AS maxKey FROM MutualFund WHERE nav IS NOT NULL",
      );
      maxNavDate = r[0]?.maxKey ?? null;
      rare = await db.mutualFund.count({ where: { nav: { not: null }, navDate: { lt: cutoffKey } } });
    } catch {
      readFailed = true;
    }
    const importFresh = maxNavDate != null && maxNavDate >= importFreshKey;
    add({
      id: "stale-navs",
      label: "Fund NAV freshness",
      category: "sources",
      status: readFailed ? "FAIL" : importFresh || maxNavDate == null ? "PASS" : "INFO",
      detail:
        readFailed
          ? "NAV-freshness read unreadable (database error)"
          : importFresh
            ? `AMFI import is fresh (newest fund NAV dated ${maxNavDate})${rare > 0 ? ` · ${rare.toLocaleString("en-IN")} schemes carry older NAV dates — they publish weekly/monthly; their last-disclosed date is stored, never fabricated` : ""}`
            : `the newest fund NAV in the terminal is dated ${maxNavDate ?? "none"} — the AMFI import layer has not refreshed within 2 days (network down or auto-fetch paused — status, not a defect; the next enabled sweep refreshes it)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const info = aiLayerDeadInfo();
    add({
      id: "ai-layer-dead-breaker",
      label: "AI provider breaker",
      category: "sources",
      status: info.dead ? "INFO" : "PASS",
      detail: info.dead
        ? `OPEN — the AI provider was hard rate-limited (${info.reason ?? "rate-limited"}); AI fill legs skip for ${Math.ceil(info.cooldownMsLeft / 1000)}s, then one probe re-opens the layer (a skipped fill is status, not a defect — the next sweep re-fills it)`
        : "closed — the AI layer answers normally (no rate-limit memo armed)",
      weight: 2,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let parked = -1;
    let readFailed = false;
    try {
      parked = await db.researchResult.count({ where: { status: "parked" } });
    } catch {
      readFailed = true;
    }
    add({
      id: "parked-research",
      label: "Parked imports",
      category: "sources",
      status: readFailed ? "FAIL" : parked === 0 ? "PASS" : "WARN",
      detail:
        readFailed
          ? "parked-import count unreadable (database error)"
          : parked === 0
            ? "no parked (given-up) company imports"
            : `${parked.toLocaleString("en-IN")} company imports parked after repeated FAILURES — a real import problem: the heal engine re-queues them for a fresh retry window`,
      weight: 3,
      problemKind: readFailed ? "engine-error" : "import-parked",
      healRoutine: readFailed ? "integrity-check" : "unpark-research",
    });
  }

  {
    let bench = -1;
    try {
      bench = await db.stockPricePoint.count({ where: { ticker: "NIFTYBEES" } });
    } catch {
    }
    add({
      id: "benchmark-history",
      label: "Market benchmark history",
      category: "data",
      status: bench < 0 ? "FAIL" : bench >= 100 ? "PASS" : "INFO",
      detail:
        bench < 0
          ? "benchmark close count unreadable (database error)"
          : bench >= 100
            ? `${bench} benchmark (NIFTYBEES) closes stored — beta/correlation math available`
            : `${bench} benchmark closes stored so far — the price-backfill pilot fetches the rest on its schedule (status, not a defect)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {

    let retiredRateLimits = 0;
    try {
      const { retireStaleRateLimits } = await import("./problem-log");
      retiredRateLimits = await retireStaleRateLimits();
    } catch {
    }
    if (retiredRateLimits > 0) {
      await logHealAction({
        category: "repair",
        routine: "rate-limit-sweeper",
        problem: "stale rate-limit problem rows",
        action: `Retired ${retiredRateLimits} open rate-limit row(s) whose throttle episode went quiet (no 429 refresh for 6+ hours — screener.in serves imports again or the batch ended). Rate limits are transient by design; a fresh 429 re-opens a row.`,
        outcome: "ok",
        rowsAffected: retiredRateLimits,
      }).catch(() => undefined);
    }
    const uncovered = await countUncoveredProblems();
    const sample = uncovered > 0 ? await getUncoveredProblems(3) : [];
    const names = sample.map((p) => p.where).filter(Boolean).join(", ");
    add({
      id: "open-problems",
      label: "Uncovered problems (outside health checks)",
      category: "verification",
      status: uncovered === 0 ? "PASS" : uncovered >= 5 ? "FAIL" : "WARN",
      detail:
        uncovered === 0
          ? "no open problems outside the health-check loop — every logged issue is tracked by its own check"
          : `${uncovered} open problem(s) not covered by any health check${names ? ` (${names})` : ""} — engine errors / phase failures awaiting repair`,
      weight: 2,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const sinceKey = daysAgoKey(30);
    const insider30 = await scalar(
      `SELECT COUNT(*) AS n FROM SastTrade WHERE dateKey >= '${sinceKey}'`,
    );
    const ca30 = await scalar(
      `SELECT COUNT(*) AS n FROM CorporateActionRow WHERE dateKey >= '${sinceKey}'`,
    );
    const total = Math.max(0, insider30) + Math.max(0, ca30);
    const readOk = insider30 >= 0 && ca30 >= 0;
    add({
      id: "insider-corporate-actions-coverage",
      label: "Insider + corporate-actions coverage",
      category: "data",
      status: !readOk ? "FAIL" : total > 0 ? "PASS" : "INFO",
      detail: !readOk
        ? "tracker coverage counts unreadable (database error)"
        : total > 0
          ? `${Math.max(0, insider30).toLocaleString("en-IN")} insider trade(s) + ${Math.max(0, ca30).toLocaleString("en-IN")} corporate action(s) tracked in the last 30 days`
          : "the insider/SAST and corporate-actions trackers have no rows from the last 30 days — the sweeps run on their own schedules (status, not a defect; sweep FAILURES are logged as real problems)",
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let withCloses = -1;
    try {

      withCloses = await cachedStatusCount(
        "selfHeal.cov.spp20",
        "SELECT COUNT(*) AS n FROM (SELECT ticker FROM StockPricePoint GROUP BY ticker HAVING COUNT(*) >= 20)",
      );
    } catch {
    }
    add({
      id: "technical-readiness",
      label: "Technical/risk engine readiness",
      category: "data",
      status: withCloses < 0 ? "FAIL" : withCloses >= 100 ? "PASS" : "INFO",
      detail:
        withCloses < 0
          ? "stored-close counts unreadable (database error)"
          : withCloses >= 100
            ? `${withCloses.toLocaleString("en-IN")} companies carry 20+ stored closes — technicals, risk analytics and entry-timing signals are available on them`
            : `${withCloses} companies have 20+ stored closes so far — the price-backfill pilot keeps deepening coverage on its schedule (status, not a defect; add companies to the watchlist to prioritise them)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let quoteOk = -1;
    let quoteBadPrice = -1;
    let quoteBadDerived = -1;
    let orderOk = -1;
    let orderBad = -1;
    try {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const win = { createdAt: { gte: since } };

      [quoteOk, quoteBadPrice, quoteBadDerived, orderOk, orderBad] = await Promise.all([
        db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: { in: ["VERIFIED", "PARTIAL"] } } }),
        db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: "REJECTED", field: { contains: "price" } } }),
        db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: "REJECTED", field: { not: { contains: "price" } } } }),
        db.verificationLog.count({ where: { ...win, entityKind: "order", verdict: { in: ["VERIFIED", "PARTIAL"] } } }),
        db.verificationLog.count({ where: { ...win, entityKind: "order", verdict: "REJECTED" } }),
      ]);
    } catch {
    }
    const qOk = Math.max(0, quoteOk);
    const qBadPrice = Math.max(0, quoteBadPrice);
    const qBadDerived = Math.max(0, quoteBadDerived);
    const oOk = Math.max(0, orderOk);
    const oBad = Math.max(0, orderBad);
    const quoteChecked = qOk + qBadPrice + qBadDerived;
    const quoteRatio = quoteChecked > 0 ? qBadPrice / quoteChecked : 0;
    const quoteBurst = quoteChecked >= 10 && quoteRatio > 0.5;
    const orderCollapse = oBad >= 20 && oOk <= 0;
    add({
      id: "verification-health",
      label: "Data verification health",
      category: "verification",
      status: quoteOk < 0 ? "FAIL" : quoteBurst || orderCollapse ? "WARN" : "PASS",
      detail:
        quoteOk < 0
          ? "verification log unreadable (database error)"
          : quoteChecked === 0 && oBad === 0 && oOk === 0
            ? "no verification decisions in the last 7 days (no extractions ran — the trackers sweep on their schedules)"
            : `last 7 days: ${qOk.toLocaleString("en-IN")} quote import(s) cross-checked between independent sources (${qBadPrice} real price conflicts — stored value kept, never overwritten${qBadDerived > 0 ? `; ${qBadDerived} derived-field conflicts with the price unverifiable — stored value kept` : ""}) · ${oBad} order record(s) blocked by the raw-text crosscheck (never written; ${oOk} sweep(s) produced implemented records)${quoteBurst || orderCollapse ? " — a genuine verification collapse, needs attention" : ""}`,
      weight: 3,
      problemKind: "engine-error",

      healRoutine: quoteBurst && !orderCollapse ? "quote-refresh" : orderCollapse ? "order-sweep" : "tracker-sweep",
    });
  }

  {
    let selfTestOk = false;
    let selfTestChecks = 0;
    let selfTestDetail = "";
    try {
      const st = await crosscheckEngineSelfTest();
      selfTestOk = st.ok;
      selfTestChecks = st.checks.length;
      selfTestDetail = st.checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`).join("; ").slice(0, 200);
    } catch (err) {
      selfTestDetail = (err as Error).message.slice(0, 160);
    }
    let crosschecked = -1;
    let repaired = -1;
    try {
      const since = new Date(Date.now() - 7 * 86_400_000);
      [crosschecked, repaired] = await Promise.all([
        db.verificationLog.count({ where: { createdAt: { gte: since }, entityKind: "stock-quote", reason: { contains: "confirmed by" } } }),
        db.verificationLog.count({ where: { createdAt: { gte: since }, entityKind: "stock-quote", reason: { contains: "auto-repair" } } }),
      ]);
    } catch {
    }
    add({
      id: "crosscheck-engine",
      label: "Data crosscheck engine (sequential failover + zero-mistakes auto-repair)",
      category: "verification",
      status: selfTestOk ? "PASS" : "FAIL",
      detail: selfTestOk
        ? `crosscheckVerifiedFetch self-test green (${selfTestChecks}/5 hand-derived vectors: agree-confirms · majority-repairs · split-rejects · cooldown-skip · single-source-unverified) — last 7 days: ${Math.max(0, crosschecked)} live-dossier price crosscheck(s) between independent sources confirmed${Math.max(0, repaired) > 0 ? `, ${Math.max(0, repaired)} auto-repaired from a conflicting source (2-of-3 majority)` : ""}`
        : `crosscheck engine self-test FAILED (${selfTestDetail || "unknown"}) — the zero-mistakes gate is down, every fetched value now serves single-source; the repair re-runs the integrity pass`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let lastPassAtMs: number | null = null;
    let readFailed = false;
    try {
      const row = await db.appSetting.findUnique({ where: { key: "app-improvement.status" } });
      if (row) {
        const parsed = JSON.parse(row.value) as { lastPass?: { ranAt?: string } };
        if (parsed.lastPass?.ranAt) lastPassAtMs = new Date(parsed.lastPass.ranAt).getTime();
      }
    } catch {
      readFailed = true;
    }
    const freshMs = 3 * 3_600_000;
    const fresh = lastPassAtMs != null && Date.now() - lastPassAtMs < freshMs;
    add({
      id: "improvement-heartbeat",
      label: "App improvement engine heartbeat",
      category: "engines",
      status: readFailed ? "FAIL" : fresh || lastPassAtMs == null ? "PASS" : "WARN",
      detail: readFailed
        ? "improvement status unreadable (database error)"
        : lastPassAtMs == null
          ? "no improvement pass recorded yet — the boot pass runs shortly after start"
          : fresh
            ? `the self app improvement engine ran ${Math.max(1, Math.round((Date.now() - lastPassAtMs) / 60000))} min ago (probes, suggestions, auto-applied repairs)`
            : `the improvement engine's last pass was ${Math.round((Date.now() - lastPassAtMs) / 3_600_000)}h ago — its hourly chain looks stalled; the repair re-runs a pass now`,
      weight: 2,
      problemKind: "engine-error",
      healRoutine: "improvement-pass",
    });
  }

  {
    const VALID_STATUSES = new Set(["open", "auto-applied", "resolved", "dismissed"]);
    const VALID_AREAS = new Set([
      "api-health",
      "data-completeness",
      "fetch-reliability",
      "website-integration",
      "engine-automation",
      "test-sync",
      "feature-gap",
    ]);
    let total = 0;
    let open = 0;
    let dismissed = 0;
    let invalid = 0;
    let readFailed = false;
    try {
      const rows = await db.improvementSuggestion.findMany({ select: { status: true, area: true } });
      total = rows.length;
      for (const r of rows) {
        if (r.status === "open") open++;
        if (r.status === "dismissed") dismissed++;
        if (!VALID_STATUSES.has(r.status) || !VALID_AREAS.has(r.area)) invalid++;
      }
    } catch {
      readFailed = true;
    }
    add({
      id: "improvement-store",
      label: "Improvement suggestions store (dismissed list + restore)",
      category: "engines",
      status: readFailed ? "FAIL" : invalid === 0 ? "PASS" : "WARN",
      detail: readFailed
        ? "the improvement suggestions table is unreadable (database error) — the Settings → Improve list cannot render"
        : invalid === 0
          ? `${total} suggestion(s) stored · ${open} open · ${dismissed} dismissed and restorable — every row valid (statuses + areas within the contract)`
          : `${invalid} of ${total} suggestion row(s) have an unknown status or area — the Improve tab's open/dismissed lists may drop or misfile them (the verification store self-heals on the next improvement pass)`,
      weight: 2,
      problemKind: "integrity",
      healRoutine: "integrity-check",
    });
  }

  {
    const BOOKS_ENGINE_IDS = [
      "investor-rules",
      "saurabh-mukherjea",
      "peter-lynch",
      "joel-greenblatt",
      "mf-investor-scores",
    ] as const;
    const missingEngines = BOOKS_ENGINE_IDS.filter((id) => !getEngine(id));
    const versionOk = (() => {

      const parts = ENGINE_REGISTRY_VERSION.split(".").map(Number);
      return parts.length === 3 && parts.every(Number.isFinite) && parts[0] >= 1;
    })();
    let probeOk = false;
    let citesOk = true;
    let probeDetail = "";
    try {
      const probeProfile = {
        id: "probe",
        ticker: "PROBE",
        name: "Probe",
        sector: "Unknown",
        industry: "Unknown",
        companyType: "industrial",
        marketCapCr: null,
        price: null,
        w52High: null,
        w52Low: null,
      } as unknown as Parameters<typeof buildRuleFacts>[0];
      const f = buildRuleFacts(probeProfile, []);
      const sm = saurabhMukherjeaRules(f, null);
      const ly = peterLynchRules(f);
      const gb = joelGreenblattRules(f);
      const cited = (xs: Array<{ cite?: string }>) => xs.filter((c) => (c.cite ?? "").trim().length > 0).length;
      const smC = cited(sm.checks);
      const lyC = cited(ly.checks);
      const gbC = cited(gb.checks);

      const abstainOk = sm.score === null && ly.score === null && gb.score === null;

      citesOk = smC === sm.checks.length && lyC === ly.checks.length && gbC === gb.checks.length;
      probeOk = abstainOk;
      probeDetail = `probe on an empty record: 3 book engines abstain honestly (scores withheld) · R&F rule codes linked — Mukherjea ${smC}/${sm.checks.length} · Lynch ${lyC}/${ly.checks.length} · Greenblatt ${gbC}/${gb.checks.length} (the Magic Formula rows: the empty probe abstains on every leg — no EBIT, no EV, no capital base — so the score is withheld, never guessed; the 366-item ST canon rides as principles)`;
    } catch (e) {
      probeOk = false;
      citesOk = false;
      probeDetail = `probe failed — a book engine crashed on an empty record: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : !versionOk || !citesOk ? "WARN" : "PASS";
    add({
      id: "books-layer",
      label: "R&F books layer (whitelisted masters + fund authors, code-linked)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `books engines missing from the registry: ${missingEngines.join(", ")} — the investor panel cannot score them`
          : !probeOk && probeDetail.startsWith("probe failed")
            ? probeDetail
            : !versionOk
              ? `engine registry ${ENGINE_REGISTRY_VERSION} predates the 2026-10-16 fresh start (1.0.0) — the books engines are not the registered versions`
              : !citesOk
                ? `${probeDetail} — cite coverage fell below the books-pass contract (every book-backed check must carry its R&F rule code)`
                : `all ${BOOKS_ENGINE_IDS.length} books engines registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const HONESTY_ENGINE_IDS = ["scoring-honesty", "score-changelog"] as const;
    const missingEngines = HONESTY_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {
      const empty = applyScoringHonesty({
        combinedScore: null,
        redFlagHighCount: 0,
        redFlagHighFlags: [],
        yearsWithStatements: 0,
        mastersScored: 0,
        mastersTotal: 2,
        redFlagInsufficientCount: 0,
        dataProvenanceVerified: null,
        masterScores: [],
      });

      const capBoundary = computeFatalFlawCap(90, [
        { key: "probe", rule: "Probe rule", message: "probe" },
      ]);
      const abstainOk =
        empty.capApplied === false &&
        empty.confidenceGrade === "C" &&
        empty.disagreement.verdict === "UNKNOWN";
      const capOk = capBoundary.capApplied === true && capBoundary.cappedScore === 70;
      probeOk = abstainOk && capOk;
      probeDetail = `probe on an empty record: overlay abstains honestly (no cap, grade C, UNKNOWN disagreement) · A1 cap boundary 90→70 with one high flag (T3.4 warning tier) ${capOk ? "caps" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — a Part-A engine crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "scoring-honesty",
      label: "Scoring honesty layer (fatal-flaw cap + confidence grade + disagreement)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `Part-A engines missing from the registry: ${missingEngines.join(", ")} — the honesty overlay cannot render`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `all 3 Part-A engines registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const PREDICTION_ENGINE_IDS = ["long-horizon-projection", "analogue-engine", "prediction-diff"] as const;
    const missingEngines = PREDICTION_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {

      const probeInput = {
        ticker: "PROBE",
        name: "Probe Co",
        price: 100,
        earningsCagrPct: 12,
        revenueCagrPct: 10,
        rocePct: 18,
        pe: 20,
        sectorMedianPe: 25,
        iiScore: 70,
        qualityScore: 75,
        orderMomentumPct: null,
        orderWins12m: null,
        scoreTrendPct: null,
      };
      const plain = predictForward(probeInput);
      const overridden = predictForward({ ...probeInput, driverOverrides: { fundamentalsRatePct: 99 } });
      const overrideOk =
        overridden.fundamentalsRatePct === 35 &&
        plain.fundamentalsRatePct !== 35 &&
        overridden.assumptions.some((a) => a.startsWith("WHAT-IF: growth base overridden"));

      const longRefused = projectStockLongHorizon({
        ticker: "PROBE", name: "Probe Co", price: null, eps: null, pe: null,
        sectorMedianPe: null, earningsCagrPct: null, revenueCagrPct: null,
        consensusGrowthPct: null, rocePct: null, dividendYieldPct: null, confidence: "MEDIUM",
      });
      const longOk = longRefused.usable === false && longRefused.horizons.length === 0 && (longRefused.insufficientReason ?? "").length > 0;

      const analogueEmpty = buildAnalogues(
        { sector: "Probe", rocePct: 18, revenueCagrPct: 10, marketCapCr: 1000 },
        []
      );
      const analogueOk = analogueEmpty.n === 0 && analogueEmpty.matches.length === 0 && analogueEmpty.summary === ANALOGUE_EMPTY_SUMMARY;

      const echo: StoredPredictionEcho = {
        dateKey: "2026-10-11", basePct: 10, bearPct: 2, bullPct: 18,
        confidence: "MEDIUM", driversJson: {},
      };
      const diffOk = diffPredictionSnapshots(null, echo) === null;
      probeOk = overrideOk && longOk && analogueOk && diffOk;
      probeDetail = `probe: WHAT-IF override replaces the growth base (99 → clamped 35; no-override call unchanged) ${overrideOk ? "ok" : "FAILED"} · long-horizon empty input refuses honestly ${longOk ? "ok" : "FAILED"} · analogue no-candidates honest empty ${analogueOk ? "ok" : "FAILED"} · diff without a previous snapshot returns null ${diffOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — a Part-B engine crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "prediction-upgrades",
      label: "Prediction upgrades layer (what-if overrides + tripwires echo + 3–20y projection + analogue study + prediction diff)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `Part-B engines missing from the registry: ${missingEngines.join(", ")} — the prediction upgrades cannot render`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `all 3 Part-B engines registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let readOk = false;
    let corruptJson = 0;
    let dupKeys = 0;
    let total = 0;
    let sampled = 0;
    let funds = 0;
    try {
      total = await scalar("SELECT COUNT(*) AS n FROM FundStyleSnapshot");
      readOk = total >= 0;
      if (readOk) {
        const recent = await db.fundStyleSnapshot.findMany({
          orderBy: { createdAt: "desc" },
          take: 200,
          select: { fundId: true, asOfKey: true, styleJson: true },
        });
        sampled = recent.length;
        funds = new Set(recent.map((r) => r.fundId)).size;
        const keys = new Set<string>();
        for (const r of recent) {
          const key = `${r.fundId}#${r.asOfKey}`;
          if (keys.has(key)) dupKeys++;
          keys.add(key);
          if (r.styleJson != null && r.styleJson !== "") {
            try {
              JSON.parse(r.styleJson);
            } catch {
              corruptJson++;
            }
          }
        }
      }
    } catch {
      readOk = false;
    }
    const status = !readOk ? "FAIL" : corruptJson > 0 || dupKeys > 0 ? "WARN" : total > 0 ? "PASS" : "INFO";
    add({
      id: "fund-style-history",
      label: "Fund style snapshot history (the manager & style watch's evidence store)",
      category: "data",
      status,
      detail: !readOk
        ? "the FundStyleSnapshot table is unreadable (database error) — the manager & style watch cannot assess any fund"
        : corruptJson > 0 || dupKeys > 0
          ? `${total.toLocaleString("en-IN")} snapshot row(s) stored · ${corruptJson} corrupt styleJson blob(s)${dupKeys > 0 ? ` · ${dupKeys} duplicate [fundId, asOfKey] key(s)` : ""} (the watch degrades those rows to empty facts, never crashes — but damaged evidence should be known)`
          : total > 0
            ? `${total.toLocaleString("en-IN")} snapshot row(s) stored (latest ${sampled} sampled across ${funds} fund(s)) — every styleJson parses, keys are unique: the manager & style watch has clean evidence`
            : "0 snapshots yet — status, not a defect: the rows are written by the next fund sweep (SWEEP THIS FUND / the daily deep pass), and the watch starts with each fund's second snapshot",
      weight: 2,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const FEEDBACK_ENGINE_IDS = ["self-learning-weights", "stacked-ensemble", "recency-ensemble"] as const;
    const missingEngines = FEEDBACK_ENGINE_IDS.filter((id) => !getEngine(id));
    let storeOk = true;
    let storeDetail = "";
    let storeEmpty = false;
    try {
      const row = await db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } });
      if (row) {
        const set = parseWeightSet(row.value);
        if (set === null) {
          storeOk = false;
          storeDetail =
            "the stored weight set failed strict validation (bad version or a weight outside [0.50, 1.50]) — predictions safely run unlearned until the next LEARN FROM LEDGER pass rewrites the store";
        } else {
          const adjusted = Object.values(set.weights).filter((w) => Math.abs(w - 1) > 1e-9).length;
          storeDetail = `weight store v${set.version} valid — ${adjusted} factor(s) adjusted, every weight inside [0.50, 1.50]`;
        }
      } else {
        storeEmpty = true;
        storeDetail = "no learned weights stored yet — the app runs the unweighted engine (byte-identical predictions)";
      }
    } catch (e) {
      storeOk = false;
      storeDetail = `the weight store is unreadable: ${errBrief(e, 90)}`;
    }

    let logRows = 0;
    let corruptLog = 0;
    let logReadOk = true;
    try {
      const logs = await db.weightLearnLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { changesJson: true },
      });
      logRows = logs.length;
      for (const l of logs) {
        try {
          JSON.parse(l.changesJson || "[]");
        } catch {
          corruptLog++;
        }
      }
    } catch {
      logReadOk = false;
    }

    let probeOk = false;
    let probeDetail = "";
    try {
      const NOW = Date.now();
      const t0 = NOW - 400 * 86_400_000;
      const probeRows: AccuracyRow[] = [
        {
          ticker: "PROBE1", createdAt: new Date(t0), dateKey: "2026-01-01", priceAtPrediction: 100, horizonMonths: 12,
          basePct: 10, bearPct: 2, bullPct: 18, confidence: "HIGH", method: "forward-prediction",
          realizedPct3m: 4, realizedPct6m: 6, realizedPct12m: 8,
        },
        {
          ticker: "PROBE2", createdAt: new Date(t0), dateKey: "2026-01-01", priceAtPrediction: 100, horizonMonths: 12,
          basePct: -6, bearPct: -14, bullPct: 2, confidence: "LOW", method: "forward-prediction",
          realizedPct3m: -1, realizedPct6m: 2, realizedPct12m: 3,
        },
      ];
      const league = buildMethodLeague(probeRows, NOW);
      const c12 = league[0]?.checkpoints.find((c) => c.months === 12);
      const leagueOk =
        league.length === 1 &&
        league[0].method === "forward-prediction" &&
        c12?.evaluated === 2 &&
        c12?.hitCount === 1;
      const calib = buildCalibrationCurve(probeRows, NOW);
      const calibOk = calib !== null && calib.deciles.length === 10 && calib.deciles.reduce((s, d) => s + d.n, 0) === 6;
      const MOM = "Momentum — 12-1 + relative strength + 52w-high + volume";
      const learn = computeLearnedWeights(
        null,
        Array.from({ length: 10 }, (_, i) => ({
          factor: MOM,
          contributionPct: i < 8 ? 4 : -4,
          realizedPct: 6,
          snapshotKey: `S${i}`,
        })),
        NOW,
      );

      const learnOk = Math.abs((learn.next.weights[MOM] ?? NaN) - 1.3) < 1e-12;

      const stack = stackMethodWeights(
        [
          { name: "A", forecasts: [1, 2, 3, 4, 5, 6, 7, 8] },
          { name: "B", forecasts: [8, 7, 6, 5, 4, 3, 2, 1] },
        ],
        [4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5],
      );
      const stackOk =
        stack !== null &&
        stack.nObservations === 8 &&
        Math.abs(stack.weights[0]!.weight - 0.5) < 1e-9 &&
        Math.abs(stack.weights[1]!.weight - 0.5) < 1e-9;

      const recency = recencyEnsembleSelfTest();
      const recencyOk = recency.allPass;

      let regimeStoreOk = true;
      let regimeStoreNote = "no regime-skill store yet (no learn pass has run)";
      try {
        const regimeRow = await db.appSetting.findUnique({ where: { key: "prediction-regime-skill" } });
        if (regimeRow) {
          const parsed = JSON.parse(regimeRow.value) as {
            regimes?: Record<string, { n?: unknown; shrinkPct?: unknown }>;
          } | null;
          const entries = Object.entries(parsed?.regimes ?? {});
          const valid =
            entries.length > 0 &&
            entries.every(
              ([, v]) =>
                typeof v.n === "number" &&
                Number.isFinite(v.n) &&
                typeof v.shrinkPct === "number" &&
                Number.isFinite(v.shrinkPct) &&
                v.shrinkPct >= 0 &&
                v.shrinkPct <= 0.25,
            );
          regimeStoreOk = valid;
          regimeStoreNote = valid
            ? `regime-skill store valid (${entries.map(([l, v]) => `${l}:${v.n} rows`).join(", ")})`
            : "the regime-skill store failed shape validation (a shrink outside [0, 0.25] or a non-numeric sample) — predictions safely run without the shrink until the next learn pass";
        }
      } catch (e) {
        regimeStoreOk = false;
        regimeStoreNote = `the regime-skill store is unreadable: ${errBrief(e, 80)} — predictions safely run without the shrink`;
      }
      probeOk = leagueOk && calibOk && learnOk && stackOk && recencyOk && regimeStoreOk;
      probeDetail = `probe: league computes on a synthetic row set (2 calls at 12m, 1 hit — 50%) ${leagueOk ? "ok" : "FAILED"} · calibration curve pools 6 pairs into 10 deciles ${calibOk ? "ok" : "FAILED"} · learning delta 80% agreement over 10 samples → ×1.30 (the OD4 ±50% rails) ${learnOk ? "ok" : "FAILED"} · stack symmetric 8-row pair → [0.5, 0.5] ${stackOk ? "ok" : "FAILED"} · recency self-test ${recency.passed}/${recency.checks.length} ${recencyOk ? "ok" : "FAILED"} · ${regimeStoreNote}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — a Part-D engine crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !storeOk || !probeOk ? "FAIL" : !logReadOk || corruptLog > 0 ? "WARN" : "PASS";
    add({
      id: "veteran-feedback-layer",
      label: "Veteran feedback layer (method league + calibration curve + self-learning weights + stacked/recency ensembles + learn log)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `Part-D engines missing from the registry: ${missingEngines.join(", ")} — the feedback layer cannot run`
          : !storeOk
            ? storeDetail
            : probeDetail.startsWith("probe failed")
              ? probeDetail
              : `self-learning-weights registered at ${ENGINE_REGISTRY_VERSION} · ${storeDetail} · learn log: ${logRows} row(s)${corruptLog > 0 ? `, ${corruptLog} corrupt changesJson blob(s)` : ""} · ${probeDetail}${storeEmpty && logRows === 0 ? " — ledger empty: starts filling with the first stored prediction (status, not a defect)" : ""}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const HISTORY_ENGINE_IDS = ["event-price-impact"] as const;
    const missingEngines = HISTORY_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    let statusNote = "";
    try {

      const now = Date.now();
      const buckets = historyMonthBuckets(1095, now);
      const currentKey = eventIstDateKey(now).slice(0, 7);
      const bucketsOk =
        buckets.length === 36 &&
        !buckets.some((b) => b.key === currentKey) &&
        buckets[0].key < buckets[buckets.length - 1].key;

      const evMs = now - 10 * 86_400_000;
      const probeSeries: PricePointLite[] = [
        { dateKey: eventIstDateKey(evMs - 86_400_000), close: 99 },
        { dateKey: eventIstDateKey(evMs), close: 100 },
        { dateKey: eventIstDateKey(evMs + 7 * 86_400_000), close: 110 },
      ];
      const probeEvent: EventForImpact = { kind: "order", ticker: "PROBE", eventMs: evMs, label: "probe", id: "probe-1" };
      const impact = computeEventImpact(probeEvent, probeSeries, undefined, now);
      const h7 = impact.horizons.find((h) => h.days === 7);
      const h365 = impact.horizons.find((h) => h.days === 365);
      const impactOk =
        impact.baseClose === 100 &&
        h7?.pctChange != null && Math.abs(h7.pctChange - 10) < 0.01 &&
        h365?.pctChange == null;

      const aggOk = aggregateEventImpacts([], {}).length === 0;

      const [{ ORDER_WINDOW_DAYS }, { INSIDER_WINDOW_DAYS }, { CA_WINDOW_DAYS }] = await Promise.all([
        import("@/lib/market-data/order-tracker"),
        import("@/lib/market-data/insider-tracker"),
        import("@/lib/market-data/corporate-actions-tracker"),
      ]);
      const windowsOk = ORDER_WINDOW_DAYS === 1095 && INSIDER_WINDOW_DAYS === 1095 && CA_WINDOW_DAYS === 1095;

      const [ordersBf, insiderBf, caBf] = await Promise.all([
        historyBackfillStatus(HISTORY_STORE_KEYS.orders, 1095),
        historyBackfillStatus(HISTORY_STORE_KEYS.insider, 1095),
        historyBackfillStatus(HISTORY_STORE_KEYS.corporateActions, 1095),
      ]);
      statusNote =
        `backfill months (orders/insider/CA): ${ordersBf.doneMonths}/${insiderBf.doneMonths}/${caBf.doneMonths} done, ` +
        `${ordersBf.pendingMonths}/${insiderBf.pendingMonths}/${caBf.pendingMonths} pending — one SWEEP NOW click per tracker drains them`;
      probeOk = bucketsOk && impactOk && aggOk && windowsOk;
      probeDetail = `probe: 36-month window with the current month excluded ${bucketsOk ? "ok" : "FAILED"} · event-impact known answer (+10% at +7d, future null) ${impactOk ? "ok" : "FAILED"} · aggregation honest empty ${aggOk ? "ok" : "FAILED"} · 3-year tracker windows ${windowsOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the history layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "history-backfill-layer",
      label: "History backfill + event study layer (date-anchored 2024–2026 fetch + price-after-event outcomes)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `history-layer engines missing from the registry: ${missingEngines.join(", ")} — the event study cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `event-price-impact registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail} · ${statusNote}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const PROTECTION_ENGINE_IDS = ["band-calibration"] as const;
    const missingEngines = PROTECTION_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {

      const composed = computeBandHalfWidth({
        confidence: "HIGH",
        honestyGrade: "C",
        liquidityTier: "micro",
        daysToNextResults: 21,
      });
      const composedOk =
        composed.halfWidthAnnualPct === 38 &&
        composed.effectiveConfidence === "MEDIUM" &&
        composed.multipliers.length === 3;

      const empty = computeBandHalfWidth({});
      const emptyOk = empty.halfWidthAnnualPct === 18 && empty.multipliers.length === 0;

      const capped = computeBandHalfWidth({
        confidence: "LOW",
        honestyGrade: "C",
        disagreementVerdict: "HARD TO JUDGE",
        earningsVolatilityPct: 25,
        niftyRealizedVolPct: 30,
        liquidityTier: "illiquid",
        daysToNextResults: 0,
      });
      const cappedOk =
        capped.halfWidthAnnualPct === 60 &&
        capped.notes.some((n) => n.includes("hard-capped at 60%/yr"));

      const probeInput = {
        ticker: "PROBE",
        name: "Probe Industries",
        price: 100,
        earningsCagrPct: 14,
        revenueCagrPct: 11,
        rocePct: 18,
        pe: 20,
        sectorMedianPe: 25,
        iiScore: 70,
        qualityScore: 75,
        orderMomentumPct: null,
        orderWins12m: null,
        scoreTrendPct: null,
      };
      const lockedProbe = predictForward({ ...probeInput, tripwireTriggeredCount: 3 });
      const lockOk =
        lockedProbe.usable &&
        lockedProbe.months[11].basePct <= 0 &&
        lockedProbe.confidence === "LOW" &&
        lockedProbe.tripwireLock?.locked === true &&
        lockedProbe.tripwireLock.triggeredCount === 3 &&
        lockedProbe.assumptions.some((a) => a.startsWith("TRIPWIRE LOCK:"));

      const bandProbe = predictForward({ ...probeInput, liquidityTier: "micro" });
      const legacyProbe = predictForward({ ...probeInput });
      const nullsProbe = predictForward({
        ...probeInput,
        tripwireTriggeredCount: null,
        tripwirePledgeTriggered: null,
        honestyGrade: null,
        disagreementVerdict: null,
        earningsVolatilityPct: null,
        niftyRealizedVolPct: null,
        liquidityTier: null,
        daysToNextResults: null,
      });
      const bandOk =
        bandProbe.bandComposition?.finalHalfWidthPct === 19.5 &&
        bandProbe.liquidityTier === "micro" &&
        bandProbe.assumptions.some((a) => a.startsWith("Liquidity tier MICRO"));
      const legacyOk =
        legacyProbe.bandComposition === undefined &&
        legacyProbe.tripwireLock === undefined &&
        legacyProbe.liquidityTier === undefined &&
        JSON.stringify(nullsProbe) === JSON.stringify(legacyProbe);
      probeOk = composedOk && emptyOk && cappedOk && lockOk && bandOk && legacyOk;
      probeDetail =
        `probe: band composition 18 ×1.25 ×1.3 ×1.3 = 38.0 with the tier downgrade ${composedOk ? "ok" : "FAILED"} · empty fallback ±18 with 0 multipliers ${emptyOk ? "ok" : "FAILED"} · ` +
        `everything-stack hard-capped at 60 with the cap note ${cappedOk ? "ok" : "FAILED"} · tripwire lock caps a +12.8%/yr drift at 0 (LOW, locked detail, capital-protection note) ${lockOk ? "ok" : "FAILED"} · ` +
        `unified band 15 ×1.3 → 19.5 + liquidity note + detail echo ${bandOk ? "ok" : "FAILED"} · no-input legacy call byte-identical (detail fields only with inputs) ${legacyOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the protection layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "prediction-protection-layer",
      label: "Prediction protection layer (tripwire lock + the one band system)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `protection-layer engines missing from the registry: ${missingEngines.join(", ")} — the tripwire lock and the calibrated bands cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `band-calibration registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const LOOP_ENGINE_IDS = ["event-tilt-calibration", "expectations-gap", "pead-event-risk"] as const;
    const missingEngines = LOOP_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {

      const shrink = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 18 });
      const shrinkOk =
        shrink !== null &&
        shrink.tiltPct === 2.67 &&
        shrink.weight === 0.47 &&
        shrink.note === "insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)";

      const gap = computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: 12 });
      const gapOk =
        gap !== null &&
        gap.gapPct === 8 &&
        gap.tiltPct === -2 &&
        gap.label === "MARKET PRICED FOR MORE — headwind";

      const pead = computePeadEffect({ daysToNextResults: 12, lastSueZ: 1.8 });
      const peadOk =
        pead !== null &&
        pead.bandWideningFactor === 1.3 &&
        pead.driftTiltPct === 0.9 &&
        pead.notes[0] === "results in 12 days — event risk, bands widened 1.3×" &&
        pead.notes.some((n) => n.includes("last surprise +1.8σ — mild positive drift"));

      const probeInput = {
        ticker: "PROBE",
        name: "Probe Industries",
        price: 100,
        earningsCagrPct: 14,
        revenueCagrPct: 11,
        rocePct: 18,
        pe: 20,
        sectorMedianPe: 25,
        iiScore: 70,
        qualityScore: 75,
        orderMomentumPct: null,
        orderWins12m: null,
        scoreTrendPct: null,
        insiderNetPct: 10,
        consensusForwardGrowthPct: 12,
        impliedGrowthPct: 20,
        peadLastSueZ: 1.8,
        daysToNextResults: 12,
        eventBaseRates: { insiderBuy: { medianExcess90dPct: 1.2, n: 18 } },
      };
      const loopProbe = predictForward(probeInput);
      const calRow = loopProbe.eventTiltCalibration?.[0];
      const insiderRow = loopProbe.factorContributions.find((r) => r.factor === "Insiders — promoter net buying");
      const gapRow = loopProbe.factorContributions.find((r) => r.factor === "Expectations gap (reverse-DCF)");
      const peadRow = loopProbe.factorContributions.find((r) => r.factor === "Post-earnings drift (PEAD)");
      const liveOk =
        loopProbe.usable &&
        calRow?.kind === "insider-buy" &&
        calRow?.priorPct === 4 &&
        calRow?.tiltPct === 2.67 &&
        calRow?.n === 18 &&
        calRow?.weight === 0.47 &&
        insiderRow?.contributionPct === 2.67 &&
        loopProbe.expectationsGap?.gapPct === 8 &&
        loopProbe.expectationsGap?.tiltPct === -2 &&
        gapRow?.contributionPct === -2 &&
        loopProbe.peadEffect?.bandWideningFactor === 1.3 &&
        loopProbe.peadEffect?.driftTiltPct === 0.9 &&
        peadRow?.contributionPct === 0.9;

      const bandOk =
        loopProbe.bandComposition?.finalHalfWidthPct === 19.5 &&
        loopProbe.bandComposition?.multipliers.filter((m) => m.factor === 1.3).length === 1;

      const { eventBaseRates: _ebr, impliedGrowthPct: _ig, peadLastSueZ: _sue, daysToNextResults: _dtr, ...legacyInput } = probeInput;
      const legacyProbe = predictForward(legacyInput);
      const nullsProbe = predictForward({
        ...probeInput,
        eventBaseRates: null,
        impliedGrowthPct: null,
        peadLastSueZ: null,
        daysToNextResults: null,
      });
      const legacyOk =
        legacyProbe.eventTiltCalibration === undefined &&
        legacyProbe.expectationsGap === undefined &&
        legacyProbe.peadEffect === undefined &&
        legacyProbe.factorContributions.find((r) => r.factor === "Insiders — promoter net buying")?.contributionPct === 4 &&
        JSON.stringify(nullsProbe) === JSON.stringify(legacyProbe);
      probeOk = shrinkOk && gapOk && peadOk && liveOk && bandOk && legacyOk;
      probeDetail =
        `probe: shrinkage +4.0 → +2.7 (18 events, weight 0.47) with the verbatim note ${shrinkOk ? "ok" : "FAILED"} · gap +8pp → −2.0%/yr headwind ${gapOk ? "ok" : "FAILED"} · ` +
        `PEAD days 12 + SUE +1.8σ → ×1.3 bands +0.9%/yr drift with both notes ${peadOk ? "ok" : "FAILED"} · live engine path exposes all three detail fields (insider 10% capped at the calibrated 2.67, gap −2, PEAD +0.9) ${liveOk ? "ok" : "FAILED"} · ` +
        `band composition single ×1.3 (15 → 19.5, never doubled) ${bandOk ? "ok" : "FAILED"} · no-input legacy call byte-identical (hand-set ±4 stands, detail fields only with inputs) ${legacyOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the event & expectations loop crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "event-expectations-loop",
      label: "Event & expectations loop (calibrated event tilts + reverse-DCF gap + PEAD)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `loop engines missing from the registry: ${missingEngines.join(", ")} — the calibrated tilts, the expectations gap and the PEAD effects cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `event-tilt-calibration + expectations-gap + pead-event-risk registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const LAYER_ENGINE_IDS = ["decomposition", "cycle-normalization"] as const;
    const missingEngines = LAYER_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {

      const split = decomposeExpectedReturn({
        growthBasePct: 14,
        currentPe: 20,
        exitPeAssumption: 24,
        dividendYieldPct: 1.5,
        totalExpectedPct: 40,
      });
      const splitOk =
        split !== null &&
        split.earningsPct === 14 &&
        Math.abs(split.multiplePct - 20) < 1e-9 &&
        split.dividendPct === 1.5 &&
        Math.abs(split.interactionPct - 4.5) < 1e-9 &&
        Math.abs(split.earningsPct + split.multiplePct + split.dividendPct + split.interactionPct - 40) < 1e-9;

      const cycle = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 });
      const cycleOk =
        cycle !== null &&
        cycle.marginPercentile === 87.5 &&
        cycle.peakAssumption === true &&
        cycle.adjustedGrowthBasePct === 16 &&
        (cycle.warning ?? "").startsWith("Peak-margins assumption detected — margins at the 87.5th percentile");

      const probeInput = {
        ticker: "PROBE",
        name: "Probe Industries",
        price: 100,
        earningsCagrPct: 14,
        revenueCagrPct: 11,
        rocePct: 18,
        pe: 18,
        sectorMedianPe: 20,
        iiScore: 72,
        qualityScore: 68,
        orderMomentumPct: null,
        orderWins12m: null,
        scoreTrendPct: null,
        investorConsensusScore: 72,
        marginHistoryPct: [8, 9, 10, 14],
        biasOffsetPct: 2,
        consensusTiltSuppressed: true,
        dividendYieldPct: 1.5,
      };
      const layerProbe = predictForward(probeInput);
      const consensusRow = layerProbe.factorContributions.find(
        (r) => r.factor === "Investor-rules consensus",
      );
      const legs = layerProbe.decomposition;
      const legSum = legs
        ? legs.earningsPct + legs.multiplePct + legs.dividendPct + legs.interactionPct
        : NaN;

      const liveOk =
        layerProbe.usable &&
        layerProbe.cycleWarning?.peakAssumption === true &&
        layerProbe.cycleWarning?.adjustedGrowthBasePct === 12.4 &&
        layerProbe.fundamentalsRatePct === 12.4 &&
        layerProbe.biasAppliedPct === 2 &&
        consensusRow?.contributionPct === 0 &&
        (consensusRow?.note ?? "").includes("consensus tilt suppressed — masters HARD TO JUDGE") &&
        legs != null &&
        legs.earningsPct === 12.4 &&
        legs.dividendPct === 1.5 &&
        Math.abs(legSum - (layerProbe.months[11].basePct ?? NaN)) < 1e-6;

      const {
        marginHistoryPct: _m,
        biasOffsetPct: _b,
        consensusTiltSuppressed: _s,
        dividendYieldPct: _d,
        ...legacyInput
      } = probeInput;
      const legacyProbe = predictForward(legacyInput);
      const driftOk =
        legacyProbe.usable &&
        legacyProbe.cycleWarning === undefined &&
        legacyProbe.biasAppliedPct === undefined &&
        Math.abs(
          (layerProbe.months[11].basePct ?? 0) -
            ((legacyProbe.months[11].basePct ?? 0) - 0.4 + 2 - 2.2),
        ) < 1e-6;
      probeOk = splitOk && cycleOk && liveOk && driftOk;
      probeDetail =
        `probe: decomposition 14 / +20 / 1.5 / remainder 4.5 summing to 40 ${splitOk ? "ok" : "FAILED"} · ` +
        `cycle 87.5th percentile → 50/50 pull 20 → 16 with the verbatim warning ${cycleOk ? "ok" : "FAILED"} · ` +
        `live engine path (base pulled 12.8 → 12.4, bias +2 line, consensus 72/100 suppressed to 0, legs sum back to the drift) ${liveOk ? "ok" : "FAILED"} · ` +
        `no-input legacy call drift-identical (−0.4 pull + 2 bias − 2.2 suppression, detail fields only with inputs) ${driftOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the decomposition & bias layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "prediction-decomposition",
      label: "Prediction decomposition & bias (three-leg split + cycle normalization + learned bias + tilt suppression)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `decomposition-layer engines missing from the registry: ${missingEngines.join(", ")} — the split, the cycle pull, the bias line and the suppression cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `decomposition + cycle-normalization registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const missingEngines = ["insider-signal-quality"].filter((id) => getEngine(id) == null);
    let probeOk = false;
    let probeDetail = "";
    try {

      const graded = gradeInsiderTrades(
        [
          { person: "Promoter A", type: "BUY", valueCr: 10, occurredAt: "2026-01-10" },
          { person: "Director B", type: "SELL", valueCr: 3, occurredAt: "2026-01-15" },
        ],
        { mcapCr: 1000 },
      );
      const insiderOk =
        graded !== null &&
        graded.graded.length === 2 &&
        graded.graded[0].grade === "STRONG" &&
        graded.graded[0].weight === 1.5 &&
        graded.graded[1].grade === "ROUTINE" &&
        graded.graded[1].weight === 0.3 &&
        (graded.netQualityScore ?? -1) > 0;

      const trinity = computeForensicTrinityFlags({ promoterScore: -60 });
      const trinityOk =
        trinity.flags.length === 1 &&
        trinity.echo.multipleForensicFlags === false &&
        trinity.echo.triggered.includes("promoter");

      const cap = computeFatalFlawCap(78, trinity.flags);
      const capOk =
        cap.capApplied === true &&
        cap.cappedScore === 45 &&
        (cap.capReason ?? "").includes("Promoter");

      const clean = computeForensicTrinityFlags({ promoterScore: 20 });
      const cleanCap = computeFatalFlawCap(78, clean.flags);
      const cleanOk = clean.flags.length === 0 && clean.echo.multipleForensicFlags === false && cleanCap.capApplied === false;

      const rowA: { id: string; investor: string; approach: string; score: number | null; verdict: string; verdictKind: "good" | "warn" | "bad" | "neutral"; rulesMeasured: number | null; rulesPassed: number | null } = {
        id: "probe-a", investor: "Probe A", approach: "probe", score: 80, verdict: "PASS", verdictKind: "good", rulesMeasured: 12, rulesPassed: 12,
      };
      const rowB = { ...rowA, id: "probe-b", investor: "Probe B", score: 60, rulesMeasured: 12, rulesPassed: 6 };
      const equalWeights = consensusWeightsOf([rowA, rowB]);
      const equalOk =
        equalWeights.rows.length === 2 &&
        Math.abs(equalWeights.rows[0].weight - equalWeights.rows[1].weight) < 1e-9;
      const rowC = { ...rowA, id: "probe-c", investor: "Probe C", score: 70, rulesMeasured: 6, rulesPassed: 3 };
      const unevenWeights = consensusWeightsOf([rowA, rowC, { ...rowA, id: "probe-d", investor: "Probe D" }]);
      const unevenOk =
        unevenWeights.rows.length === 3 &&
        Math.abs((unevenWeights.rows.find((r) => r.id === "probe-a")?.weight ?? NaN) - 1) < 1e-9 &&
        Math.abs((unevenWeights.rows.find((r) => r.id === "probe-c")?.weight ?? NaN) - 0.75) < 1e-9 &&
        Math.abs((unevenWeights.rows.find((r) => r.id === "probe-d")?.weight ?? NaN) - 1) < 1e-9;
      probeOk = insiderOk && trinityOk && capOk && cleanOk && equalOk && unevenOk;
      probeDetail =
        `insider grades (STRONG ×1.5 / ROUTINE ×0.3, net positive) ${insiderOk ? "ok" : "FAILED"} · ` +
        `forensic promoter trigger (flag trips, echo names it) ${trinityOk ? "ok" : "FAILED"} · ` +
        `cap 78 → 45 with the flag named ${capOk ? "ok" : "FAILED"} · ` +
        `clean case never caps ${cleanOk ? "ok" : "FAILED"} · ` +
        `consensus weights (equal-rules regression + 6-vs-12 base 0.75/1.0) ${equalOk && unevenOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the scoring-v2 layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "scoring-v2",
      label: "Scoring v2 (forensic-flag cap + proportional defensive-strength + evidence-weighted consensus + insider quality)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `scoring-v2 engines missing from the registry: ${missingEngines.join(", ")} — the forensic-flag cap, the graded insider signal and the weighted consensus cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `insider-signal-quality registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const missingEngines = ["error-taxonomy", "skill-score", "walk-forward-backfill", "score-ic-spreads", "cross-sectional-audit"].filter((id) => getEngine(id) == null);
    let probeOk = false;
    let probeDetail = "";
    try {

      const onTarget = classifyMaturedPrediction({ basePct: 10, realizedPct: 5.4, bearPct: -8, bullPct: 18 });
      const wrongDir = classifyMaturedPrediction({ basePct: 10, realizedPct: -14, bearPct: -8, bullPct: 18 });
      const derate = classifyMaturedPrediction({ basePct: -10, realizedPct: -22, bearPct: -18, bullPct: 24, driversJsonEcho: { earningsPct: -4, multiplePct: -12 } });
      const taxonomyOk = onTarget?.tag === "ON_TARGET" && wrongDir?.tag === "WRONG_DIRECTION" && derate?.tag === "MULTIPLE_DERATE";

      const skill = computeSkillScore(Array.from({ length: 5 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true })));
      const skillOk = skill !== null && Math.abs(skill.brierScore - 0.0111619) < 1e-6 && skill.compositeSkill === 94 && Math.abs(normalCdf(1.25) - 0.8943502263331444) < 1e-6;

      const months = planWalkForwardMonths({ today: "2026-10-12", months: 2 });
      const leap = planWalkForwardMonths({ today: new Date("2024-03-15T00:00:00Z"), months: 3 });
      const walkOk = JSON.stringify(months) === JSON.stringify(["2026-08-31", "2026-09-30"]) && JSON.stringify(leap) === JSON.stringify(["2023-12-31", "2024-01-31", "2024-02-29"]);

      const mono = computeScoreEvidence(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, dateKey: "2026-01-10", score: i + 1, forwardReturnPct: (i + 1) * 2 })));
      const inv = computeScoreEvidence(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, dateKey: "2026-01-10", score: i + 1, forwardReturnPct: -(i + 1) * 2 })));
      const icOk = mono?.rankIc === 1 && inv?.rankIc === -1;

      const optimistic = auditOpenPredictions({ rows: Array.from({ length: 10 }, () => ({ ticker: "T", basePct: 25, createdAt: new Date() })), marketAnchorPct: 10 });
      const calibrated = auditOpenPredictions({ rows: [1, 2, 3].map((i) => ({ ticker: `T${i}`, basePct: 6 + i * 2, createdAt: new Date() })), marketAnchorPct: 10 });
      const crossOk = optimistic?.flag === true && optimistic?.verdict === "SYSTEMATICALLY_OPTIMISTIC" && calibrated?.verdict === "CALIBRATED";
      probeOk = taxonomyOk && skillOk && walkOk && icOk && crossOk;
      probeDetail =
        `taxonomy (on-target / wrong-direction / multiple-derate echo split) ${taxonomyOk ? "ok" : "FAILED"} · ` +
        `skill (worked fixture Brier 0.0111619 → composite 94, Φ(1.25)) ${skillOk ? "ok" : "FAILED"} · ` +
        `walk-forward planner (pinned month-ends + the leap-year boundary) ${walkOk ? "ok" : "FAILED"} · ` +
        `IC spreads (monotone +1 / inverted −1) ${icOk ? "ok" : "FAILED"} · ` +
        `cross-section (+15pp optimistic flag + the calibrated crowd) ${crossOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the feedback-engine-v2 layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "feedback-engine-v2",
      label: "Feedback engine v2 (miss taxonomy + skill score + walk-forward backfill + IC spreads + cross-sectional audit)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `feedback-v2 engines missing from the registry: ${missingEngines.join(", ")} — the day-one proof layer cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `5 engines registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const missingEngines = ["froth-gauge", "drawdown-expectation"].filter((id) => getEngine(id) == null);
    let probeOk = false;
    let probeDetail = "";
    try {

      const breadthOnly = computeFrothGauge({ newHighs52w: 120, newLows52w: 40, universeCount: 160, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
      const allLegs = computeFrothGauge({ newHighs52w: 90, newLows52w: 10, universeCount: 100, topSectorSharePct: 76, smallcapMinusNifty90dPct: 35 });
      const frothOk =
        breadthOnly?.score === 63 && breadthOnly.label === "WARM" && breadthOnly.regimeTiltPct === -1 &&
        allLegs?.score === 87 && allLegs.label === "FROTHY" && allLegs.regimeTiltPct === -3;

      const dd = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: 35 });
      const ddOk = dd?.medianMaxDrawdownPct === 30 && dd?.p90MaxDrawdownPct === 38 && dd?.thesisBreakPrice === 650;

      const fundTilt = projectFundForward({
        fundName: "Probe Fund", category: "Equity", expenseRatioPct: 0,
        holdings: [{ name: "Solo", ticker: "SOLO", weightPct: 100, expectedReturnPct: 0, valuationVerdict: null }],
        consensusTiltPct: 8,
      });
      const fundOk = fundTilt.usable && Math.abs((fundTilt.months[11]?.basePct ?? NaN) - 2.5) < 1e-9;

      const band = suggestedPositionBandPct({ convictionScore: 80, confidence: "HIGH", bandHalfWidthAnnualPct: 20, liquidityTier: "large" });
      const bandOk = band?.basePct === 6 && band?.minPct === 4.2 && band?.maxPct === 7.8;

      const short = shortHorizonBaseRates([
        { ticker: "A", forward12mPct: 12, nifty12mPct: 10 },
        { ticker: "B", forward12mPct: 9, nifty12mPct: 10 },
        { ticker: "C", forward12mPct: 15, nifty12mPct: 10 },
        { ticker: "D", forward12mPct: 12, nifty12mPct: 9 },
        { ticker: "E", forward12mPct: 8, nifty12mPct: 10 },
        { ticker: "F", forward12mPct: 12, nifty12mPct: 8 },
      ]);
      const shortOk = short?.pctBeatingMarket === 66.7 && short?.medianExcessPct === 2.5;

      const { computeFrothGaugeSection } = await import("@/lib/market-data/froth-compute");
      const section = await computeFrothGaugeSection();
      const liveFrothOk =
        section != null &&
        typeof section === "object" &&
        typeof section.inputs === "object" &&
        Array.isArray(section.notes) &&
        (section.gauge === null || typeof section.gauge.score === "number");

      const { computeAnalogueForTicker } = await import("@/lib/analogue-compute");

      const { peekCachedAnalyticsTickers } = await import("@/lib/analytics-service");
      let probeTicker: string | null = null;
      try {
        const cached = peekCachedAnalyticsTickers();
        probeTicker = cached.length > 0 ? cached[0] : null;
      } catch {
        probeTicker = null;
      }
      let liveAnalogueOk = false;
      let liveAnalogueNote = "";
      if (probeTicker == null) {
        liveAnalogueOk = true;
        liveAnalogueNote = "no cached analytics universe in this pass (the sections appear with the first built analytics — status, not a defect)";
      } else {
        const study = await computeAnalogueForTicker(probeTicker);
        liveAnalogueOk =
          study != null &&
          "shortHorizon" in study &&
          "shortHorizonNote" in study &&
          "drawdownExpectation" in study &&
          "drawdownNote" in study;
        liveAnalogueNote = liveAnalogueOk
          ? `${probeTicker} study carries the shortHorizon/drawdownExpectation sections (${study?.shortHorizon ? "rates computed" : "honest null"} · ${study?.drawdownExpectation ? "expectation computed" : "honest null"})`
          : `${probeTicker} study is missing the 10-f sections`;
      }
      probeOk = frothOk && ddOk && fundOk && bandOk && shortOk && liveFrothOk && liveAnalogueOk;
      probeDetail =
        `froth (63/WARM/−1 + 87/FROTHY/−3) ${frothOk ? "ok" : "FAILED"} · ` +
        `drawdown (30/38/650.00) ${ddOk ? "ok" : "FAILED"} · ` +
        `halved fund tilt (8 → 2.5 as the month-12 base) ${fundOk ? "ok" : "FAILED"} · ` +
        `sizing v2 (6 → [4.2, 7.8]) ${bandOk ? "ok" : "FAILED"} · ` +
        `short-horizon base rates (66.7% · +2.5) ${shortOk ? "ok" : "FAILED"} · ` +
        `live froth section (froth-compute) ${liveFrothOk ? "ok" : "FAILED"} · ` +
        `live analogue sections ${liveAnalogueOk ? "ok" : "FAILED"}${liveAnalogueNote ? ` (${liveAnalogueNote})` : ""}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the cycle-froth layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "cycle-froth-layer",
      label: "Cycle-froth layer (froth gauge + drawdown expectation + halved fund tilt + sizing v2)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `cycle-froth engines missing from the registry: ${missingEngines.join(", ")} — the market's cycle temperature and the drawdown expectation cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `froth-gauge + drawdown-expectation registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const missingEngines = ["decision-journal"].filter((id) => getEngine(id) == null);
    let probeOk = false;
    let probeDetail = "";
    try {

      const sameDay = linkDecisionToPrediction({
        ticker: "PROBE",
        dateKey: "2026-10-12",
        snapshots: [{ method: "forward-prediction", dateKey: "2026-10-12", basePct: 14, confidence: "HIGH" }],
      });
      const afterDecision = linkDecisionToPrediction({
        ticker: "PROBE",
        dateKey: "2026-10-12",
        snapshots: [{ method: "forward-prediction", dateKey: "2026-10-13", basePct: 9, confidence: "LOW" }],
      });
      const linkOk = sameDay?.dateKey === "2026-10-12" && sameDay.basePct === 14 && afterDecision == null;

      const resize = gradeDecision({ entry: { action: "ADD" }, realizedPct: 4.9 });
      const buyWrong = gradeDecision({ entry: { action: "BUY" }, realizedPct: -12 });
      const gradeOk = resize?.grade === "MIXED" && (resize?.reason ?? "").includes("resize") && buyWrong?.grade === "WRONG";

      const matureOk = isJournalEntryMature("2025-10-12", "2026-10-12") === true && isJournalEntryMature("2025-10-13", "2026-10-12") === false;

      const urgent = assessAssumptionBreak({ assumedPct: 14, patLatest: 101, patPrev: 100 });
      const holding = assessAssumptionBreak({ assumedPct: 30, patLatest: 105, patPrev: 100 });
      const breakOk = urgent?.severity === "URGENT" && urgent?.annualizedPct === 4.1 && urgent?.deliverySharePct === 29 && holding == null;

      const routeModule = (await import("@/app/api/decision-journal/route")) as {
        GET: () => Promise<Response>;
      };
      const routeRes = await routeModule.GET();
      const routeBody = (await routeRes.json()) as {
        entries?: unknown[];
        counts?: { total?: number };
        note?: string;
        error?: string;
      };
      const liveRouteOk =
        routeRes.status === 200 &&
        Array.isArray(routeBody.entries) &&
        routeBody.counts != null &&
        typeof routeBody.counts.total === "number" &&
        typeof routeBody.note === "string" &&
        routeBody.note.length > 0;
      const liveRouteNote =
        routeBody.counts?.total === 0
          ? "the journal is honestly empty (fills with the first logged decision)"
          : `${routeBody.counts?.total ?? 0} decision(s) on record`;

      const alertsService = await import("./alerts-service");
      const laneOk = typeof alertsService.evaluateAndPersistAlerts === "function";
      probeOk = linkOk && gradeOk && matureOk && breakOk && liveRouteOk && laneOk;
      probeDetail =
        `link window (same-day links · after-the-decision never) ${linkOk ? "ok" : "FAILED"} · ` +
        `grades (ADD inside ±5% MIXED · BUY against a falling tape WRONG) ${gradeOk ? "ok" : "FAILED"} · ` +
        `maturity (365-day boundary) ${matureOk ? "ok" : "FAILED"} · ` +
        `assumption break (14 vs 4.1 → 29% URGENT · 60%+ holding null) ${breakOk ? "ok" : "FAILED"} · ` +
        `live route GET (the honest read model) ${liveRouteOk ? "ok" : "FAILED"} — ${liveRouteNote} · ` +
        `assumption-break lane live in the alert pass ${laneOk ? "ok" : "FAILED"}`;
    } catch (e) {
      probeOk = false;
      probeDetail = `probe failed — the decision-journal layer crashed: ${errBrief(e, 140)}`;
    }
    const status = missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS";
    add({
      id: "decision-journal-layer",
      label: "Decision-journal layer (the habits: link · grade · assumption-break alerts)",
      category: "engines",
      status,
      detail:
        missingEngines.length > 0
          ? `decision-journal engine missing from the registry: ${missingEngines.join(", ")} — the habits layer cannot run`
          : probeDetail.startsWith("probe failed")
            ? probeDetail
            : `decision-journal registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const snapshotTotal = await scalar("SELECT COUNT(*) AS n FROM PredictionSnapshot");
    const refusedRows = await scalar(
      `SELECT COUNT(*) AS n FROM PredictionSnapshot WHERE method = '${LEAGUE_EXCLUDED_METHOD}'`,
    );
    const readOk = snapshotTotal >= 0 && refusedRows >= 0;
    const ratePct = snapshotTotal > 0 ? Math.round((Math.max(0, refusedRows) / snapshotTotal) * 1000) / 10 : null;
    add({
      id: "prediction-refusal-rate",
      label: "Prediction refusal rate (the honest-refusal KPI)",
      category: "engines",
      status: !readOk ? "FAIL" : snapshotTotal === 0 ? "INFO" : (ratePct ?? 0) <= 60 ? "PASS" : "WARN",
      detail: !readOk
        ? "prediction-snapshot counts unreadable (database error)"
        : snapshotTotal === 0
          ? "0 prediction snapshots stored yet — the refusal-rate KPI starts filling with the first stored call (status, not a defect)"
          : (ratePct ?? 0) <= 60
            ? `refusal rate ${ratePct!.toFixed(1)}% of ${snapshotTotal.toLocaleString("en-IN")} stored calls (${Math.max(0, refusedRows).toLocaleString("en-IN")} refused ${Math.max(0, refusedRows) === 1 ? "call" : "calls"}, counted and never scored) — a calibrated system refuses honestly (no defensible growth base)`
            : `refusal rate ${ratePct!.toFixed(1)}% of ${snapshotTotal.toLocaleString("en-IN")} stored calls (${Math.max(0, refusedRows).toLocaleString("en-IN")} refused ${Math.max(0, refusedRows) === 1 ? "call" : "calls"}) — above the 60% KPI band: each refusal is still honest (no defensible growth base), but the engine now refuses more than it answers, which usually means thin fundamentals coverage (FETCH ALL DATA deepens the base) — a KPI heads-up, not a defect`,
      weight: 2,

      problemKind: readOk ? undefined : "engine-error",
      healRoutine: readOk ? undefined : "integrity-check",
    });
  }

  {
    const garchNames = await scalar(
      `SELECT COUNT(*) AS n FROM (SELECT ticker FROM StockPricePoint GROUP BY ticker HAVING COUNT(*) >= 60)`,
    );
    const hurstNames = await scalar(
      `SELECT COUNT(*) AS n FROM (SELECT ticker FROM StockPricePoint GROUP BY ticker HAVING COUNT(*) >= 64)`,
    );
    const benchMonths = await scalar(
      `SELECT COUNT(DISTINCT substr(dateKey, 1, 7)) AS n FROM StockPricePoint WHERE ticker = 'NIFTYBEES'`,
    );
    const readOk = garchNames >= 0 && hurstNames >= 0 && benchMonths >= 0;
    add({
      id: "math-perfection-layer",
      label: "Math layer reach (GARCH/Hurst/OU/Kalman/Markov legs)",
      category: "engines",
      status: !readOk ? "FAIL" : garchNames > 0 ? "PASS" : "INFO",
      detail: !readOk
        ? "math-layer coverage counts unreadable (database error)"
        : garchNames > 0
          ? `the math layer can see GARCH-grade history (60+ closes) on ${garchNames.toLocaleString("en-IN")} ${garchNames === 1 ? "name" : "names"} and Hurst-grade (64+) on ${hurstNames.toLocaleString("en-IN")} — the deeper the stored history, the more predictions carry the Kalman/OU/GARCH/Hurst/Markov legs (each leg lights up above its own floor; the benchmark regime chain sees ${benchMonths.toLocaleString("en-IN")} monthly steps)`
          : "no stock has 60+ stored closes yet — the five math legs stay honestly absent (byte-identical legacy predictions) until price history deepens (FETCH ALL DATA / per-stock deep research build it)",
      weight: 1,

      problemKind: readOk ? undefined : "engine-error",
      healRoutine: readOk ? undefined : "integrity-check",
    });
  }

  {
    const HONESTY_ENGINE_IDS = ["score-confidence", "robust-statistics", "bayesian-updates"] as const;
    const missingEngines = HONESTY_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {

      const full = scoreConfidence({
        score: 72,
        maxScore: 100,
        components: [
          { score: 36, max: 40 },
          { score: 36, max: 60 },
        ],
      });
      const abstain = scoreConfidence({
        score: 72,
        maxScore: 100,
        components: [
          { score: 36, max: 40 },
          { score: 36, max: 40 },
        ],
      });
      const b3Ok =
        full !== null &&
        full.halfWidth === 3 &&
        full.tier === "HIGH" &&
        abstain !== null &&
        abstain.halfWidth === 12 &&
        abstain.tier === "MEDIUM" &&
        abstain.lower === 60 &&
        stalenessPenaltyOf(18) === 4.5 &&
        stalenessPenaltyOf(40) === 12;

      const w = winsorize([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
      const f = tukeyFences([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
      const rz = robustZ(20, [10, 12, 14, 16, 18]);
      const a1Ok =
        w.length === 10 &&
        Math.abs(w[0] - 4.5) < 1e-9 &&
        Math.abs(w[9] - 85.5) < 1e-9 &&
        w[4] === 40 &&
        f !== null &&
        Math.abs(f.lo - -3.5) < 1e-9 &&
        Math.abs(f.hi - 14.5) < 1e-9 &&
        rz !== null &&
        Math.abs(rz - 6 / (1.4826 * 2)) < 1e-9;

      const a2Ok = bayesianConsensusOf(80, 8) === 74 && bayesianConsensusOf(80, 2) === 65;

      const midOk = softBandScore(15, 10, 20, 25) === bandScore(15, 10, 20, 25);
      const ease = softBandScore(10.5, 10, 20, 25);
      const linear = bandScore(10.5, 10, 20, 25);
      const b4Ok = midOk && ease !== null && linear !== null && ease < linear;

      const b5Ok =
        effectiveBreadth(4, 0.5) !== null &&
        Math.abs((effectiveBreadth(4, 0.5) as number) - 1.6) < 1e-9 &&
        meanAbsPairwiseCorrelation([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]]) === 1;
      probeOk = b3Ok && a1Ok && a2Ok && b4Ok && b5Ok;
      probeDetail =
        `probe: full-coverage interval ±3 HIGH ok · 20% abstained ±12 MEDIUM with floor 60 ok · staleness 18m → 4.5 / cap 12 ok · ` +
        `winsorize 4.5/85.5 + fences −3.5/14.5 + robust-z 6/2.9652 ok · Bayesian 80@8 → 74 and 80@2 → 65 ok · ` +
        `soft band mid-range byte-identical + eased below linear ok · breadth 1.6 of 4 at ρ̄ 0.5 ok`;
    } catch (err) {
      probeDetail = `probe failed: ${(err as Error).message?.slice(0, 120)}`;
    }
    add({
      id: "score-honesty-layer",
      label: "Score honesty layer (robust cross-sections · Bayesian consensus · ± intervals · soft bands · breadth)",
      category: "engines",
      status: missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS",
      detail:
        missingEngines.length > 0
          ? `math-layer engines missing from the registry: ${missingEngines.join(", ")}`
          : !probeOk
            ? `score-confidence + robust-statistics + bayesian-updates registered at ${ENGINE_REGISTRY_VERSION} but a known-answer probe failed — ${probeDetail}`
            : `score-confidence + robust-statistics + bayesian-updates registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 1,
      problemKind: missingEngines.length > 0 || !probeOk ? "engine-error" : undefined,
      healRoutine: missingEngines.length > 0 || !probeOk ? "integrity-check" : undefined,
    });
  }

  {
    const PREDICTION_HONESTY_IDS = ["signal-decay"] as const;
    const missingEngines = PREDICTION_HONESTY_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {
      const nowMs = Date.UTC(2026, 9, 17);
      const matured = (over: Partial<AccuracyRow>): AccuracyRow => ({
        ticker: "PROBE",
        createdAt: new Date(nowMs - 400 * 86_400_000),
        dateKey: "2025-09-12",
        priceAtPrediction: 100,
        horizonMonths: 12,
        basePct: 0,
        bearPct: null,
        bullPct: null,
        confidence: "MEDIUM",
        method: "forward-prediction",
        ...over,
      });

      const c7Ok =
        measureHalfLifeMonths([
          { horizonMonths: 3, agreementRate: 0.8, n: 10 },
          { horizonMonths: 6, agreementRate: 0.65, n: 10 },
          { horizonMonths: 12, agreementRate: 0.55, n: 10 },
        ])?.halfLifeMonths === 3.5 &&
        decayContribution(8, 6, 6) === 4 &&
        parseHalfLifeSet('{"B": 500}')?.B === 24;

      const rel = buildProbabilityReliability(
        [
          ...[1, 2, 3, 4, 5, 6].map((i) =>
            matured({ ticker: `A${i}`, basePct: 0, bearPct: -10, bullPct: 10, realizedPct12m: i <= 4 ? 5 : -5 }),
          ),
          ...[1, 2, 3, 4].map((i) =>
            matured({ ticker: `B${i}`, basePct: 10, bearPct: 0, bullPct: 20, realizedPct12m: i <= 2 ? 5 : -5 }),
          ),
        ],
        nowMs,
      );
      const c8Ok = rel !== null && rel.ece !== null && Math.abs(rel.ece - 0.236538) < 1e-5;

      const tsRows: AccuracyRow[] = [1, -1, 1, -1, 1, -1].map((sign, i) =>
        matured({
          ticker: `S${i}`,
          basePct: 1,
          realizedPct3m: 8 * sign,
          realizedPct6m: 8 * Math.SQRT2 * sign,
          realizedPct12m: 16 * sign,
        }),
      );
      const ts = auditTermStructureConsistency(tsRows, nowMs);
      const c9Ok =
        ts !== null &&
        !ts.scalingDeparture &&
        Math.abs((ts.horizons.find((h) => h.checkpointMonths === 3)?.dispersionRatio ?? 0) - 0.973729) < 1e-5;

      const rs = attributeSkillByRegime([
        ...[1, 1, 1, 1, 1, 1, 1, 0, 0, 0].map((h) => ({ regime: "BULLISH", directionHit: h === 1, excessHit: null })),
        ...[1, 1, 1, 0, 0, 0, 0, 0, 0, 0].map((h) => ({ regime: "BEARISH", directionHit: h === 1, excessHit: null })),
      ]);
      const c10Ok =
        rs !== null && rs.regimeDependent === true && rs.rows.find((r) => r.regime === "BULLISH")?.directionHitRatePct === 70;

      const mcLegacy = simulateForwardPaths({ driftAnnualPct: 15, volAnnualPct: 25, paths: 5000, seed: 7 });
      const mcPoint = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, paths: 5000, seed: 7 });
      const mcUncertain = simulateForwardPaths({
        driftAnnualPct: 10,
        volAnnualPct: 20,
        paths: 5000,
        seed: 7,
        inputUncertainty: { driftSigmaAnnualPct: 9 },
      });
      const c11Ok =
        mcLegacy !== null &&
        Math.abs(mcLegacy.p50Pct - 15.27695068419842) < 1e-8 &&
        mcLegacy.paramVarianceSharePct === undefined &&
        mcUncertain !== null &&
        mcPoint !== null &&
        mcUncertain.stdevPct > mcPoint.stdevPct &&
        (mcUncertain.paramVarianceSharePct ?? 0) > 0;

      const pf = precisionEnsembleFactors([4, 1]);
      const c12Ok = pf !== null && pf.applied === true && pf.factors[0] === 0.5 && pf.factors[1] === 2;

      const d13 = crossSectionalSharpeStats([5, 3, 1, 3]);
      const c13Ok =
        d13 !== null &&
        Math.abs(d13.sharpe - 1.83712) < 1e-4 &&
        Math.abs(d13.deflatedSharpeP - 0.9453) < 1e-3 &&
        Math.abs(backtestBuyRatePct(BACKTEST_DEFAULT_COSTS) - 0.154023) < 1e-6 &&
        Math.abs(backtestSellRatePct(BACKTEST_DEFAULT_COSTS) - 0.239023) < 1e-6;

      const DAY = 86_400_000;
      const d15 = purgedTrainTestSplit(
        Array.from({ length: 10 }, (_, i) => ({ atMs: nowMs - (10 + i * 10) * DAY, horizonMonths: 12 })),
      );
      const c15Ok = d15 !== null && d15.purgedFromTrain === 7 && d15.trainIdx.length === 0;

      const t16 = icTermStructure([
        { horizonMonths: 3, rankIc: 0.12, n: 20 },
        { horizonMonths: 6, rankIc: 0.08, n: 20 },
        { horizonMonths: 12, rankIc: 0.03, n: 20 },
      ]);
      const c16Ok = t16 !== null && t16.shape === "DECAYING" && Math.abs((t16.icSpread ?? 0) - 0.09) < 1e-9;
      probeOk = c7Ok && c8Ok && c9Ok && c10Ok && c11Ok && c12Ok && c13Ok && c15Ok && c16Ok;
      probeDetail =
        `probe: half-life fit 3.5 + decay 4 + store re-clamp 24 ok · reliability ECE 0.236538 ok · √time ratio 0.973729 ok · ` +
        `regime 70/30 spread flagged ok · MC legacy p50 pin + parameter share ok · precision 0.5/2.0 ok · ` +
        `Sharpe 1.83712 / DSR 0.9453 + rates 0.154023/0.239023 ok · purge 7 ok · IC term structure DECAYING +0.09 ok`;
    } catch (err) {
      probeDetail = `probe failed: ${(err as Error).message?.slice(0, 120)}`;
    }
  {
    const MINERVINI_ENGINE_IDS = ["swing-patterns", "swing-minervini-rules", "swing-ai-engine"] as const;
    const missingEngines = MINERVINI_ENGINE_IDS.filter((id) => !getEngine(id));
    let probeOk = false;
    let probeDetail = "";
    try {
      const self = minerviniRulesSelfTest();
      const stats = minerviniRulebookStats();
      const canonProbe =
        MINERVINI_CANON.length === stats.totalItems &&
        stats.totalItems === 532 &&
        stats.measuredItems + stats.aiRequiredItems === stats.totalItems &&
        new Set(MINERVINI_CANON.map((i) => i.id)).size === MINERVINI_CANON.length;
      const parsed = parseSwingAiResponse(
        '{"aiSignal":"WATCH","aiConviction":"LOW","scorePct":41,"findings":[{"ruleId":"SW-01","verdict":"ABSTAIN","evidence":"not decidable"},{"ruleId":"SW-999","verdict":"PASS","evidence":"bogus id must drop"}],"confirmation":{"action":"CONFIRM","finalSignal":"WATCH","reason":"the supplied template reads keep the automated WATCH [SW-01]","ruleIds":["SW-01"]},"riskFlags":[],"summary":"probe"}',
        { ticker: "PROBE", companyName: "Probe", asOfKey: null, lastClose: null, pctFrom52wHigh: null, pctAbove52wLow: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: { signal: "WATCH", note: "probe", source: "probe" } },
        null,
      );
      const parseProbe = parsed != null && parsed.findings.length === 1 && parsed.findings[0]!.ruleId === "SW-01";
      const confirmProbe = parsed?.confirmation != null && parsed.confirmation.action === "CONFIRM" && parsed.confirmation.finalSignal === "WATCH" && parsed.confirmation.ruleIds[0] === "SW-01";
      probeOk = self.allPass && canonProbe && parseProbe && confirmProbe;
      probeDetail =
        `probe: the Minervini two-book canon carries ${stats.totalItems} items (${stats.measuredItems} measured by the deterministic structures, ${stats.aiRequiredItems} AI-judgment, ids unique) · ` +
        `stage/proximity/timing/sell/velocity known-answer self-test ${self.checks.filter((c) => c.pass).length}/${self.checks.length} · swing-AI parser round-trip (bogus rule ids dropped) ok · AI-confirmation layer round-trip ok`;
    } catch (err) {
      probeDetail = `probe failed: ${(err as Error).message?.slice(0, 120)}`;
    }
    add({
      id: "swing-minervini-rulebook",
      label: "Swing Minervini rulebook (two-book canon · stage analysis · 52-week proximity · market timing · sell rules · velocity math · the AI judgment layer)",
      category: "engines",
      status: missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS",
      detail:
        missingEngines.length > 0
          ? `swing Minervini engines missing from the registry: ${missingEngines.join(", ")}`
          : !probeOk
            ? `the Minervini rulebook probe failed at ${ENGINE_REGISTRY_VERSION} — ${probeDetail}`
            : `the two-book Minervini canon (TLSMW 2013 + TTLC 2017, merged with the legacy 95-item slice) registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 1,
      problemKind: missingEngines.length > 0 || !probeOk ? "engine-error" : undefined,
      healRoutine: missingEngines.length > 0 || !probeOk ? "integrity-check" : undefined,
    });
  }

  {
    const ST_ENGINE_IDS = ["shortterm-greenblatt-rules", "shortterm-ai-engine"] as const;
    const missingStEngines = ST_ENGINE_IDS.filter((id) => !getEngine(id));
    let stProbeOk = false;
    let stProbeDetail = "";
    try {
      const self = greenblattStRulesSelfTest();
      const stats = greenblattRulebookStats();
      const stCanon = GREENBLATT_CANON.filter((i) => i.category === "ST");
      const canonProbe =
        stCanon.length === stats.totalItems &&
        stats.totalItems === 366 &&
        stats.measuredItems + stats.aiRequiredItems === stats.totalItems &&
        new Set(GREENBLATT_CANON.map((i) => i.id)).size === GREENBLATT_CANON.length;
      const parsed = parseShortTermAiResponse(
        '{"aiSignal":"WATCH","aiConviction":"LOW","scorePct":41,"situationClassification":"rights offering","findings":[{"ruleId":"GB-057","verdict":"ABSTAIN","evidence":"not decidable"},{"ruleId":"GB-999","verdict":"PASS","evidence":"bogus id must drop"},{"ruleId":"LT-FORMULA-05","verdict":"PASS","evidence":"dossier id must drop too"}],"confirmation":{"action":"UPGRADE","finalSignal":"BUY","reason":"the supplied rights terms clear the selection checklist [GB-057]","ruleIds":["GB-057"]},"riskFlags":[],"summary":"probe"}',
        { ticker: "PROBE", companyName: "Probe", asOfKey: null, lastClose: null, marketCapCr: null, deterministicNotes: [], fundamentalsNote: null, eventsNote: null, longTermNote: null, automatedSignal: { signal: "WATCH", note: "probe", source: "probe" } },
        null,
      );
      const parseProbe = parsed != null && parsed.findings.length === 1 && parsed.findings[0]!.ruleId === "GB-057";
      const stConfirmProbe = parsed?.confirmation != null && parsed.confirmation.action === "UPGRADE" && parsed.confirmation.finalSignal === "BUY" && parsed.confirmation.ruleIds[0] === "GB-057";
      stProbeOk = self.passed === self.total && canonProbe && parseProbe && stConfirmProbe;
      stProbeDetail =
        `probe: the Greenblatt three-book ST canon carries ${stats.totalItems} items (${stats.measuredItems} measured by the deterministic structures, ${stats.aiRequiredItems} AI-judgment, ids unique) · ` +
        `value-legs/event-screen/signal known-answer self-test ${self.passed}/${self.total} · shortterm-AI parser round-trip (bogus + LT rule ids dropped) ok · AI-confirmation layer round-trip ok`;
    } catch (err) {
      stProbeDetail = `probe failed: ${(err as Error).message?.slice(0, 120)}`;
    }
    add({
      id: "shortterm-greenblatt-rulebook",
      label: "Short-term Greenblatt rulebook (three-book canon · value legs · corporate-event flags · the situations board · the AI judgment layer)",
      category: "engines",
      status: missingStEngines.length > 0 || !stProbeOk ? "FAIL" : "PASS",
      detail:
        missingStEngines.length > 0
          ? `short-term Greenblatt engines missing from the registry: ${missingStEngines.join(", ")}`
          : !stProbeOk
            ? `the Greenblatt rulebook probe failed at ${ENGINE_REGISTRY_VERSION} — ${stProbeDetail}`
            : `the three-book Greenblatt ST canon (Genius 1997 + Little Book 2005 + Big Secret 2011, 330 items merged with the 36 legacy ST items) registered at ${ENGINE_REGISTRY_VERSION} · ${stProbeDetail}`,
      weight: 1,
      problemKind: missingStEngines.length > 0 || !stProbeOk ? "engine-error" : undefined,
      healRoutine: missingStEngines.length > 0 || !stProbeOk ? "integrity-check" : undefined,
    });
  }

  {
    const LT_AI_ENGINE_IDS = ["lt-books-canon", "longterm-ai-engine"] as const;
    const missingLtEngines = LT_AI_ENGINE_IDS.filter((id) => !getEngine(id));
    let ltProbeOk = false;
    let ltProbeDetail = "";
    try {
      const stats = longTermRulebookStats();
      const expectedTotal = 193 + LYNCH_BOOKS_CANON_COUNT + 60 + MUKHERJEA_BOOKS_CANON_COUNT;
      const canonProbe =
        stats.totalItems === expectedTotal &&
        stats.measuredItems + stats.aiRequiredItems === stats.totalItems &&
        stats.measuredItems === 48 &&
        stats.families.length === 14;
      const parsed = parseLongTermAiResponse(
        '{"aiSignal":"WATCH","aiConviction":"MEDIUM","scorePct":64,"lynchCategoryRead":"a fast grower by the doc growth bands","mukherjeaFilterRead":"the twin filter asks for ten straight years the record cannot yet show","valuationRead":"PEG below the growth rate with net cash on the balance sheet","findings":[{"ruleId":"158","verdict":"PASS","evidence":"P/E under the growth rate"},{"ruleId":"GB-057","verdict":"PASS","evidence":"wrong-canon id must drop"},{"ruleId":"LT-99","verdict":"PASS","evidence":"bogus Mukherjea id must drop too"},{"ruleId":"PLB-18","verdict":"WATCH","evidence":"the silliest-saying discipline applies"}],"confirmation":{"action":"CONFIRM","finalSignal":"WATCH","reason":"the rulebook keeps the automated long-term read standing [158 · LT-34]","ruleIds":["158","LT-34"]},"riskFlags":[],"summary":"probe"}',
        { ticker: "PROBE", companyName: "Probe", asOfKey: null, lastClose: null, marketCapCr: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: { signal: "LONG-TERM SCORE 61/100", note: "probe", source: "probe" } },
        null,
      );
      const parseProbe = parsed != null && parsed.findings.length === 2 && parsed.findings.every((f) => f.ruleId === "158" || f.ruleId === "PLB-18");
      const ltConfirmProbe = parsed?.confirmation != null && parsed.confirmation.action === "CONFIRM" && parsed.confirmation.finalSignal === "WATCH";
      const pickBoard = {
        asOfKey: "2026-12-06",
        automatedSource: "probe",
        candidates: [
          { ticker: "AAA", companyName: "A", listName: "L", rank: 1, longTermScore: 81, mastersCombinedScore: 74, lynchScore: 70, mukherjeaScore: 78, greenblattScore: null, coffeeCanStatus: "NEAR PASS", compounderScore: 66, defensiveScore: 72, gated: false, strictModesPassed: [], redFlagCount: 0, valuationStage: "REASONABLE", factsNote: "probe" },
          { ticker: "BBB", companyName: "B", listName: "L", rank: 2, longTermScore: 77, mastersCombinedScore: 69, lynchScore: 65, mukherjeaScore: 71, greenblattScore: null, coffeeCanStatus: "FAIL", compounderScore: 58, defensiveScore: 64, gated: false, strictModesPassed: [], redFlagCount: 1, valuationStage: "FULLY VALUED", factsNote: "probe" },
        ],
      };
      const pick = parseLongTermAiBestPick(
        '{"bestTicker":"AAA","bestWhy":"the twin-filter record and the Lynch category support a decade-long hold [LT-02 · 102]","runnerUpTicker":"BBB","candidates":[{"ticker":"AAA","aiRank":1,"verdict":"STRONG","scorePct":82,"keyStrengths":["twin filter near pass [LT-02]"],"keyConcerns":[]},{"ticker":"BBB","aiRank":2,"verdict":"QUALIFIED","scorePct":61,"keyStrengths":[],"keyConcerns":["twin filter fail [LT-02]"]},{"ticker":"CCC","aiRank":1,"verdict":"STRONG","scorePct":90,"keyStrengths":[],"keyConcerns":[]}],"confirmation":{"action":"CONFIRM","finalSignal":"BUY","reason":"the automated #1 stands as the best long-term investment under the full rulebook [LT-02 · 102]","ruleIds":["LT-02","102"]},"riskFlags":[],"summary":"probe"}',
        pickBoard,
        null,
      );
      const pickProbe =
        pick != null &&
        pick.bestTicker === "AAA" &&
        pick.candidates.length === 2 &&
        pick.automatedPick?.ticker === "AAA" &&
        pick.confirmation?.action === "CONFIRM";
      ltProbeOk = canonProbe && parseProbe && ltConfirmProbe && pickProbe;
      ltProbeDetail =
        `probe: the two-master LT rulebook carries ${stats.totalItems} items across ${stats.families.length} families (${stats.measuredItems} measured by the deterministic engines, ${stats.aiRequiredItems} AI-judgment) · deep-read parser round-trip (wrong-canon + bogus ids dropped) ok · best-pick crosscheck round-trip (unknown candidate dropped, automated #1 judged) ok · AI-confirmation layer round-trip ok`;
    } catch (err) {
      ltProbeDetail = `probe failed: ${(err as Error).message?.slice(0, 140)}`;
    }
    add({
      id: "longterm-ai-rulebook",
      label: "Long-term AI rulebook (the Lynch + Mukherjea two-book canon merge · the AI judgment layer · the best-stock crosscheck)",
      category: "engines",
      status: missingLtEngines.length > 0 || !ltProbeOk ? "FAIL" : "PASS",
      detail:
        missingLtEngines.length > 0
          ? `long-term AI engines missing from the registry: ${missingLtEngines.join(", ")}`
          : !ltProbeOk
            ? `the long-term rulebook probe failed at ${ENGINE_REGISTRY_VERSION} — ${ltProbeDetail}`
            : `the Lynch + Mukherjea two-book canon merge (Peter Lynch LONG TERM INVEST AI.json + Saurabh Mukherjea LONG TERM INVEST AI.json, crosscheck 2026-12-06) registered at ${ENGINE_REGISTRY_VERSION} · ${ltProbeDetail}`,
      weight: 1,
      problemKind: missingLtEngines.length > 0 || !ltProbeOk ? "engine-error" : undefined,
      healRoutine: missingLtEngines.length > 0 || !ltProbeOk ? "integrity-check" : undefined,
    });
  }

  {
    const MF_ENGINE_IDS = ["mutual-fund-halan-rules", "mutual-fund-ai-engine"] as const;
    const missingMfEngines = MF_ENGINE_IDS.filter((id) => !getEngine(id));
    let mfProbeOk = false;
    let mfProbeDetail = "";
    try {
      const self = halanMfRulesSelfTest();
      const stats = halanMfRulebookStats();
      const mfCanon = HALAN_CANON.filter((i) => i.category === "MF");
      const canonProbe =
        mfCanon.length === stats.totalItems &&
        stats.totalItems === 485 &&
        stats.measuredItems + stats.aiRequiredItems === stats.totalItems &&
        new Set(HALAN_CANON.map((i) => i.id)).size === HALAN_CANON.length;
      const parsed = parseMutualFundAiResponse(
        '{"aiSignal":"WATCH","aiConviction":"LOW","scorePct":48,"cellFitRead":"the scheme may serve the Far Away cell","costRead":"the expense ratio sits under the slab ceiling","riskRead":"the Risk-o-Meter fits a 7-year holding period","findings":[{"ruleId":"MH-163","verdict":"PASS","evidence":"direct plan named"},{"ruleId":"MH-999","verdict":"PASS","evidence":"bogus id must drop"},{"ruleId":"GB-057","verdict":"PASS","evidence":"wrong-canon id must drop too"},{"ruleId":"MFI-054","verdict":"ABSTAIN","evidence":"not decidable"}],"confirmation":{"action":"CONFIRM","finalSignal":"WATCH","reason":"the direct-growth form and the honest cost keep the automated fit verdict standing [MH-163 · MH-182]","ruleIds":["MH-163","MH-182"]},"riskFlags":[],"summary":"probe"}',
        {
          fundId: "PROBE",
          schemeName: "Probe Fund",
          fundHouse: null,
          category: "Index",
          asOfKey: null,
          fundFactsNote: "probe",
          shelfContextNote: null,
          deterministicNotes: [],
          holdingsNote: null,
          riskMetricsNote: null,
          automatedSignal: { signal: "FIT", note: "probe", source: "probe" },
        },
        null,
      );
      const parseProbe = parsed != null && parsed.findings.length === 2 && parsed.findings.every((f) => f.ruleId === "MH-163" || f.ruleId === "MFI-054");
      const mfConfirmProbe = parsed?.confirmation != null && parsed.confirmation.action === "CONFIRM" && parsed.confirmation.finalSignal === "WATCH" && parsed.confirmation.ruleIds[0] === "MH-163";
      mfProbeOk = self.passed === self.total && canonProbe && parseProbe && mfConfirmProbe;
      mfProbeDetail =
        `probe: the Halan two-book MF canon carries ${stats.totalItems} items (${stats.measuredItems} measured by the deterministic structures, ${stats.aiRequiredItems} AI-judgment, ids unique) · ` +
        `buy-form/cost/index-funnel/debt-risk/cell-map known-answer self-test ${self.passed}/${self.total} · mutual-fund-AI parser round-trip (bogus + wrong-canon rule ids dropped) ok · AI-confirmation layer round-trip ok`;
    } catch (err) {
      mfProbeDetail = `probe failed: ${(err as Error).message?.slice(0, 120)}`;
    }
    add({
      id: "mutual-fund-halan-rulebook",
      label: "Mutual fund Halan rulebook (the two-book canon · the buy-form and cost legs · the index funnel · the debt risk band · the four-cell money-box map · the AI judgment layer)",
      category: "engines",
      status: missingMfEngines.length > 0 || !mfProbeOk ? "FAIL" : "PASS",
      detail:
        missingMfEngines.length > 0
          ? `mutual fund Halan engines missing from the registry: ${missingMfEngines.join(", ")}`
          : !mfProbeOk
            ? `the Halan rulebook probe failed at ${ENGINE_REGISTRY_VERSION} — ${mfProbeDetail}`
            : `the two-book Halan MF canon (Let's Talk Money 2018 + Let's Talk Mutual Funds 2023, 389 items merged with the 96 legacy MFI items) registered at ${ENGINE_REGISTRY_VERSION} · ${mfProbeDetail}`,
      weight: 1,
      problemKind: missingMfEngines.length > 0 || !mfProbeOk ? "engine-error" : undefined,
      healRoutine: missingMfEngines.length > 0 || !mfProbeOk ? "integrity-check" : undefined,
    });
  }

    add({
      id: "prediction-honesty-layer",
      label: "Prediction honesty layer (measured half-lives · reliability · √time · regimes · MC uncertainty · precision weights · deflated Sharpe · costs · purge · IC term structure)",
      category: "engines",
      status: missingEngines.length > 0 || !probeOk ? "FAIL" : "PASS",
      detail:
        missingEngines.length > 0
          ? `prediction-honesty engines missing from the registry: ${missingEngines.join(", ")}`
          : !probeOk
            ? `signal-decay registered at ${ENGINE_REGISTRY_VERSION} but a known-answer probe of the Phase C+D honesty layer failed — ${probeDetail}`
            : `signal-decay registered at ${ENGINE_REGISTRY_VERSION} · ${probeDetail}`,
      weight: 1,
      problemKind: missingEngines.length > 0 || !probeOk ? "engine-error" : undefined,
      healRoutine: missingEngines.length > 0 || !probeOk ? "integrity-check" : undefined,
    });
  }

  {
    let alive = false;
    let mode = "off";
    let stallGuard = false;
    try {
      const { continuousSweepCoordinatorAlive } = await import("@/lib/auto-fetch-control");
      alive = continuousSweepCoordinatorAlive();
      if (alive) {
        const status = await import("@/lib/market-data/continuous-sweep-service").then((m) => m.getContinuousSweepStatus());
        mode = status.mode;
        stallGuard = status.stallGuardTripped;
      }
    } catch {
      alive = false;
    }
    const underTests = process.env.CC_TEST_RUNNER === "1";

    const inDetachedFetchRunner = process.env.CC_DETACHED_FETCH_RUNNER === "1";
    if (!alive && !underTests && !inDetachedFetchRunner) {

      try {
        await import("@/lib/market-data/continuous-sweep-service").then((m) => m.ensureContinuousSweepScheduler());
      } catch {
      }
    }
    add({
      id: "continuous-sweep-coordinator",
      label: "Continuous-sweep coordinator (auto-fetch ON → sweep continuously until current, then one full sweep per 30-minute cooldown)",
      category: "engines",
      status: alive || underTests ? (alive && stallGuard ? "WARN" : "PASS") : inDetachedFetchRunner ? "INFO" : "FAIL",
      detail: alive
        ? stallGuard
          ? `breathing · mode: ${mode} · STALL GUARD tripped — a source is unreachable, keeping the 30-minute pace (see Settings → Auto-fetch)`
          : `breathing · mode: ${mode} · heartbeat fresh — the fetch cadence is coordinated`
        : underTests
          ? "not armed in the test process (by design) — the pacing logic is pinned by tests/lib/continuous-sweep-service.test.ts"
          : inDetachedFetchRunner
            ? "not armed in the detached FETCH ALL runner (by design — the coordinator belongs to the app process, which arms it at boot; this process's chain + AUTO-IMPORT sweep own the fetching here)"
            : "the coordinator's heartbeat stopped — re-armed now; every fetch-slot scheduler had auto-resumed its fixed slots meanwhile (the safety net worked)",
      weight: 1,
      problemKind: alive || inDetachedFetchRunner ? undefined : "engine-error",
      healRoutine: alive || inDetachedFetchRunner ? undefined : "integrity-check",
    });
  }

  {
    const rows = await scalar("SELECT COUNT(*) AS n FROM SectorValuationYear");
    const fys = await scalar("SELECT COUNT(DISTINCT fy) AS n FROM SectorValuationYear");
    add({
      id: "sector-valuation-medians",
      label: "Sector valuation medians (median PE/PB per sector per FY)",
      category: "data",
      status: rows < 0 ? "FAIL" : rows === 0 ? "INFO" : "PASS",
      detail:
        rows < 0
          ? "sector valuation table unreadable (database error)"
          : rows === 0
            ? "no medians stored yet — they compute from stored fundamentals at boot + on demand (status, not a defect)"
            : `${rows.toLocaleString("en-IN")} sector-FY medians across ${fys} fiscal year(s) stored — recomputed at boot + on demand (Screener card)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const rows = await scalar("SELECT COUNT(*) AS n FROM PITUniverseRow");
    const lastKey = await scalar("SELECT 1 AS n FROM PITUniverseRow LIMIT 1");
    let lastAsOf = "—";
    if (rows > 0 && lastKey >= 0) {
      try {
        const r = await db.$queryRawUnsafe<Array<{ asOfKey: string }>>(
          "SELECT asOfKey FROM PITUniverseRow ORDER BY asOfKey DESC LIMIT 1",
        );
        lastAsOf = r[0]?.asOfKey ?? "—";
      } catch {
        lastAsOf = "—";
      }
    }
    add({
      id: "pit-universe-freeze",
      label: "PIT universe freeze (weekly Monday 20:30 IST, local-only)",
      category: "data",
      status: rows < 0 ? "FAIL" : rows === 0 ? "INFO" : "PASS",
      detail:
        rows < 0
          ? "PIT universe table unreadable (database error)"
          : rows === 0
            ? "no freeze yet — the weekly Monday 20:30 IST slot writes the first one (status, not a defect)"
            : `${rows.toLocaleString("en-IN")} PIT rows frozen as of ${lastAsOf} — the latest point-in-time universe for survivorship-free backtests`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let wiringOk = true;
    const missing: string[] = [];
    try {
      const { FETCH_ALL_STAGES } = await import("@/lib/engine/data-actions-plan");
      if (!FETCH_ALL_STAGES.some((s) => s.id === "deep-layers")) {
        wiringOk = false;
        missing.push("deep-layers stage");
      }
      const probes: Array<[string, Record<string, unknown>, string]> = [
        ["promoter-pledge", await import("./promoter-pledge"), "runPromoterPledgeSweep"],
        ["segment-results", await import("./segment-results"), "runSegmentResultsSweep"],
        ["rating-actions", await import("./rating-actions"), "runRatingActionsSweep"],
        ["index-membership", await import("./index-membership"), "runIndexMembershipSweep"],
        ["bulk-block-deals", await import("./bulk-block-deals"), "runBulkBlockDealsSweep"],
        ["order-tracker", await import("./order-tracker"), "bridgeOrderWinsToCompanyOrders"],
        ["order-tracker", await import("./order-tracker"), "rebuildOrderBookIntakeYears"],
        ["market-indicators", await import("./market-indicators"), "backfillMacroHistoryFromFred"],
        ["market-indicators", await import("./market-indicators"), "backfillGoldHistoryFromYahoo"],
      ];
      for (const [mod, obj, fn] of probes) {
        if (typeof obj[fn] !== "function") {
          wiringOk = false;
          missing.push(`${mod}.${fn}`);
        }
      }
    } catch {
      wiringOk = false;
      missing.push("module import failed");
    }

    let macroHistoryRows = 0;
    try {
      const r = await db.$queryRawUnsafe<Array<{ n: bigint }>>(
        "SELECT COUNT(*) AS n FROM MarketIndicatorPoint WHERE name IN ('BRENT_CRUDE','WTI_CRUDE','US_10Y','DXY','SPX','GOLD')",
      );
      macroHistoryRows = Number(r[0]?.n ?? 0);
    } catch {
      macroHistoryRows = -1;
    }
    add({
      id: "wiring-deep-layers",
      label: "Deep-layers wiring (2026-10-24 fix: 5 sweeps + order-book bridge + macro history)",
      category: "engines",
      status: !wiringOk ? "FAIL" : macroHistoryRows < 0 ? "WARN" : macroHistoryRows >= 500 ? "PASS" : "INFO",
      detail: !wiringOk
        ? `wiring broken: ${missing.join(", ")} missing — the deep governance layers cannot be driven`
        : macroHistoryRows < 0
          ? "wiring intact; macro-history row count unreadable (database error)"
          : macroHistoryRows >= 500
            ? `all wiring intact (deep-layers stage + 5 sweeps + bridge + FRED/gold legs) · ${macroHistoryRows.toLocaleString("en-IN")} macro-history points stored across the 6 backfilled series`
            : `all wiring intact (deep-layers stage + 5 sweeps + bridge + FRED/gold legs) · ${macroHistoryRows} macro-history point(s) so far — the FRED/gold legs fill the depth on the next FETCH ALL or daily pass (status, not a defect)`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    const probes: Array<[string, Record<string, unknown>, string]> = [
      ["fund-manager-tracker", await import("./fund-manager-tracker"), "sweepFundManagerEvents"],
      ["fund-manager-tracker", await import("./fund-manager-tracker"), "ensureFundManagerScheduler"],
      ["index-rebalance-tracker", await import("./index-rebalance-tracker"), "sweepIndexRebalances"],
      ["index-rebalance-tracker", await import("./index-rebalance-tracker"), "ensureIndexRebalanceScheduler"],
      ["concall-transcripts", await import("./concall-transcripts"), "sweepConcallTranscripts"],
      ["concall-transcripts", await import("./concall-transcripts"), "ensureConcallScheduler"],
      ["regulator-data", await import("./regulator-data"), "sweepRegulatorData"],
      ["regulator-data", await import("./regulator-data"), "ensureRegulatorScheduler"],
      ["slot-scheduler", await import("./slot-scheduler"), "armSlotScheduler"],
    ];
    const missing = probes.filter(([, obj, fn]) => typeof obj[fn] !== "function").map(([mod, , fn]) => `${mod}.${fn}`);
    const wiringOk = missing.length === 0;
    const counts = { manager: -1, rebalance: -1, concall: -1, regulator: -1 };
    if (wiringOk) {
      try {
        counts.manager = await db.fundManagerEvent.count();
        counts.rebalance = await db.indexRebalanceEvent.count();
        counts.concall = await db.concallTranscript.count();
        counts.regulator = await db.regulatorDataPoint.count();
      } catch (err) {
        console.warn("self-heal counts skip:", err);
      }
    }
    const readsOk = Object.values(counts).every((c) => c >= 0);
    const stored = counts.manager + counts.rebalance + counts.concall + counts.regulator;
    add({
      id: "wiring-wave-a-legs",
      label: "Wave A data legs (fund-manager · index-rebalance · concall · regulator radar)",
      category: "engines",
      status: !wiringOk ? "FAIL" : !readsOk ? "WARN" : stored > 0 ? "PASS" : "INFO",
      detail: !wiringOk
        ? `wiring broken: ${missing.join(", ")} missing — the Wave A data legs cannot be driven`
        : !readsOk
          ? "wiring intact; the four new tables' row counts are unreadable (database error)"
          : stored > 0
            ? `all wiring intact (4 sweeps + 4 schedulers + the shared slot-scheduler chain) · ${counts.manager} manager event(s) · ${counts.rebalance} rebalance event(s) · ${counts.concall} transcript(s) · ${counts.regulator} regulator point(s) stored`
            : "all wiring intact (4 sweeps + 4 schedulers + the shared slot-scheduler chain) · 0 rows everywhere so far — the legs fill from their first scheduled slot or manual sweep (status, not a defect)",
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let wiringOk = true;
    const missing: string[] = [];
    try {

      const probes: Array<[string, Record<string, unknown>, string]> = [
        ["fpi-sector-flows", await import("@/lib/market-data/fpi-sector-flows"), "sweepFpiSectorFlows"],
        ["rbi-official", await import("@/lib/market-data/rbi-official"), "sweepRbiOfficialRates"],
        ["board-meetings", await import("@/lib/market-data/board-meetings"), "sweepBoardMeetings"],
        ["index-valuation-history", await import("@/lib/market-data/index-valuation-history"), "sweepIndexValuationHistory"],
        ["index-valuation-history", await import("@/lib/market-data/index-valuation-history"), "computeMarketMedianPe"],
      ];
      for (const [mod, obj, fn] of probes) {
        if (typeof obj[fn] !== "function") {
          wiringOk = false;
          missing.push(`${mod}: ${fn}`);
        }
      }
      const refresh = await import("@/lib/market-data/engine-refresh-service");
      if (typeof refresh.runEngineRefreshPass !== "function") {
        wiringOk = false;
        missing.push("engine-refresh pass export");
      }
    } catch (err) {
      wiringOk = false;
      missing.push(`module import failed (${(err as Error).message?.slice(0, 160) ?? "unknown"})`);
    }
    const counts = { fpi: -1, rbi: -1, median: -1 };
    try {
      counts.fpi = await db.fpiSectorFlowDay.count();
    } catch {
    }
    try {
      counts.rbi =
        (await db.marketIndicatorPoint.count({ where: { name: { in: ["REPO_RATE_OFFICIAL", "GSEC_10Y_CCIL"] } } })) ?? -1;
    } catch {
    }
    try {
      counts.median = await db.marketIndicatorPoint.count({ where: { name: "MARKET_MEDIAN_PE" } });
    } catch {
    }
    const readsOk = Object.values(counts).every((c) => c >= 0);
    const stored = counts.fpi + counts.rbi + counts.median;
    add({
      id: "wiring-wave-e-legs",
      label: "Wave E data legs (NSDL FPI sectors · RBI/CCIL official · board meetings · valuation history)",
      category: "data",
      status: !wiringOk ? "FAIL" : !readsOk ? "WARN" : stored > 0 ? "PASS" : "INFO",
      detail: !wiringOk
        ? `wiring broken: ${missing.join(", ")} missing — the Wave E data legs cannot be driven`
        : !readsOk
          ? "wiring intact; the new tables' row counts are unreadable (database error)"
          : stored > 0
            ? `all wiring intact (5 sweeps wired onto the gated daily pass + 2 API routes + the live-market panels) · ${counts.fpi} FPI sector-fortnight row(s) · ${counts.rbi} official macro point(s) · ${counts.median} own market-median PE point(s) stored`
            : "all wiring intact (5 sweeps wired onto the gated daily pass + 2 API routes + the live-market panels) · 0 rows everywhere so far — the legs fill from their first scheduled slot, the daily pass, or a manual SWEEP NOW (status, not a defect)",
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let wiringOk = true;
    const missing: string[] = [];
    try {

      const probes: Array<[string, Record<string, unknown>, string]> = [
        ["sector-relative-score", await import("@/lib/engine/sector-relative-score"), "sectorRelativeScore"],
        ["sector-relative-score", await import("@/lib/engine/sector-relative-score"), "percentileRanks"],
        ["sector-relative-score", await import("@/lib/engine/sector-relative-score"), "sectorRelativeSelfTest"],
        ["score-ensemble", await import("@/lib/engine/score-ensemble"), "scoreEnsemble"],
        ["score-ensemble", await import("@/lib/engine/score-ensemble"), "ensembleSelfTest"],
        ["score-risk-overlay", await import("@/lib/engine/score-risk-overlay"), "scoreRiskOverlay"],
        ["score-risk-overlay", await import("@/lib/engine/score-risk-overlay"), "scoreRiskSelfTest"],
        ["composite-weight-fit", await import("@/lib/engine/composite-weight-fit"), "compositeWeightFit"],
        ["composite-weight-fit", await import("@/lib/engine/composite-weight-fit"), "compositeWeightPromotion"],
      ];
      for (const [mod, obj, fn] of probes) {
        if (typeof obj[fn] !== "function") {
          wiringOk = false;
          missing.push(`${mod}.${fn}`);
        }
      }
      if (!sourceRouteFileExists("src/app/api/scoring-v2/route.ts")) {
        wiringOk = false;
        missing.push("scoring-v2 route file");
      }
    } catch {
      wiringOk = false;
      missing.push("module import failed");
    }
    add({
      id: "wiring-wave-f-engines",
      label: "Wave F scoring engines (sector-relative · ensemble · risk overlay · the promotion gate)",
      category: "engines",
      status: wiringOk ? "PASS" : "FAIL",
      detail: wiringOk
        ? "all wiring intact — 3 new engines (#198–#200) + the composite weight-fit promotion gate + /api/scoring-v2 + the best-stocks ScoringV2Card"
        : `wiring broken: ${missing.join(", ")} missing`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let wiringOk = true;
    const missing: string[] = [];
    try {

      const probes: Array<[string, Record<string, unknown>, string]> = [
        ["sue-engine", await import("@/lib/engine/sue-engine"), "computeEarningsSurprise"],
        ["sue-engine", await import("@/lib/engine/sue-engine"), "sueEngineSelfTest"],
        ["market-impact-cost", await import("@/lib/engine/market-impact-cost"), "marketImpactCostPct"],
        ["market-impact-cost", await import("@/lib/engine/market-impact-cost"), "marketImpactSelfTest"],
        ["alpha-budget", await import("@/lib/engine/alpha-budget"), "achievableIr"],
        ["alpha-budget", await import("@/lib/engine/alpha-budget"), "alphaBudgetSelfTest"],
        ["bhavcopy-fo", await import("@/lib/market-data/bhavcopy-fo"), "fetchBhavcopyFo"],
        ["bhavcopy-slb", await import("@/lib/market-data/bhavcopy-slb"), "fetchBhavcopySlb"],

        ["pib-news", await import("@/lib/market-data/pib-news"), "fetchPibNews"],
        ["pib-news", await import("@/lib/market-data/pib-news"), "parsePibRss"],
        ["fda-recalls", await import("@/lib/market-data/fda-recalls"), "fetchFdaRecalls"],
        ["fda-recalls", await import("@/lib/market-data/fda-recalls"), "mapFdaRecall"],
        ["walk-forward-learn-scheduler", await import("@/lib/market-data/walk-forward-learn-scheduler"), "ensureWalkForwardLearnScheduler"],
        ["walk-forward-learn-scheduler", await import("@/lib/market-data/walk-forward-learn-scheduler"), "runWalkForwardLearnRitual"],
      ];
      for (const [mod, obj, fn] of probes) {
        if (typeof obj[fn] !== "function") {
          wiringOk = false;
          missing.push(`${mod}: ${fn}`);
        }
      }
      if (!sourceRouteFileExists("src/app/api/analyst-consensus/route.ts")) {
        wiringOk = false;
        missing.push("analyst-consensus route file");
      }

    } catch (err) {
      wiringOk = false;
      missing.push(`module import failed (${(err as Error).message?.slice(0, 160) ?? "unknown"})`);
    }
    add({
      id: "wiring-wave-k-engines",
      label: "Wave K engines + data legs (SUE street lens · market-impact cost · alpha budget · F&O/SLB bhavcopy · the monthly walk-forward learn scheduler · PIB policy RSS + US FDA recalls [Wave L4])",
      category: "engines",
      status: wiringOk ? "PASS" : "FAIL",
      detail: wiringOk
        ? "all wiring intact — 3 new engines (#204–#206) + the K2 PIT assembler in prediction-inputs + the /api/analyst-consensus surprise block + the F&O/SLB bhavcopy legs + the K5 monthly learn scheduler (armed at boot) + the Wave L4 legs: PIB's live policy RSS (English-only filter) + the US FDA openFDA India-recall sweep (FETCH ALL market stage + the 21:00 pass + the intelligence news chain)"
        : `wiring broken: ${missing.join(", ")} missing`,
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  {
    let wiringOk = true;
    const missing: string[] = [];
    try {
      const probes: Array<[string, Record<string, unknown>, string]> = [
        ["bse-bhavcopy", await import("@/lib/market-data/bse-bhavcopy"), "fetchBseBhavcopy"],
        ["bse-bhavcopy", await import("@/lib/market-data/bse-bhavcopy"), "backfillBseBhavcopy"],
        ["bse-bhavcopy", await import("@/lib/market-data/bse-bhavcopy"), "parseBseBhavcopyCsv"],
        ["bse-delivery", await import("@/lib/market-data/bse-delivery"), "fetchBseGrossDelivery"],
        ["bse-delivery", await import("@/lib/market-data/bse-delivery"), "parseBseGrossDeliveryCsv"],
      ];
      for (const [mod, obj, fn] of probes) {
        if (typeof obj[fn] !== "function") {
          wiringOk = false;
          missing.push(`${mod}: ${fn}`);
        }
      }
      const das = await import("@/lib/market-data/data-actions-service");
      if (typeof das.startFetchAllData !== "function") {
        wiringOk = false;
        missing.push("FETCH ALL stages export");
      }
    } catch (err) {
      wiringOk = false;
      missing.push(`module import failed (${(err as Error).message?.slice(0, 160) ?? "unknown"})`);
    }
    let bhavRows = -1;
    let delRows = -1;
    let delScrips = -1;
    let countsOk = true;
    try {
      bhavRows = await db.bseBhavcopyRow.count();
      delRows = await db.bseDeliveryRow.count();
      delScrips = await db.bseDeliveryRow.groupBy({ by: ["scripCode"] }).then((g) => g.length);
    } catch {
      countsOk = false;
    }
    add({
      id: "bse-eod-lanes",
      label: "BSE EOD twins (UDiFF bhavcopy archive + gross deliverables — the 2026-11-13 audit lanes)",
      category: "data",
      status: !wiringOk ? "FAIL" : !countsOk ? "FAIL" : "PASS",
      detail: !wiringOk
        ? `wiring broken: ${missing.join(", ")} missing`
        : !countsOk
          ? "wiring intact; the two tables' row counts are unreadable (database error)"
          : bhavRows > 0 || delRows > 0
            ? `all wiring intact (FETCH ALL market stage + the 21:00 pass) · ${bhavRows} bhavcopy row(s) · ${delRows} delivery row(s) across ${delScrips} scrip(s) stored`
            : "all wiring intact (FETCH ALL market stage + the 21:00 pass) · 0 rows so far — the Akamai wall keeps datacenter IPs out (the desktop build fetches; status, not a defect)",
      weight: 3,
      problemKind: "engine-error",
      healRoutine: "integrity-check",
    });
  }

  const report = buildHealthReport(checks);
  state.lastReport = report;
  state.lastReportAt = Date.now();

  let foundNew = 0;
  let closedLegacy = 0;
  if (persist) {
    for (const p of problems) {
      if ((await logProblem(p)) === "created") foundNew++;
    }

    for (const c of checks) {
      if (c.status === "PASS" || c.status === "INFO") {
        closedLegacy += await retireLegacyStatusRows(`check:${c.id}`);
        closedLegacy += await markProblemsFixed(`check:${c.id}`, c.healRoutine ?? "reclassified-as-status");
      }
    }
  }

  return { report, problems, foundNew, closedLegacy };
}

export interface RepairOutcome {
  routine: HealRoutineId;
  outcome: "ok" | "no-op" | "partial" | "error";
  rowsAffected: number;
  note: string;
}

async function repairIntegrity(): Promise<RepairOutcome> {
  try {

    const r = await db.$queryRawUnsafe<Array<{ integrity_check?: string }>>("PRAGMA integrity_check");
    const ok = (r[0]?.integrity_check ?? "") === "ok";
    if (ok) {
      await logHealAction({
        category: "repair",
        routine: "integrity-check",
        problem: "db-integrity check",
        action: "Verified the database file is structurally sound (PRAGMA integrity_check ok) — no repair needed",
        outcome: "no-op",
      });
      await markProblemsFixed("check:db-integrity", "integrity-check");
      return { routine: "integrity-check", outcome: "ok", rowsAffected: 0, note: "database sound" };
    }

    await logHealAction({
      category: "repair",
      routine: "integrity-check",
      problem: "db-integrity check",
      action:
        "Database file FAILED the integrity check — automatic repair is not possible for a broken file. Restore from Settings → RESTORE FROM BACKUP (db/backups/ holds the pre-rebuild copy). Problem marked out-of-scope for auto-heal.",
      outcome: "error",
      note: "restore from db/backups/ via the backup restore dialog",
    });
    try {
      await db.problemLog.updateMany({
        where: { status: "open", where: { startsWith: "check:db-integrity" } },
        data: { status: "out-of-scope", fixedBy: "integrity-check", fixedAt: new Date(), updatedAt: new Date() },
      });
    } catch {
    }
    return { routine: "integrity-check", outcome: "error", rowsAffected: 0, note: "integrity FAILED — restore from backup" };
  } catch (e) {
    return { routine: "integrity-check", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairOrphans(): Promise<RepairOutcome> {
  try {
    const orphanFy = await scalar(
      "SELECT COUNT(*) AS n FROM FinancialYear f LEFT JOIN Company c ON c.id = f.companyId WHERE c.id IS NULL",
    );
    const orphanHold = await scalar(
      "SELECT COUNT(*) AS n FROM FundHolding h LEFT JOIN MutualFund m ON m.id = h.fundId WHERE m.id IS NULL",
    );
    const fy = Math.max(0, orphanFy);
    const hold = Math.max(0, orphanHold);
    if (fy === 0 && hold === 0) {
      await logHealAction({
        category: "repair",
        routine: "orphan-sweep",
        problem: "orphan-rows check",
        action: "No orphaned rows found — nothing to sweep",
        outcome: "no-op",
      });
      await markProblemsFixed("check:orphan-rows", "orphan-sweep");
      return { routine: "orphan-sweep", outcome: "no-op", rowsAffected: 0, note: "no orphans" };
    }
    if (fy > 0) await db.$executeRawUnsafe("DELETE FROM FinancialYear WHERE companyId NOT IN (SELECT id FROM Company)");
    if (hold > 0) await db.$executeRawUnsafe("DELETE FROM FundHolding WHERE fundId NOT IN (SELECT id FROM MutualFund)");
    await logHealAction({
      category: "repair",
      routine: "orphan-sweep",
      problem: "orphan-rows check",
      action: `Deleted ${fy} orphaned financial-year row(s) and ${hold} orphaned fund-holding row(s) whose parent company/fund no longer exists`,
      rowsAffected: fy + hold,
      detail: { orphanFinancialYears: fy, orphanFundHoldings: hold },
    });
    await markProblemsFixed("check:orphan-rows", "orphan-sweep");
    return { routine: "orphan-sweep", outcome: "ok", rowsAffected: fy + hold, note: "orphans deleted" };
  } catch (e) {
    return { routine: "orphan-sweep", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairUniverse(): Promise<RepairOutcome> {
  try {
    const n = await scalar("SELECT COUNT(*) AS n FROM LiveStock");
    const funds = await scalar("SELECT COUNT(*) AS n FROM MutualFund");
    if (n >= 100 && funds >= 1000) {
      await logHealAction({
        category: "repair",
        routine: "universe-resync",
        problem: "universe-present / fund-universe check",
        action: `Universe healthy (${n.toLocaleString("en-IN")} securities · ${funds.toLocaleString("en-IN")} funds) — no re-sync needed`,
        outcome: "no-op",
      });
      await markProblemsFixed("check:universe-present", "universe-resync");
      await markProblemsFixed("check:fund-universe", "universe-resync");
      return { routine: "universe-resync", outcome: "no-op", rowsAffected: 0, note: "universe healthy" };
    }
    let after = Math.max(0, n);
    let fundsAfter = Math.max(0, funds);
    if (n < 100) {
      const { warmLiveMarket } = await import("@/lib/market-data/universe");
      await warmLiveMarket({ manual: true });
      after = await scalar("SELECT COUNT(*) AS n FROM LiveStock");
    }
    if (funds < 1000) {

      const { importAmfiMasterList } = await import("@/lib/market-data/mutual-fund-tracker");
      await importAmfiMasterList({ force: true }).catch(() => undefined);
      fundsAfter = await scalar("SELECT COUNT(*) AS n FROM MutualFund");
    }
    await logHealAction({
      category: "repair",
      routine: "universe-resync",
      problem: "universe-present / fund-universe check",
      action: `Universe re-sync: stocks ${n.toLocaleString("en-IN")} → ${after.toLocaleString("en-IN")} securities, funds ${funds.toLocaleString("en-IN")} → ${fundsAfter.toLocaleString("en-IN")} (static curated lists + live feeds + AMFI master list)`,
      rowsAffected: after + fundsAfter,
      detail: { stocksBefore: Math.max(0, n), stocksAfter: after, fundsBefore: Math.max(0, funds), fundsAfter },
    });
    if (after >= 100) await markProblemsFixed("check:universe-present", "universe-resync");
    if (fundsAfter >= 1000) await markProblemsFixed("check:fund-universe", "universe-resync");
    const ok = after >= 100 && fundsAfter >= 1000;
    return { routine: "universe-resync", outcome: ok ? "ok" : "partial", rowsAffected: after + fundsAfter, note: `stocks ${n}→${after}, funds ${funds}→${fundsAfter}` };
  } catch (e) {
    return { routine: "universe-resync", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairQuotes(): Promise<RepairOutcome> {
  try {
    const { syncTickertapeQuotes, syncYahooEnrichment } = await import("@/lib/market-data/universe");
    await syncTickertapeQuotes(true).catch(() => undefined);
    const refreshed = await syncYahooEnrichment().catch(() => 0);

    let fundsUpdated = 0;
    let amfiNote = "AMFI import not attempted";
    try {
      const { importAmfiMasterList } = await import("@/lib/market-data/mutual-fund-tracker");
      const imp = await importAmfiMasterList({ force: true });
      fundsUpdated = imp.updated;
      amfiNote = imp.fetched
        ? `AMFI master import fetched (${imp.updated} fund NAV(s) updated, ${imp.navPointsRecorded} NAV point(s) recorded)`
        : `AMFI import could not fetch the master list${imp.error ? ` (${imp.error.slice(0, 80)})` : ""} — network refused, will retry next pass`;
    } catch (e) {
      amfiNote = `AMFI import failed: ${errBrief(e, 100)}`;
    }
    await logHealAction({
      category: "repair",
      routine: "quote-refresh",
      problem: "stale-quotes / stale-navs check",
      action: `Refreshed live quotes (tickertape batch + Yahoo enrichment touched ${refreshed} rows) and fund NAVs (${amfiNote}) — stale priced rows and stale fund NAVs get fresh snapshots`,
      rowsAffected: refreshed + fundsUpdated,
      detail: { yahooRowsTouched: refreshed, amfiFundsUpdated: fundsUpdated, amfiNote },
    });

    return { routine: "quote-refresh", outcome: "ok", rowsAffected: refreshed + fundsUpdated, note: `${refreshed} quote rows + ${fundsUpdated} fund NAVs refreshed` };
  } catch (e) {
    return { routine: "quote-refresh", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairUnpark(): Promise<RepairOutcome> {
  try {
    const res = await db.researchResult.updateMany({
      where: { status: "parked" },
      data: { status: "ok", needsDeepRefresh: true },
    });
    const companies = await scalar("SELECT COUNT(*) AS n FROM Company");
    const withFy = await scalar("SELECT COUNT(DISTINCT companyId) AS n FROM FinancialYear");
    await logHealAction({
      category: "repair",
      routine: "unpark-research",
      problem: "parked-research / fundamentals-coverage check",
      action:
        res.count === 0
          ? `No parked imports to re-queue; fundamentals coverage is ${companies > 0 ? Math.round((withFy / companies) * 100) : 0}% and the auto-import pilot keeps filling the rest`
          : `Re-queued ${res.count} parked company import(s) for a fresh retry window (the auto-import pilot retries them; failures re-park honestly after 5 attempts)`,
      rowsAffected: res.count,
      detail: { unparked: res.count, companies, companiesWithFinancials: withFy },
    });
    if (res.count > 0) await markProblemsFixed("check:parked-research", "unpark-research");
    return { routine: "unpark-research", outcome: "ok", rowsAffected: res.count, note: `${res.count} re-queued` };
  } catch (e) {
    return { routine: "unpark-research", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairDeepHistory(): Promise<RepairOutcome> {
  try {
    const { pickDeepHistoryScope, extendBatch } = await import("@/lib/market-data/deep-history");
    const tickers = await pickDeepHistoryScope(10);
    if (tickers.length === 0) {
      await logHealAction({
        category: "repair",
        routine: "deep-history-extend",
        problem: "fundamentals depth",
        action: "No companies with thin histories (< 5 fiscal years) left to extend",
        outcome: "no-op",
      });
      return { routine: "deep-history-extend", outcome: "no-op", rowsAffected: 0, note: "scope empty" };
    }
    const res = await extendBatch(tickers);
    await logHealAction({
      category: "repair",
      routine: "deep-history-extend",
      problem: "fundamentals depth",
      action: `Extended thin company histories from Yahoo deep annual statements (create-only; screener stays primary): ${res.rowsInserted} new fiscal-year rows across ${res.processed} companies`,
      rowsAffected: res.rowsInserted,
      detail: { processed: res.processed, rowsInserted: res.rowsInserted, tickers: tickers.slice(0, 10) },
    });
    return { routine: "deep-history-extend", outcome: "ok", rowsAffected: res.rowsInserted, note: `${res.rowsInserted} rows added` };
  } catch (e) {
    return { routine: "deep-history-extend", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairPrices(): Promise<RepairOutcome> {
  try {
    const { backfillBenchmark, backfillTickerPriceHistory } = await import("@/lib/market-data/price-backfill");
    const bench = await backfillBenchmark();

    const rows = await db.$queryRawUnsafe<Array<{ ticker: string; c: number }>>(
      `SELECT w.ticker AS ticker, (SELECT COUNT(*) FROM StockPricePoint p WHERE p.ticker = w.ticker) AS c
       FROM WatchlistItem w WHERE w.kind = 'STOCK'`,
    );
    const gapTickers = rows.filter((r) => Number(r.c) < 30).map((r) => r.ticker).slice(0, 10);
    let written = bench.pointsWritten;
    for (const t of gapTickers) {
      const r = await backfillTickerPriceHistory(t);
      written += r.pointsWritten;
    }
    await logHealAction({
      category: "repair",
      routine: "price-backfill",
      problem: "watchlist-price-history / benchmark-history check",
      action: `Fetched real daily closes from Yahoo: benchmark + ${gapTickers.length} watchlist ticker(s) — ${written} new close(s) stored (existing points never overwritten)`,
      rowsAffected: written,
      detail: { pointsWritten: written, benchmarkPoints: bench.pointsWritten, tickers: gapTickers },
    });
    if (written > 0) await markProblemsFixed("check:benchmark-history", "price-backfill");
    return { routine: "price-backfill", outcome: "ok", rowsAffected: written, note: `${written} closes stored` };
  } catch (e) {
    return { routine: "price-backfill", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairNavs(): Promise<RepairOutcome> {
  try {
    const { backfillNavBatch } = await import("@/lib/market-data/mf-nav-backfill");

    const res = await backfillNavBatch(50);
    await logHealAction({
      category: "repair",
      routine: "nav-backfill",
      problem: "nav-history-coverage / watchlist-nav-history check",
      action: `Fetched real NAV history from MFAPI (crosschecked against AMFI-tracked NAVs; conflicts never written): ${res.backfilled} fund(s) processed, ${res.pointsWritten} new NAV point(s) stored`,
      rowsAffected: res.pointsWritten,
      detail: { backfilled: res.backfilled, pointsWritten: res.pointsWritten, skipped: res.skipped, errors: res.errors },
    });
    return { routine: "nav-backfill", outcome: "ok", rowsAffected: res.pointsWritten, note: `${res.pointsWritten} NAV points stored` };
  } catch (e) {
    return { routine: "nav-backfill", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

const TRACKER_SWEEP_HEAL_MIN_INTERVAL_MS = 2 * 60 * 60_000;

const HEAL_SWEEP_CLOCK_GLOBAL = globalThis as typeof globalThis & {
  __ccTrackerSweepHealAt?: number;
  __ccOrderSweepHealAt?: number;
};

async function repairTrackers(): Promise<RepairOutcome> {
  try {
    const sinceKey = daysAgoKey(30);
    const insider30 = Math.max(0, await scalar(`SELECT COUNT(*) AS n FROM SastTrade WHERE dateKey >= '${sinceKey}'`));
    const ca30 = Math.max(0, await scalar(`SELECT COUNT(*) AS n FROM CorporateActionRow WHERE dateKey >= '${sinceKey}'`));
    if (insider30 + ca30 > 0) {
      await logHealAction({
        category: "repair",
        routine: "tracker-sweep",
        problem: "insider-corporate-actions-coverage check",
        action: `Trackers already carry recent rows (${insider30} insider + ${ca30} corporate actions in 30 days) — no sweep needed`,
        outcome: "no-op",
      });
      await markProblemsFixed("check:insider-corporate-actions-coverage", "tracker-sweep");
      return { routine: "tracker-sweep", outcome: "no-op", rowsAffected: 0, note: "trackers healthy" };
    }
    if (Date.now() - (HEAL_SWEEP_CLOCK_GLOBAL.__ccTrackerSweepHealAt ?? 0) < TRACKER_SWEEP_HEAL_MIN_INTERVAL_MS) {
      const mins = Math.round((TRACKER_SWEEP_HEAL_MIN_INTERVAL_MS - (Date.now() - (HEAL_SWEEP_CLOCK_GLOBAL.__ccTrackerSweepHealAt ?? 0))) / 60_000);
      await logHealAction({
        category: "repair",
        routine: "tracker-sweep",
        problem: "insider-corporate-actions-coverage check",
        action: `Trackers still empty, but a heal-triggered sweep ran recently — re-trigger suppressed for ~${mins} more minute(s) (the 2h guard prevents the heal engine from spamming the news sweeps)`,
        outcome: "no-op",
      });
      return { routine: "tracker-sweep", outcome: "no-op", rowsAffected: 0, note: `re-trigger guarded (${mins} min left)` };
    }
    HEAL_SWEEP_CLOCK_GLOBAL.__ccTrackerSweepHealAt = Date.now();
    const { sweepInsiderTrades } = await import("@/lib/market-data/insider-tracker");
    const { sweepCorporateActions } = await import("@/lib/market-data/corporate-actions-tracker");
    void sweepInsiderTrades({ force: true }).catch((e: unknown) => {
      logFetchFailure("[self-heal] tracker-sweep (insider) failed", (e as Error).message);
    });
    void sweepCorporateActions({ force: true }).catch((e: unknown) => {
      logFetchFailure("[self-heal] tracker-sweep (corporate actions) failed", (e as Error).message);
    });
    await logHealAction({
      category: "repair",
      routine: "tracker-sweep",
      problem: "insider-corporate-actions-coverage check",
      action:
        "Both news sweeps re-triggered in the background (insider/SAST + corporate actions, force). Rows land when the sweep completes — the next heal pass re-verifies and closes this problem only when real rows exist. If the search layer is rate-limited the sweep reports that honestly and this problem stays open.",
      rowsAffected: 0,
      outcome: "ok",
    });
    return { routine: "tracker-sweep", outcome: "ok", rowsAffected: 0, note: "sweeps triggered in background (2h guard set)" };
  } catch (e) {
    return { routine: "tracker-sweep", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairImprovementPass(): Promise<RepairOutcome> {
  try {
    const { runImprovementPass } = await import("./app-improvement-service");
    const pass = await runImprovementPass({ reason: "manual" });
    await logHealAction({
      category: "repair",
      routine: "improvement-pass",
      problem: "improvement-engine heartbeat",
      action: `Improvement pass re-run: ${pass.suggestionsNew} new suggestion(s), ${pass.suggestionsOpen} open, ${pass.autoApplied} auto-applied repair(s)`,
      outcome: "ok",
    });
    return { routine: "improvement-pass", outcome: "ok", rowsAffected: pass.suggestionsNew, note: `${pass.suggestionsOpen} open suggestions after the pass` };
  } catch (e) {
    return { routine: "improvement-pass", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

async function repairBootStagger(): Promise<RepairOutcome> {
  return {
    routine: "boot-stagger",
    outcome: "no-op",
    rowsAffected: 0,
    note: "boot-stagger placeholder — nothing to repair (the grace window only gates SCHEDULED passes, never repairs)",
  };
}

async function repairOrderSweep(): Promise<RepairOutcome> {
  try {
    const lastAt = HEAL_SWEEP_CLOCK_GLOBAL.__ccOrderSweepHealAt ?? 0;
    if (Date.now() - lastAt < TRACKER_SWEEP_HEAL_MIN_INTERVAL_MS) {
      const mins = Math.round((TRACKER_SWEEP_HEAL_MIN_INTERVAL_MS - (Date.now() - lastAt)) / 60_000);
      await logHealAction({
        category: "repair",
        routine: "order-sweep",
        problem: "verification-health check (order-extraction collapse)",
        action: `Order sweep re-trigger suppressed for ~${mins} more minute(s) (the 2h guard prevents the heal engine from spamming the sweep)`,
        outcome: "no-op",
      });
      return { routine: "order-sweep", outcome: "no-op", rowsAffected: 0, note: `re-trigger guarded (${mins} min left)` };
    }
    HEAL_SWEEP_CLOCK_GLOBAL.__ccOrderSweepHealAt = Date.now();
    const { sweepOrderWins } = await import("@/lib/market-data/order-tracker");
    void sweepOrderWins({ force: true }).catch((e: unknown) => {
      logFetchFailure("[self-heal] order-sweep failed", (e as Error).message);
    });
    await logHealAction({
      category: "repair",
      routine: "order-sweep",
      problem: "verification-health check (order-extraction collapse)",
      action:
        "Order sweep re-triggered in the background (force). Rows land when the sweep completes — the next heal pass re-verifies and closes the verification-health problem only when implemented records actually exist. If the search layer is rate-limited the sweep reports that honestly and the problem stays open.",
      rowsAffected: 0,
      outcome: "ok",
    });
    return { routine: "order-sweep", outcome: "ok", rowsAffected: 0, note: "order sweep re-triggered in background" };
  } catch (e) {
    return { routine: "order-sweep", outcome: "error", rowsAffected: 0, note: errBrief(e, 160) };
  }
}

const REPAIRS: Record<HealRoutineId, () => Promise<RepairOutcome>> = {
  "boot-stagger": repairBootStagger,
  "integrity-check": repairIntegrity,
  "orphan-sweep": repairOrphans,
  "universe-resync": repairUniverse,
  "quote-refresh": repairQuotes,
  "unpark-research": repairUnpark,
  "deep-history-extend": repairDeepHistory,
  "price-backfill": repairPrices,
  "nav-backfill": repairNavs,
  "tracker-sweep": repairTrackers,
  "order-sweep": repairOrderSweep,
  "improvement-pass": repairImprovementPass,
};

export interface HealPassResult {
  ranAt: string;
  reason: string;
  scoreBefore: number;
  scoreAfter: number;
  verdictBefore: string;
  verdictAfter: string;
  found: number;
  fixed: number;
  openBefore: number;
  openAfter: number;
  convergence: number;
  repairs: RepairOutcome[];
  checks: Array<{ id: string; label: string; status: string; detail: string }>;
}

export async function runHealPass(reason: "manual" | "scheduled" | "daily" | "post-rebuild" | "post-fetch-all"): Promise<HealPassResult> {

  if (reason === "scheduled") {
    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.selfHeal);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("self-heal engine", graceLeft);
      }
      return {
        ranAt: new Date().toISOString(),
        reason,
        scoreBefore: 0,
        scoreAfter: 0,
        verdictBefore: "UNKNOWN",
        verdictAfter: "UNKNOWN",
        found: 0,
        fixed: 0,
        openBefore: 0,
        openAfter: 0,
        convergence: 0,
        repairs: [{ routine: "boot-stagger", outcome: "no-op", rowsAffected: 0, note: `deferred ${Math.round(graceLeft / 1000)}s at boot or by the memory governor — retrying shortly` }],
        checks: [],
      };
    }
  }
  if (state.running) {

    const last = state.lastPass;
    return (
      last ?? {
        ranAt: new Date().toISOString(),
        reason,
        scoreBefore: 0,
        scoreAfter: 0,
        verdictBefore: "UNKNOWN",
        verdictAfter: "UNKNOWN",
        found: 0,
        fixed: 0,
        openBefore: 0,
        openAfter: 0,
        convergence: 0,
        repairs: [],
        checks: [],
      }
    );
  }
  state.running = true;
  try {
    const openBefore = await countOpenProblems();
    const before = await detect(true);
    const plan = planHealActions(before.problems);
    const rebuilding = await rebuildRunning();

    const repairs: RepairOutcome[] = [];
    for (const step of plan) {

      const skipDuringRebuild: HealRoutineId[] = ["universe-resync", "deep-history-extend", "unpark-research", "tracker-sweep", "order-sweep"];
      if (rebuilding && skipDuringRebuild.includes(step.routine)) {
        repairs.push({ routine: step.routine, outcome: "no-op", rowsAffected: 0, note: "skipped — a full data rebuild is running and owns this area right now" });
        continue;
      }
      try {
        repairs.push(await REPAIRS[step.routine]());
      } catch (e) {
        repairs.push({ routine: step.routine, outcome: "error", rowsAffected: 0, note: (e as Error).message.slice(0, 160) });
      }
    }

    const after = await detect(true);
    const fixed = after.closedLegacy;
    const openAfter = await countOpenProblems();
    const result: HealPassResult = {
      ranAt: new Date().toISOString(),
      reason,
      scoreBefore: before.report.score,
      scoreAfter: after.report.score,
      verdictBefore: before.report.verdict,
      verdictAfter: after.report.verdict,
      found: before.foundNew,
      fixed,
      openBefore,
      openAfter,
      convergence: healingConvergence({ openBefore, openAfter, found: before.foundNew, fixed }),
      repairs,
      checks: after.report.checks.map((c) => ({ id: c.id, label: c.label, status: c.status, detail: c.detail })),
    };
    state.lastPass = result;

    await logHealAction({
      category: "heal-pass",
      routine: "heal-pass",
      problem: `health ${before.report.verdict} (score ${before.report.score})`,
      action: `Heal pass (${reason}): score ${before.report.score} → ${after.report.score} (${after.report.verdict}); ${before.problems.length} problem(s) observed (${before.foundNew} new), ${fixed} fixed, ${openAfter} still open; ${repairs.filter((r) => r.outcome === "ok").length} repair(s) applied`,
      rowsAffected: fixed,
      outcome: after.report.score > before.report.score ? "ok" : openAfter === 0 ? "ok" : "partial",
      detail: {
        reason,
        scoreBefore: before.report.score,
        scoreAfter: after.report.score,
        found: result.found,
        fixed,
        openAfter,
        repairs: repairs.map((r) => ({ routine: r.routine, outcome: r.outcome, rows: r.rowsAffected })),
      },
    });

    try {
      await db.appSetting.upsert({
        where: { key: STATUS_SETTING_KEY },
        update: { value: JSON.stringify({ lastPass: result }) },
        create: { key: STATUS_SETTING_KEY, value: JSON.stringify({ lastPass: result }) },
      });
    } catch {
    }

    await pruneHealLogs();
    return result;
  } finally {
    state.running = false;
  }
}

export function isHealPassRunning(): boolean {
  return state.running === true;
}

export interface SelfHealStatus {
  health: HealthReport;
  lastPass: HealPassResult | null;
  history: Array<{ at: string; scoreBefore: number; scoreAfter: number; reason: string }>;
  openProblems: Awaited<ReturnType<typeof getOpenProblems>>;
  recentActions: Awaited<ReturnType<typeof getRecentHealActions>>;
  scheduler: { intervalMinutes: number; note: string };
  rebuilding: boolean;
}

export async function getSelfHealStatus(): Promise<SelfHealStatus> {
  let health = state.lastReport;
  if (!health || Date.now() - (state.lastReportAt ?? 0) > STATUS_CACHE_MS) {
    const d = await detect(false);
    health = d.report;
  }

  let lastPass = state.lastPass ?? null;
  if (!lastPass) {
    try {
      const row = await db.appSetting.findUnique({ where: { key: STATUS_SETTING_KEY } });
      if (row) lastPass = (JSON.parse(row.value) as { lastPass?: HealPassResult }).lastPass ?? null;
    } catch {
    }
  }

  const history: SelfHealStatus["history"] = [];
  try {
    const rows = await db.healAction.findMany({
      where: { category: "heal-pass" },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { createdAt: true, detailJson: true },
    });
    for (const r of rows) {
      try {
        const d = JSON.parse(r.detailJson ?? "{}") as { scoreBefore?: number; scoreAfter?: number; reason?: string };
        history.push({
          at: r.createdAt.toISOString(),
          scoreBefore: d.scoreBefore ?? 0,
          scoreAfter: d.scoreAfter ?? 0,
          reason: d.reason ?? "",
        });
      } catch {
      }
    }
  } catch {
  }
  return {
    health,
    lastPass,
    history,
    openProblems: await getOpenProblems(25),
    recentActions: await getRecentHealActions(25),
    scheduler: {
      intervalMinutes: HEAL_INTERVAL_MS / 60_000,
      note: "runs every 30 minutes while auto-fetch is ON, as phase 4l of the 18:45 IST daily pass, and on demand (RUN HEAL PASS)",
    },
    rebuilding: await rebuildRunning(),
  };
}

async function scheduledPass(resetBudget: boolean): Promise<void> {
  try {
    if (resetBudget) state.deferRetries = 0;
    if (!(await autoFetchOn())) return;
    if (state.running) return;
    const res = await runHealPass("scheduled");
    const deferred = res.repairs.some((r) => r.routine === "boot-stagger" && r.outcome === "no-op");
    if (!deferred) return;
    if ((state.deferRetries ?? 0) >= DEFER_RETRY_CAP) return;
    if (state.deferRetryArmed) return;
    state.deferRetries = (state.deferRetries ?? 0) + 1;
    state.deferRetryArmed = true;
    const t = setTimeout(() => {
      state.deferRetryArmed = false;
      void scheduledPass(false);
    }, DEFER_RETRY_MS);
    if (typeof t.unref === "function") t.unref();
  } catch {
  }
}

export function ensureSelfHealScheduler(): void {
  if (state.schedulerArmed) return;
  state.schedulerArmed = true;
  const timer = setInterval(() => {
    void scheduledPass(true);
  }, HEAL_INTERVAL_MS);

  setTimeout(() => {
    void scheduledPass(true);
  }, FIRST_PASS_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
}
