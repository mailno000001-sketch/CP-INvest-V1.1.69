import { db } from "@/lib/db";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { buildStockInput } from "@/lib/prediction-inputs";
import { predictForward } from "@/lib/engine/forward-prediction";
import { computeRiskAnalytics } from "@/lib/engine/risk-analytics";
import { computeTechnicalAnalysis } from "@/lib/engine/technical-analysis";
import { buildExitSignal, type ExitSignalResult } from "@/lib/engine/exit-signals";
import { persistExitSignalReads, gradeDueSignalOutcomes, type ExitSignalLedgerItem } from "@/lib/signal-ledger-service";
import { buildTickerContext, validThesisStatus } from "@/lib/exit-signal-context";
import { persistFundLongProjection } from "@/lib/fund-projection-compute";
import { sweepMarketFlows } from "./market-flow";
import { sweepGsecYield } from "./market-indicators";
import { sweepSurveillance } from "./surveillance";
import { sweepAnalystEstimates } from "./analyst-estimates";
import { writeMasterEvidenceStore } from "./master-evidence-store";
import {
  backfillTickerPriceHistory,
  backfillBenchmark,
  MIN_POINTS_FOR_RISK,
} from "./price-backfill";
import { errBrief } from "./problem-log";

const RUN_UTC_HOUR = 15;
const RUN_UTC_MIN = 30;
const IST_OFFSET_MS = 5.5 * 3600_000;

const SCHED_TICK_MS = 10 * 60_000;

const TOP_MCAP_LIMIT = 200;

const MAX_NEW_BACKFILLS_PER_PASS = 50;

const STATUS_SETTING_KEY = "engine-refresh.status";

export interface EngineRefreshPassResult {
  ranAt: string;
  reason: "manual" | "scheduled";
  dateKey: string;
  durationMs: number;
  scope: {
    tickers: number;
    watchedStocks: number;
    holdings: number;
    topMcap: number;
    watchedFunds: number;
  };

  predictions: { computed: number; usable: number; insufficient: number; errors: number };

  riskAndTechnicals: { computed: number; insufficient: number; backfilled: number; errors: number };

  exitSignals: { items: number; holdings: number; watchlist: number; degraded: number; bySignal: Record<string, number> };

  fundProjections: { funds: number; persisted: number; failed: number; errors: string[] };

  marketSweeps: {
    flows: { ok: boolean; rows: number; note: string };
    gsec: { ok: boolean; yieldPct: number | null; note: string };
    surveillance: { ok: boolean; flags: number; note: string };
    estimates: { processed: number; written: number; note: string };

    macro: { ok: number; failed: number; note: string };

    backfill: { ok: number; failed: number; note: string };
    benchmark: { ok: boolean; points: number; note: string };

    broader: { ok: number; failed: number; note: string };
    valuation: { ok: boolean; pe: number | null; note: string };

    indiaVix: { ok: boolean; points: number; note: string };
    delivery: { ok: boolean; rows: number; note: string };

    archive: { ok: boolean; rows: number; note: string };

    optionsOi: { ok: boolean; pcr: number | null; note: string };
    foBhavcopy: { ok: boolean; rows: number; note: string };
    slbBhavcopy: { ok: boolean; rows: number; note: string };

    fdaRecalls: { ok: boolean; rows: number; note: string };

    fdaApprovals: { ok: boolean; rows: number; note: string };
    fnoBanList: { ok: boolean; rows: number; note: string };
    bseCorpCalendar: { ok: boolean; rows: number; note: string };

    sectorIndexLevels: { ok: boolean; rows: number; note: string };
    participantOi: { ok: boolean; rows: number; note: string };

    dividendHistory: { ok: boolean; rows: number; note: string };
    gsecCurve: { ok: boolean; series: string[]; note: string };
    balanceSheet: { ok: boolean; rows: number; note: string };

    breadth: { ok: boolean; composite: number | null; note: string };

    fpiSector: { ok: boolean; rows: number; note: string };
    rbiOfficial: { ok: boolean; note: string };
    boardMeetings: { ok: boolean; rows: number; note: string };
    valuationHistory: { ok: boolean; rows: number; note: string };

    depositoryStats: { ok: boolean; rows: number; note: string };
    gstEway: { ok: boolean; rows: number; note: string };
    bseResults: { ok: boolean; rows: number; note: string };
    allIndicesValuation: { ok: boolean; rows: number; note: string };

    bseBhavcopy: { ok: boolean; rows: number; note: string };
    bseDelivery: { ok: boolean; rows: number; note: string };
  };
  error: string | null;
}

interface ServiceState {
  running: boolean;
  lastPass: EngineRefreshPassResult | null;
  lastPassAt: number | null;
  lastRunDateKey: string | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const G = globalThis as unknown as { __engineRefresh?: ServiceState };
const state: ServiceState = (G.__engineRefresh ??= {
  running: false,
  lastPass: null,
  lastPassAt: null,
  lastRunDateKey: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function __resetEngineRefreshStateForTests(): void {
  state.running = false;
  state.lastPass = null;
  state.lastPassAt = null;
  state.lastRunDateKey = null;
  state.timerArmed = false;
  if (state.timer != null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  state.nextRunAt = null;
}

let clockOverrideMs: number | null = null;
export function __setEngineRefreshClockForTests(nowMs: number | null): void {
  clockOverrideMs = nowMs;
}

function clockNow(): number {
  return clockOverrideMs ?? Date.now();
}

function istDateKey(now: number = clockNow()): string {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function todaysScheduledRun(now: number = clockNow()): number {
  const ist = new Date(now + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), RUN_UTC_HOUR, RUN_UTC_MIN);
}

export async function collectEngineRefreshScope(): Promise<{
  watchTickers: string[];
  holdingTickers: string[];
  topMcapTickers: string[];
  fundIds: string[];
}> {

  let scopeErrors = 0;
  const [watchRows, holdingRows, topRows, fundRows] = await Promise.all([
    db.watchlistItem
      .findMany({ where: { kind: "STOCK" }, select: { ticker: true }, orderBy: { addedAt: "asc" } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ ticker: string }>;
      }),
    db.holding
      .findMany({ select: { company: { select: { ticker: true } } } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ company: { ticker: string | null } | null }>;
      }),
    db.company
      .findMany({
        where: { marketCapCr: { not: null } },
        orderBy: { marketCapCr: "desc" },
        take: TOP_MCAP_LIMIT,
        select: { ticker: true },
      })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ ticker: string }>;
      }),
    db.watchlistItem
      .findMany({ where: { kind: "FUND" }, select: { ticker: true }, orderBy: { addedAt: "asc" } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ ticker: string }>;
      }),
  ]);

  const watchTickers = watchRows.map((w) => w.ticker).filter((t): t is string => Boolean(t));
  const holdingTickers = holdingRows
    .map((h) => h.company?.ticker ?? null)
    .filter((t): t is string => Boolean(t));
  const topMcapTickers = topRows.map((r) => r.ticker);
  const fundIds = fundRows.map((f) => f.ticker).filter((t): t is string => Boolean(t));
  if (
    scopeErrors > 0 &&
    watchTickers.length + holdingTickers.length + topMcapTickers.length + fundIds.length === 0
  ) {
    throw new Error(
      "scope queries failed and every scope list is empty — database unavailable, the pass is NOT marked done (next heartbeat retries)",
    );
  }
  return { watchTickers, holdingTickers, topMcapTickers, fundIds };
}

export async function runEngineRefreshPass(
  opts: { reason: "manual" | "scheduled" } = { reason: "manual" },
): Promise<EngineRefreshPassResult> {
  if (state.running) {
    return (
      state.lastPass ?? {
        ranAt: new Date().toISOString(),
        reason: opts.reason,
        dateKey: istDateKey(),
        durationMs: 0,
        scope: { tickers: 0, watchedStocks: 0, holdings: 0, topMcap: 0, watchedFunds: 0 },
        predictions: { computed: 0, usable: 0, insufficient: 0, errors: 0 },
        riskAndTechnicals: { computed: 0, insufficient: 0, backfilled: 0, errors: 0 },
        exitSignals: { items: 0, holdings: 0, watchlist: 0, degraded: 0, bySignal: {} },
        fundProjections: { funds: 0, persisted: 0, failed: 0, errors: [] },
        marketSweeps: {
          flows: { ok: false, rows: 0, note: "pass already running — previous result returned" },
          gsec: { ok: false, yieldPct: null, note: "" },
          surveillance: { ok: false, flags: 0, note: "" },
          estimates: { processed: 0, written: 0, note: "" },
          macro: { ok: 0, failed: 0, note: "" },
          backfill: { ok: 0, failed: 0, note: "" },
          benchmark: { ok: false, points: 0, note: "" },
          broader: { ok: 0, failed: 0, note: "" },
          valuation: { ok: false, pe: null, note: "" },
          indiaVix: { ok: false, points: 0, note: "" },
          delivery: { ok: false, rows: 0, note: "" },
          archive: { ok: false, rows: 0, note: "" },
          optionsOi: { ok: false, pcr: null, note: "" },
          foBhavcopy: { ok: false, rows: 0, note: "" },
          slbBhavcopy: { ok: false, rows: 0, note: "" },
          fdaRecalls: { ok: false, rows: 0, note: "" },
          fdaApprovals: { ok: false, rows: 0, note: "" },
          fnoBanList: { ok: false, rows: 0, note: "" },
          bseCorpCalendar: { ok: false, rows: 0, note: "" },
          sectorIndexLevels: { ok: false, rows: 0, note: "" },
          participantOi: { ok: false, rows: 0, note: "" },
          dividendHistory: { ok: false, rows: 0, note: "" },
          gsecCurve: { ok: false, series: [], note: "" },
          balanceSheet: { ok: false, rows: 0, note: "" },
          breadth: { ok: false, composite: null, note: "" },
          fpiSector: { ok: false, rows: 0, note: "" },
          rbiOfficial: { ok: false, note: "" },
          boardMeetings: { ok: false, rows: 0, note: "" },
          valuationHistory: { ok: false, rows: 0, note: "" },
          depositoryStats: { ok: false, rows: 0, note: "" },
          gstEway: { ok: false, rows: 0, note: "" },
          bseResults: { ok: false, rows: 0, note: "" },
          allIndicesValuation: { ok: false, rows: 0, note: "" },
          bseBhavcopy: { ok: false, rows: 0, note: "" },
          bseDelivery: { ok: false, rows: 0, note: "" },
        },
        error: null,
      }
    );
  }
  state.running = true;
  const startedAt = Date.now();
  const dateKey = istDateKey();
  try {
    const { watchTickers, holdingTickers, topMcapTickers, fundIds } = await collectEngineRefreshScope();

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const t of [...watchTickers, ...holdingTickers, ...topMcapTickers]) {
      const key = t.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    }

    const predictions = { computed: 0, usable: 0, insufficient: 0, errors: 0 };
    const riskAndTechnicals = { computed: 0, insufficient: 0, backfilled: 0, errors: 0 };
    let backfillBudget = MAX_NEW_BACKFILLS_PER_PASS;
    let benchmarkBackfilled = false;

    const marketSweeps: EngineRefreshPassResult["marketSweeps"] = {
      flows: { ok: false, rows: 0, note: "" },
      gsec: { ok: false, yieldPct: null, note: "" },
      surveillance: { ok: false, flags: 0, note: "" },
      estimates: { processed: 0, written: 0, note: "" },
      macro: { ok: 0, failed: 0, note: "" },
      backfill: { ok: 0, failed: 0, note: "" },
      benchmark: { ok: false, points: 0, note: "" },

      broader: { ok: 0, failed: 0, note: "" },
      valuation: { ok: false, pe: null, note: "" },
      indiaVix: { ok: false, points: 0, note: "" },
      delivery: { ok: false, rows: 0, note: "" },
      archive: { ok: false, rows: 0, note: "" },

      optionsOi: { ok: false, pcr: null, note: "" },
      foBhavcopy: { ok: false, rows: 0, note: "" },
      slbBhavcopy: { ok: false, rows: 0, note: "" },
      fdaRecalls: { ok: false, rows: 0, note: "" },
      fdaApprovals: { ok: false, rows: 0, note: "" },
      fnoBanList: { ok: false, rows: 0, note: "" },
      bseCorpCalendar: { ok: false, rows: 0, note: "" },

      sectorIndexLevels: { ok: false, rows: 0, note: "" },
      participantOi: { ok: false, rows: 0, note: "" },

      dividendHistory: { ok: false, rows: 0, note: "" },
      gsecCurve: { ok: false, series: [], note: "" },
      balanceSheet: { ok: false, rows: 0, note: "" },
      breadth: { ok: false, composite: null, note: "" },

      fpiSector: { ok: false, rows: 0, note: "" },
      rbiOfficial: { ok: false, note: "" },
      boardMeetings: { ok: false, rows: 0, note: "" },
      valuationHistory: { ok: false, rows: 0, note: "" },
      depositoryStats: { ok: false, rows: 0, note: "" },
      gstEway: { ok: false, rows: 0, note: "" },
      bseResults: { ok: false, rows: 0, note: "" },
      allIndicesValuation: { ok: false, rows: 0, note: "" },
      bseBhavcopy: { ok: false, rows: 0, note: "" },
      bseDelivery: { ok: false, rows: 0, note: "" },
    };
    try {
      const f = await sweepMarketFlows();
      marketSweeps.flows = { ok: f.ok, rows: f.rowsWritten, note: f.note.slice(0, 120) };
    } catch (e) {
      marketSweeps.flows.note = errBrief(e, 120);
    }
    try {
      const g = await sweepGsecYield();
      marketSweeps.gsec = { ok: g.ok, yieldPct: g.yieldPct, note: g.note.slice(0, 120) };
    } catch (e) {
      marketSweeps.gsec.note = errBrief(e, 120);
    }
    try {
      const s = await sweepSurveillance();
      marketSweeps.surveillance = { ok: s.ok, flags: s.written, note: s.note.slice(0, 120) };
    } catch (e) {
      marketSweeps.surveillance.note = errBrief(e, 120);
    }
    try {
      const est = await sweepAnalystEstimates(ordered.slice(0, 50));
      marketSweeps.estimates = { processed: est.processed, written: est.written, note: est.note.slice(0, 120) };
    } catch (e) {
      marketSweeps.estimates.note = errBrief(e, 120);
    }

    try {
      const { sweepMacroSeries } = await import("./market-indicators");
      const macro = await sweepMacroSeries();
      const ok = macro.filter((m) => m.ok).length;
      marketSweeps.macro = {
        ok,
        failed: macro.length - ok,
        note: macro.map((m) => `${m.name}:${m.ok ? m.value : "FAILED"}`).join(" ").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.macro.note = errBrief(e, 120);
    }

    try {
      const { backfillMacroHistoryFromFred, backfillGoldHistoryFromYahoo } = await import("./market-indicators");
      const fredLegs = await backfillMacroHistoryFromFred();
      const goldLeg = await backfillGoldHistoryFromYahoo();
      const all = [
        ...fredLegs.map((f) => ({ name: f.name, ok: f.ok, note: f.note })),
        { name: "GOLD", ok: goldLeg.ok, note: goldLeg.note },
      ];
      const ok = all.filter((a) => a.ok).length;
      marketSweeps.backfill = {
        ok,
        failed: all.length - ok,
        note: all.map((a) => `${a.name}:${a.ok ? "ok" : "FAILED"}`).join(" ").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.backfill.note = errBrief(e, 120);
    }
    try {
      const { fetchBenchmarkIndex } = await import("./benchmark-index");
      const bench = await fetchBenchmarkIndex();
      marketSweeps.benchmark = {
        ok: bench.ok,
        points: bench.pointsStored,
        note: bench.ok ? `${bench.firstDate ?? "?"} → ${bench.lastDate ?? "?"} (+${bench.pointsWritten})` : (bench.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.benchmark.note = errBrief(e, 120);
    }

    try {
      const { fetchBroaderBenchmarks } = await import("./benchmark-broader");
      const legs = await fetchBroaderBenchmarks();
      const ok = legs.filter((l) => l.ok).length;
      marketSweeps.broader = {
        ok,
        failed: legs.length - ok,
        note: legs.map((l) => `${l.symbol.split("_").slice(1).join(" ")}:${l.ok ? l.rowsStored : "FAILED"}`).join(" ").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.broader.note = errBrief(e, 120);
    }

    try {
      const { sweepIndexValuation } = await import("./index-valuation");
      const val = await sweepIndexValuation();
      marketSweeps.valuation = {
        ok: val.ok,
        pe: val.pe,
        note: val.ok ? `PE ${val.pe ?? "—"} (as of ${val.asOf ?? "unparsed"})` : (val.reason ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.valuation.note = errBrief(e, 120);
    }

    try {
      const { sweepFpiSectorFlows } = await import("./fpi-sector-flows");
      const fpi = await sweepFpiSectorFlows();
      marketSweeps.fpiSector = {
        ok: fpi.ok,
        rows: fpi.rowsWritten,
        note: fpi.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.fpiSector.note = errBrief(e, 120);
    }
    try {
      const { sweepRbiOfficialRates } = await import("./rbi-official");
      const rbi = await sweepRbiOfficialRates();
      marketSweeps.rbiOfficial = {
        ok: rbi.ok,
        note: rbi.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.rbiOfficial.note = errBrief(e, 120);
    }
    try {
      const { sweepBoardMeetings } = await import("./board-meetings");
      const bm = await sweepBoardMeetings();
      marketSweeps.boardMeetings = {
        ok: bm.ok,
        rows: bm.rowsWritten,
        note: bm.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.boardMeetings.note = errBrief(e, 120);
    }
    try {
      const { sweepIndexValuationHistory, computeMarketMedianPe } = await import("./index-valuation-history");
      const hist = await sweepIndexValuationHistory();
      const med = await computeMarketMedianPe();
      marketSweeps.valuationHistory = {
        ok: hist.ok || med.ok,
        rows: hist.rowsWritten,
        note: `${hist.note}${hist.note && med.note ? " · " : ""}${med.note}`.slice(0, 160),
      };
    } catch (e) {
      marketSweeps.valuationHistory.note = errBrief(e, 120);
    }

    try {
      const { syncDepositoryStats } = await import("./depository-stats");
      const dep = await syncDepositoryStats();
      marketSweeps.depositoryStats = {
        ok: dep.some((d) => d.ok),
        rows: dep.reduce((n, d) => n + d.rowsWritten, 0),
        note: dep.map((d) => `${d.depository}: ${d.note}`).join(" · ").slice(0, 160),
      };
    } catch (e) {
      marketSweeps.depositoryStats.note = errBrief(e, 120);
    }
    try {
      const { syncGstEwayStats } = await import("./gst-eway-stats");
      const gst = await syncGstEwayStats();
      marketSweeps.gstEway = { ok: gst.ok, rows: gst.rowsWritten, note: gst.note.slice(0, 160) };
    } catch (e) {
      marketSweeps.gstEway.note = errBrief(e, 120);
    }
    try {
      const { sweepBseResultsFilings } = await import("./bse-xbrl-results");
      const bse = await sweepBseResultsFilings();
      marketSweeps.bseResults = { ok: bse.ok, rows: bse.persisted, note: bse.note.slice(0, 160) };
    } catch (e) {
      marketSweeps.bseResults.note = errBrief(e, 120);
    }
    try {
      const { sweepAllIndicesValuationHistory } = await import("./index-valuation-history");
      const all = await sweepAllIndicesValuationHistory();
      marketSweeps.allIndicesValuation = { ok: all.ok, rows: all.rowsWritten, note: all.note.slice(0, 160) };
    } catch (e) {
      marketSweeps.allIndicesValuation.note = errBrief(e, 120);
    }

    try {
      const { backfillBseBhavcopy } = await import("./bse-bhavcopy");
      const bhav = await backfillBseBhavcopy(3);
      marketSweeps.bseBhavcopy = { ok: bhav.ok, rows: bhav.rowsWritten, note: bhav.note.slice(0, 160) };
    } catch (e) {
      marketSweeps.bseBhavcopy.note = errBrief(e, 120);
    }
    try {
      const { fetchBseGrossDelivery } = await import("./bse-delivery");
      const del = await fetchBseGrossDelivery();
      marketSweeps.bseDelivery = { ok: del.ok, rows: del.rowsWritten, note: del.note.slice(0, 160) };
    } catch (e) {
      marketSweeps.bseDelivery.note = errBrief(e, 120);
    }

    try {
      const { sweepIndiaVix } = await import("./market-indicators");
      const vix = await sweepIndiaVix();
      marketSweeps.indiaVix = {
        ok: vix.ok,
        points: vix.pointsStored,
        note: vix.ok ? `${vix.firstDate ?? "?"} → ${vix.lastDate ?? "?"} (latest ${vix.latestValue ?? "?"})` : (vix.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.indiaVix = { ok: false, points: 0, note: errBrief(e, 120) };
    }
    try {
      const { fetchBhavcopyDelivery } = await import("./bhavcopy-delivery");
      const bhav = await fetchBhavcopyDelivery();
      marketSweeps.delivery = {
        ok: bhav.ok,
        rows: bhav.rowsWritten,
        note: (bhav.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.delivery = { ok: false, rows: 0, note: errBrief(e, 120) };
    }

    try {
      const { fetchBhavcopyArchive } = await import("./bhavcopy-archive");
      const arch = await fetchBhavcopyArchive();
      marketSweeps.archive = {
        ok: arch.ok,
        rows: arch.rowsWritten,
        note: (arch.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.archive = { ok: false, rows: 0, note: errBrief(e, 120) };
    }

    try {
      const { sweepOptionsOi } = await import("./options-oi");
      const opt = await sweepOptionsOi("NIFTY");
      marketSweeps.optionsOi = {
        ok: opt.ok,
        pcr: opt.pcr,
        note: (opt.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.optionsOi = { ok: false, pcr: null, note: errBrief(e, 120) };
    }
    try {
      const { fetchBhavcopyFo } = await import("./bhavcopy-fo");
      const fo = await fetchBhavcopyFo();
      marketSweeps.foBhavcopy = {
        ok: fo.ok,
        rows: fo.rowsWritten,
        note: (fo.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.foBhavcopy = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { fetchBhavcopySlb } = await import("./bhavcopy-slb");
      const slb = await fetchBhavcopySlb();
      marketSweeps.slbBhavcopy = {
        ok: slb.ok,
        rows: slb.rowsWritten,
        note: (slb.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.slbBhavcopy = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { fetchFdaRecalls } = await import("./fda-recalls");
      const fda = await fetchFdaRecalls();
      marketSweeps.fdaRecalls = {
        ok: fda.ok,
        rows: fda.rowsWritten,
        note: (fda.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.fdaRecalls = { ok: false, rows: 0, note: errBrief(e, 120) };
    }

    try {
      const { istDateKey } = await import("../engine/order-tracking");
      const { syncFdaApprovals } = await import("./usfda-approvals");

      const fdaA = await syncFdaApprovals(istDateKey(Date.now()));
      marketSweeps.fdaApprovals = {
        ok: fdaA.ok,
        rows: fdaA.rowsWritten,
        note: (fdaA.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.fdaApprovals = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { syncFnoBanList } = await import("./fno-ban-list");
      const ban = await syncFnoBanList();
      marketSweeps.fnoBanList = {
        ok: ban.ok,
        rows: ban.rowsWritten,
        note: (ban.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.fnoBanList = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { syncBseCorpCalendar } = await import("./bse-corp-calendar");
      const bse = await syncBseCorpCalendar();
      marketSweeps.bseCorpCalendar = {
        ok: bse.ok,
        rows: bse.rowsWritten,
        note: (bse.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.bseCorpCalendar = { ok: false, rows: 0, note: errBrief(e, 120) };
    }

    try {
      const { fetchSectorIndexLevels } = await import("./sector-index-levels");
      const sil = await fetchSectorIndexLevels();
      marketSweeps.sectorIndexLevels = {
        ok: sil.ok,
        rows: sil.rowsWritten,
        note: (sil.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.sectorIndexLevels = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { fetchParticipantOi } = await import("./participant-oi");
      const poi = await fetchParticipantOi();
      marketSweeps.participantOi = {
        ok: poi.ok,
        rows: poi.rowsWritten,
        note: (poi.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.participantOi = { ok: false, rows: 0, note: errBrief(e, 120) };
    }

    try {
      const { sweepDividendHistory } = await import("./dividend-history");
      const dh = await sweepDividendHistory(ordered.slice(0, 50));
      marketSweeps.dividendHistory = {
        ok: dh.ok,
        rows: dh.eventsWritten,
        note: dh.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.dividendHistory = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { sweepGsecCurve } = await import("./gsec-curve");
      const gc = await sweepGsecCurve();
      marketSweeps.gsecCurve = {
        ok: gc.ok,
        series: gc.series.filter((s) => s.ok).map((s) => s.name),
        note: gc.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.gsecCurve = { ok: false, series: [], note: errBrief(e, 120) };
    }
    try {
      const { syncQuarterlyBalanceSheetBatch } = await import("./quarterly-balancesheet");
      const bs = await syncQuarterlyBalanceSheetBatch(ordered);
      marketSweeps.balanceSheet = {
        ok: bs.ok,
        rows: bs.written + bs.updated,
        note: bs.note.slice(0, 120),
      };
    } catch (e) {
      marketSweeps.balanceSheet = { ok: false, rows: 0, note: errBrief(e, 120) };
    }
    try {
      const { computeMarketBreadth } = await import("./breadth-compute");
      const breadth = await computeMarketBreadth();
      marketSweeps.breadth = {
        ok: breadth.ok,
        composite: breadth.atlas?.compositePct ?? null,
        note: (breadth.note ?? "").slice(0, 120),
      };
    } catch (e) {
      marketSweeps.breadth = { ok: false, composite: null, note: errBrief(e, 120) };
    }

    try {
      const { freezeQuarterlyEstimate, isQuarterStartDay } = await import("./quarterly-estimate");
      const todayKey = istDateKey();
      if (isQuarterStartDay(todayKey)) {
        const fr = await freezeQuarterlyEstimate();
        console.log(`[engine-refresh] quarterly freeze: ${fr.note}`);
      }
    } catch (e) {
      console.error("[engine-refresh] quarterly freeze failed:", errBrief(e, 120));
    }

    try {
      const w = await writeMasterEvidenceStore();
      const evNote = w.written
        ? `master-evidence store refreshed (${w.mastersWritten} master${w.mastersWritten === 1 ? "" : "s"} written)`
        : `master-evidence refresh: ${(w.reason ?? "not written").slice(0, 90)}`;
      marketSweeps.estimates.note = `${marketSweeps.estimates.note} · ${evNote}`.slice(0, 240);
    } catch (e) {
      marketSweeps.estimates.note = `${marketSweeps.estimates.note} · master-evidence refresh failed: ${errBrief(e, 80)}`.slice(0, 240);
    }

    const benchmarkPoints = await db.stockPricePoint.findMany({
      where: { ticker: "NIFTYBEES" },
      orderBy: { dateKey: "asc" },
      take: 600,

      select: { dateKey: true, close: true, adjustedClose: true },
    });

    for (const ticker of ordered) {

      try {
        const input = await buildStockInput(ticker);
        const p = predictForward(input);
        predictions.computed++;
        if (p.usable) predictions.usable++;
        else predictions.insufficient++;
      } catch (e) {
        predictions.errors++;
        console.error(`[engine-refresh] prediction failed for ${ticker}:`, errBrief(e, 160));
      }

      try {
        let points = await db.stockPricePoint.findMany({
          where: { ticker },
          orderBy: { dateKey: "asc" },
          take: 600,

          select: { dateKey: true, close: true, adjustedClose: true },
        });
        if (points.length < MIN_POINTS_FOR_RISK && backfillBudget > 0) {
          backfillBudget--;

          let benchPromise: Promise<unknown> | null = null;
          if (!benchmarkBackfilled) {
            benchmarkBackfilled = true;
            benchPromise = backfillBenchmark();
          }
          const [stockRes] = await Promise.all([backfillTickerPriceHistory(ticker), benchPromise ?? Promise.resolve(null)]);
          if (stockRes.pointsWritten > 0) riskAndTechnicals.backfilled++;
          points = await db.stockPricePoint.findMany({
            where: { ticker },
            orderBy: { dateKey: "asc" },
            take: 600,
            select: { dateKey: true, close: true, adjustedClose: true },
          });
        }
        if (points.length === 0) {
          riskAndTechnicals.insufficient++;
          continue;
        }
        const company = await db.company.findUnique({
          where: { ticker },
          select: { price: true, w52High: true, w52Low: true },
        });
        const useBenchmark = benchmarkPoints.length >= 30;
        computeRiskAnalytics(points, {
          currentPrice: company?.price ?? null,
          w52High: company?.w52High ?? null,
          w52Low: company?.w52Low ?? null,
          benchmark: useBenchmark ? benchmarkPoints : undefined,
          benchmarkLabel: useBenchmark ? "NIFTYBEES ETF (market benchmark)" : null,
        });
        computeTechnicalAnalysis(points, {
          currentPrice: company?.price ?? null,
          w52High: company?.w52High ?? null,
          w52Low: company?.w52Low ?? null,
        });
        riskAndTechnicals.computed++;
      } catch (e) {
        riskAndTechnicals.errors++;
        console.error(`[engine-refresh] risk/technicals failed for ${ticker}:`, errBrief(e, 160));
      }
    }

    const exitSignals = { items: 0, holdings: 0, watchlist: 0, degraded: 0, bySignal: {} as Record<string, number> };

    const ledgerItems: ExitSignalLedgerItem[] = [];
    try {
      const [holdings, watchItems] = await Promise.all([
        db.holding.findMany({
          where: { archivedAt: null },
          include: {
            company: { select: { ticker: true } },
            reviews: { select: { date: true, status: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
        db.watchlistItem.findMany({
          where: { kind: "STOCK" },
          select: { ticker: true },
          orderBy: { addedAt: "asc" },
        }),
      ]);
      const ctxCache = new Map<string, Awaited<ReturnType<typeof buildTickerContext>>>();
      const ctxOf = async (ticker: string) => {
        let ctx = ctxCache.get(ticker);
        if (!ctx) {
          ctx = await buildTickerContext(ticker);
          ctxCache.set(ticker, ctx);
        }
        return ctx;
      };
      const record = (r: ExitSignalResult) => {
        exitSignals.items++;
        exitSignals.bySignal[r.signal] = (exitSignals.bySignal[r.signal] ?? 0) + 1;
      };

      const recordLedger = (ticker: string, r: ExitSignalResult, source: "HOLDING" | "WATCH") => {
        ledgerItems.push({
          ticker,
          verdict: r.signal,
          conviction: r.conviction,
          horizonMonths: r.holdHorizonMonths,
          reasons: r.reasons,
          source,
        });
      };
      for (const h of holdings) {
        const ticker = h.company?.ticker;
        if (!ticker) continue;
        exitSignals.holdings++;
        try {
          const ctx = await ctxOf(ticker);
          const sortedReviews = [...(h.reviews ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));
          const result = buildExitSignal({
            ticker,
            holdingDays:
              h.purchaseDate != null
                ? Math.max(0, Math.round((Date.now() - new Date(h.purchaseDate).getTime()) / 86_400_000))
                : null,
            thesisStatus: validThesisStatus(sortedReviews[0]?.status),
            predictionDirection: {
              basePct12m: ctx.predictionBasePct,
              confidence: ctx.predictionConfidence,
            },
            technicalTrend: ctx.technicalTrend,
            valuationVerdict: ctx.valuationVerdict as "Cheap" | "Fair" | "Expensive" | null,
            scoreTrendPct: ctx.scoreTrendPct,
            alertsActive: ctx.alerts,
            coffeeCanStatus: ctx.coffeeCanStatus as "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null,
            realizedVolPct: ctx.realizedVolPct,
          });
          record(result);
          recordLedger(ticker, result, "HOLDING");
        } catch (e) {
          exitSignals.degraded++;
          console.error(`[engine-refresh] exit signal failed for ${ticker}:`, errBrief(e, 160));
        }
      }
      for (const w of watchItems) {
        exitSignals.watchlist++;
        try {
          const ctx = await ctxOf(w.ticker);
          const result = buildExitSignal({
            ticker: w.ticker,
            thesisStatus: null,
            predictionDirection: {
              basePct12m: ctx.predictionBasePct,
              confidence: ctx.predictionConfidence,
            },
            technicalTrend: ctx.technicalTrend,
            valuationVerdict: ctx.valuationVerdict as "Cheap" | "Fair" | "Expensive" | null,
            scoreTrendPct: ctx.scoreTrendPct,
            alertsActive: ctx.alerts,
            coffeeCanStatus: ctx.coffeeCanStatus as "SAURABH MUKHERJEA PASS" | "NEAR PASS" | "FAIL" | null,
            realizedVolPct: ctx.realizedVolPct,
          });
          record(result);
          recordLedger(w.ticker, result, "WATCH");
        } catch (e) {
          exitSignals.degraded++;
          console.error(`[engine-refresh] exit signal failed for ${w.ticker}:`, errBrief(e, 160));
        }
      }
    } catch (e) {
      console.error("[engine-refresh] exit-signal sweep failed:", errBrief(e, 160));
    }

    try {
      if (ledgerItems.length > 0) {
        const now = new Date();
        const w = await persistExitSignalReads(now, ledgerItems);
        console.log(`[signal-ledger] exit pass: ${w.written} written · ${w.skipped} identical re-reads skipped (dedupe)`);
      }
    } catch (e) {
      console.error("[signal-ledger] exit persist failed:", errBrief(e, 160));
    }
    try {
      const g = await gradeDueSignalOutcomes(new Date());
      if (g.graded > 0) console.log(`[signal-ledger] grader: ${g.graded} windows graded · ${g.pending} pending maturity`);
    } catch (e) {
      console.error("[signal-ledger] grader failed:", errBrief(e, 160));
    }

    const fundProjections = { funds: 0, persisted: 0, failed: 0, errors: [] as string[] };
    for (const fundId of fundIds) {
      fundProjections.funds++;
      const res = await persistFundLongProjection(fundId);
      if (res.ok) fundProjections.persisted++;
      else {
        fundProjections.failed++;
        fundProjections.errors.push(`${fundId}: ${res.error}`);
      }
    }

    const pass: EngineRefreshPassResult = {
      ranAt: new Date().toISOString(),
      reason: opts.reason,
      dateKey,
      durationMs: Date.now() - startedAt,
      scope: {
        tickers: ordered.length,
        watchedStocks: watchTickers.length,
        holdings: holdingTickers.length,
        topMcap: topMcapTickers.length,
        watchedFunds: fundIds.length,
      },
      predictions,
      riskAndTechnicals,
      exitSignals,
      fundProjections,
      marketSweeps,
      error: null,
    };
    state.lastPass = pass;
    state.lastPassAt = Date.now();
    state.lastRunDateKey = dateKey;

    try {
      await db.appSetting.upsert({
        where: { key: STATUS_SETTING_KEY },
        update: { value: JSON.stringify({ lastPass: pass }) },
        create: { key: STATUS_SETTING_KEY, value: JSON.stringify({ lastPass: pass }) },
      });
    } catch {
    }

    console.log(
      `[engine-refresh] ${opts.reason} pass (${dateKey}): ${pass.scope.tickers} stocks — predictions ${predictions.usable}/${predictions.computed} usable · risk+technicals ${riskAndTechnicals.computed} computed (${riskAndTechnicals.insufficient} no history, ${riskAndTechnicals.backfilled} backfilled) · exit signals ${exitSignals.items} (${Object.entries(exitSignals.bySignal).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}) · fund projections ${fundProjections.persisted}/${fundProjections.funds} persisted · market sweeps: flows ${marketSweeps.flows.ok ? `${marketSweeps.flows.rows}d` : "FAIL"} · gsec ${marketSweeps.gsec.ok ? `${marketSweeps.gsec.yieldPct}%` : "FAIL"} · surveillance ${marketSweeps.surveillance.ok ? `${marketSweeps.surveillance.flags} flags` : "FAIL"} · estimates ${marketSweeps.estimates.written}/${marketSweeps.estimates.processed}`,
    );
    return pass;
  } catch (e) {
    const msg = errBrief(e, 300);
    console.error("[engine-refresh] pass failed:", msg);
    const pass: EngineRefreshPassResult = {
      ranAt: new Date().toISOString(),
      reason: opts.reason,
      dateKey,
      durationMs: Date.now() - startedAt,
      scope: { tickers: 0, watchedStocks: 0, holdings: 0, topMcap: 0, watchedFunds: 0 },
      predictions: { computed: 0, usable: 0, insufficient: 0, errors: 0 },
      riskAndTechnicals: { computed: 0, insufficient: 0, backfilled: 0, errors: 0 },
      exitSignals: { items: 0, holdings: 0, watchlist: 0, degraded: 0, bySignal: {} },
      fundProjections: { funds: 0, persisted: 0, failed: 0, errors: [msg] },
      marketSweeps: {
        flows: { ok: false, rows: 0, note: "pass failed before the market sweeps" },
        gsec: { ok: false, yieldPct: null, note: "" },
        surveillance: { ok: false, flags: 0, note: "" },
        estimates: { processed: 0, written: 0, note: "" },
        macro: { ok: 0, failed: 0, note: "" },
        backfill: { ok: 0, failed: 0, note: "" },
        benchmark: { ok: false, points: 0, note: "" },
        broader: { ok: 0, failed: 0, note: "" },
        valuation: { ok: false, pe: null, note: "" },
        indiaVix: { ok: false, points: 0, note: "" },
        delivery: { ok: false, rows: 0, note: "" },
        archive: { ok: false, rows: 0, note: "" },
        optionsOi: { ok: false, pcr: null, note: "" },
        foBhavcopy: { ok: false, rows: 0, note: "" },
        slbBhavcopy: { ok: false, rows: 0, note: "" },
        fdaRecalls: { ok: false, rows: 0, note: "" },
        fdaApprovals: { ok: false, rows: 0, note: "" },
        fnoBanList: { ok: false, rows: 0, note: "" },
        bseCorpCalendar: { ok: false, rows: 0, note: "" },
        sectorIndexLevels: { ok: false, rows: 0, note: "" },
        participantOi: { ok: false, rows: 0, note: "" },
        dividendHistory: { ok: false, rows: 0, note: "" },
        gsecCurve: { ok: false, series: [], note: "" },
        balanceSheet: { ok: false, rows: 0, note: "" },
        breadth: { ok: false, composite: null, note: "" },
        fpiSector: { ok: false, rows: 0, note: "" },
        rbiOfficial: { ok: false, note: "" },
        boardMeetings: { ok: false, rows: 0, note: "" },
        valuationHistory: { ok: false, rows: 0, note: "" },
        depositoryStats: { ok: false, rows: 0, note: "" },
        gstEway: { ok: false, rows: 0, note: "" },
        bseResults: { ok: false, rows: 0, note: "" },
        allIndicesValuation: { ok: false, rows: 0, note: "" },
        bseBhavcopy: { ok: false, rows: 0, note: "" },
        bseDelivery: { ok: false, rows: 0, note: "" },
      },
      error: msg,
    };
    state.lastPass = pass;
    state.lastPassAt = Date.now();
    return pass;
  } finally {
    state.running = false;
  }
}

export async function engineRefreshAutoTick(): Promise<{ ran: boolean; skipped?: string }> {
  try {
    if (!state.timerArmed) return { ran: false, skipped: "not-armed" };
    if (!(await autoFetchEnabled())) return { ran: false, skipped: "auto-fetch-off" };

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("engine-refresh pass", graceLeft);
      }
      return { ran: false, skipped: "boot-stagger" };
    }
    const now = clockNow();
    const key = istDateKey(now);
    const ranToday = state.lastRunDateKey === key;
    const dueNow = now >= todaysScheduledRun(now);
    if (!ranToday && dueNow) {
      await runEngineRefreshPass({ reason: "scheduled" });
      return { ran: true };
    }
    return { ran: false, skipped: ranToday ? "already-ran-today" : "not-due-yet" };
  } catch (err) {
    console.error("[engine-refresh] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false, skipped: "error" };
  } finally {
    if (state.timerArmed) scheduleNext(SCHED_TICK_MS);
  }
}

function scheduleNext(ms: number): void {
  if (state.timer != null) return;
  state.nextRunAt = Date.now() + ms;
  state.timer = setTimeout(() => {
    state.timer = null;
    void engineRefreshAutoTick();
  }, ms);
}

export function ensureEngineRefreshScheduler(): void {
  state.timerArmed = true;

  if (state.lastRunDateKey == null) {
    void db.appSetting
      .findUnique({ where: { key: STATUS_SETTING_KEY } })
      .then((row) => {
        if (!row) return;
        try {
          const parsed = JSON.parse(row.value) as { lastPass?: { dateKey?: string } };
          if (parsed?.lastPass?.dateKey) state.lastRunDateKey = parsed.lastPass.dateKey;
        } catch {
        }
      })
      .catch(() => undefined);
  }
  if (state.timer != null) return;
  scheduleNext(90_000);
}

export interface EngineRefreshStatus {
  scheduled: {
    armed: boolean;

    slotLocalTime: string;
    nextRunAt: string | null;
    lastPassAt: string | null;
  };
  lastPass: EngineRefreshPassResult | null;
  scopeNotes: string[];
}

export async function getEngineRefreshStatus(): Promise<EngineRefreshStatus> {
  let lastPass: EngineRefreshPassResult | null = state.lastPass;
  if (!lastPass) {
    try {
      const row = await db.appSetting.findUnique({ where: { key: STATUS_SETTING_KEY } });
      if (row) {
        lastPass = (JSON.parse(row.value) as { lastPass?: EngineRefreshPassResult }).lastPass ?? null;
      }
    } catch {
    }
  }
  return {
    scheduled: {
      armed: state.timerArmed,
      slotLocalTime: "21:00 IST daily (catch-up-safe; gated by the auto-fetch master switch)",
      nextRunAt: state.timerArmed && state.nextRunAt != null ? new Date(state.nextRunAt).toISOString() : null,
      lastPassAt: state.lastPassAt != null ? new Date(state.lastPassAt).toISOString() : null,
    },
    lastPass,
    scopeNotes: [
      "stocks: watchlist + portfolio holdings + top 200 by market cap — forward predictions, risk and technical analytics recomputed (no per-stock persistence model: views compute live on demand; this pass warms the analytics cache, backfills missing price history (bounded), and verifies every path end-to-end)",
      "exit signals: every portfolio holding + watched stock recomputed and counted by signal (no persistence model: the Portfolio/Watchlist SIGNAL columns compute live on view load)",
      "funds: every watched mutual fund's all-holdings 5–50-year projection is PERSISTED to the FundProjection table (the same compute as the fund drawer's PREPARE/COMPUTE button)",
    ],
  };
}
