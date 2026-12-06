import { db } from "@/lib/db";
import { logFetchFailure } from "./http";
import { runtimeDbPath } from "@/lib/paths";
import { withSqliteBusyRetry } from "@/lib/sqlite-busy-retry";
import { statSync } from "node:fs";
import { fmtDataBytes } from "@/lib/format";
import {
  FETCH_ALL_STAGES,
  DATA_DELETE_STATUS_KEY,
  DATA_FETCH_ALL_STATUS_KEY,
  DATA_WIPED_AT_KEY,
  DELETE_ALL_CONFIRM_WORD,
  isDeleteAllConfirmValid,
  type DataActionStageState,
  type DataDeleteStatus,
  type DataFetchAllStatus,
  type FetchAllStageId,
} from "@/lib/engine/data-actions-plan";
import { wipeFetchedTables, relinkWatchlistFunds, countTable, snapshotCounts } from "@/lib/market-data/rebuild-service";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { logHealAction, logProblem } from "@/lib/market-data/problem-log";
import { setWarmupGate } from "@/lib/market-data/warmup-gate";

const S = globalThis as typeof globalThis & {
  __ccDataActions?: {
    deleteRunning?: boolean;
    deleteStatus?: DataDeleteStatus;
    fetchRunning?: boolean;
    fetchStatus?: DataFetchAllStatus;
    updatedAt?: number;
    fetchInterruptedLogged?: boolean;

    fetchHeartbeat?: ReturnType<typeof setInterval> | null;
  };
};
if (!S.__ccDataActions) S.__ccDataActions = {};
const st = S.__ccDataActions;

function freshDeleteNever(): DataDeleteStatus {
  return { status: "never", startedAt: null, finishedAt: null, error: null };
}

function freshFetchStages(): DataActionStageState[] {
  return FETCH_ALL_STAGES.map((s) => ({ ...s, status: "pending" as const }));
}

function freshFetchNever(): DataFetchAllStatus {
  return { status: "never", stage: null, stages: freshFetchStages(), startedAt: null, finishedAt: null, error: null, counts: {} };
}

async function persistDelete(): Promise<void> {
  try {
    if (!st.deleteStatus) return;
    st.updatedAt = Date.now();

    await withSqliteBusyRetry(() =>
      db.appSetting.upsert({
        where: { key: DATA_DELETE_STATUS_KEY },
        update: { value: JSON.stringify({ ...st.deleteStatus, updatedAt: st.updatedAt }) },
        create: { key: DATA_DELETE_STATUS_KEY, value: JSON.stringify({ ...st.deleteStatus, updatedAt: st.updatedAt }) },
      }),
    );
  } catch {
  }
}

async function persistFetch(): Promise<void> {
  try {
    if (!st.fetchStatus) return;
    st.updatedAt = Date.now();

    await withSqliteBusyRetry(() =>
      db.appSetting.upsert({
        where: { key: DATA_FETCH_ALL_STATUS_KEY },
        update: { value: JSON.stringify({ ...st.fetchStatus, updatedAt: st.updatedAt }) },
        create: { key: DATA_FETCH_ALL_STATUS_KEY, value: JSON.stringify({ ...st.fetchStatus, updatedAt: st.updatedAt }) },
      }),
    );
  } catch {
  }
}

function setFetchStage(id: FetchAllStageId, status: DataActionStageState["status"], note?: string): void {
  if (!st.fetchStatus) return;
  const s = st.fetchStatus.stages.find((x) => x.id === id);
  if (s) {
    s.status = status;
    if (note !== undefined) s.note = note;
  }
  st.fetchStatus.stage = id;
  void persistFetch();
}

function dbFilePath(): string | null {
  try {
    return runtimeDbPath();
  } catch {
    return null;
  }
}

function dbBytes(): number | null {
  const p = dbFilePath();
  if (!p) return null;
  try {
    return statSync(p).size;
  } catch {
    return null;
  }
}

async function compactDatabase(): Promise<{ vacuum: "done" | "failed"; error?: string }> {
  try {
    await db.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
  }

  try {
    await db.$queryRawUnsafe("PRAGMA cache_size=-8000");
  } catch {
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await db.$queryRawUnsafe("VACUUM");

      try {
        await db.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch {
      }
      return { vacuum: "done" };
    } catch (e) {
      if (attempt === 3) return { vacuum: "failed", error: (e as Error).message.slice(0, 200) };
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
  return { vacuum: "failed", error: "unreachable" };
}

function refuseUnderTestRunner(): void {
  if (process.env.CC_TEST_RUNNER === "1" && process.env.CC_TEST_DATA_ACTIONS_OK !== "1") {
    throw new Error(
      "Refused: data actions cannot start inside the test runner — this guard protects the production database from silently-failed mocks (same class as the rebuild's live incident). Set CC_TEST_DATA_ACTIONS_OK=1 only in the dedicated data-actions test, which also runs against the sandboxed DATABASE_URL.",
    );
  }
}

export async function isDataWipedGateSet(): Promise<boolean> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: DATA_WIPED_AT_KEY } });
    return !!row && row.value.length > 0;
  } catch {
    return false;
  }
}

export function startDeleteAllData(opts: { confirm: string }): DataDeleteStatus {
  if (!isDeleteAllConfirmValid(opts.confirm)) {
    throw new Error(`Refused: confirm must be exactly "${DELETE_ALL_CONFIRM_WORD}" — a full wipe must never start by accident`);
  }
  refuseUnderTestRunner();
  if (st.deleteRunning) return st.deleteStatus ?? freshDeleteNever();

  st.deleteRunning = true;
  st.deleteStatus = {
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  void persistDelete();

  void (async () => {
    const dbBytesBefore = dbBytes();
    try {

      setWarmupGate(true);

      const { before, after } = await wipeFetchedTables({
        routine: "delete-all-wipe",
        problem: "owner requested DELETE ALL DATA — free up space, keep nothing fetched",
        outcomeNote:
          "NO automatic backup taken (manual backups: Settings → Data), NOTHING re-fetched: the auto-fetch master switch is switched OFF and the boot-time universe warmup stays gated until FETCH ALL DATA runs or auto-fetch is re-enabled.",
      });

      let autoFetchOff = true;
      try {
        const { setAutoFetchEnabled } = await import("@/lib/auto-fetch-control");
        await setAutoFetchEnabled(false);
      } catch (e) {
        autoFetchOff = false;
        console.error("[data-actions] could not switch auto-fetch off:", (e as Error).message);
      }

      try {
        await db.appSetting.upsert({
          where: { key: DATA_WIPED_AT_KEY },
          update: { value: new Date().toISOString() },
          create: { key: DATA_WIPED_AT_KEY, value: new Date().toISOString() },
        });
      } catch {
      }

      if (st.deleteStatus) {
        st.deleteStatus.status = "done";
        st.deleteStatus.finishedAt = new Date().toISOString();
        st.deleteStatus.before = before;
        st.deleteStatus.after = after;
        st.deleteStatus.dbBytesBefore = dbBytesBefore ?? undefined;
        st.deleteStatus.vacuum = "pending";
        st.deleteStatus.autoFetchOff = autoFetchOff;
      }
      await persistDelete();

      const res = await compactDatabase();

      const lateRows = await countTable("LiveStock");
      if (lateRows > 0) {
        try {
          await db.liveStock.deleteMany({});
        } catch {
        }
      }

      const dbBytesAfter = dbBytes();
      const afterSweep = await snapshotCounts();
      if (st.deleteStatus) {
        st.deleteStatus.dbBytesAfter = dbBytesAfter ?? undefined;
        st.deleteStatus.freedBytes =
          dbBytesBefore != null && dbBytesAfter != null ? Math.max(0, dbBytesBefore - dbBytesAfter) : undefined;
        st.deleteStatus.vacuum = res.vacuum;
        st.deleteStatus.vacuumError = res.error ?? null;
        st.deleteStatus.after = afterSweep;
      }
      await persistDelete();
      await logHealAction({
        category: "rebuild",
        routine: "delete-all-complete",
        problem: "owner requested DELETE ALL DATA",
        action: `DELETE ALL DATA finished: every fetched market row deleted (companies, statements, funds, NAVs, prices, research, orders, insider, corporate actions, IPOs, announcements) + every remaining machine-owned table (~60 more tables, the 2026-11-15 completeness fix; the full list rides the wipe entry's detailJson), database compacted (${fmtDataBytes(dbBytesBefore)} → ${fmtDataBytes(dbBytesAfter)} on disk${res.vacuum === "done" ? "" : " — VACUUM failed, space returns on the next successful compaction"}), auto-fetch switched OFF${autoFetchOff ? "" : " (FAILED — switch it off manually in Settings)"}, boot warmup gated. NOTHING re-fetches until FETCH ALL DATA is pressed or auto-fetch is re-enabled. Kept: the owner's watchlist/portfolios/holdings, settings and this change log.`,
        outcome: res.vacuum === "done" ? "ok" : "partial",
        detail: { before, after, dbBytesBefore, dbBytesAfter, vacuum: res.vacuum, vacuumError: res.error ?? null, autoFetchOff },
      });
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      if (st.deleteStatus) {
        st.deleteStatus.status = "error";
        st.deleteStatus.error = msg;
        st.deleteStatus.finishedAt = new Date().toISOString();
      }
      await persistDelete();
      await logProblem({
        kind: "engine-error",
        where: "data-actions/startDeleteAllData",
        detail: `delete-all aborted: ${msg}`,
        severity: "high",
      });
      await logHealAction({
        category: "rebuild",
        routine: "delete-all-aborted",
        problem: "the wipe failed critically",
        action: `DELETE ALL DATA aborted: ${msg}. No automatic backup exists (backups are manual via Settings → Data); the app keeps running with whatever data the wipe completed before the failure, and pressing DELETE ALL DATA again restarts the wipe.`,
        outcome: "error",
      });
    } finally {
      st.deleteRunning = false;
    }
  })();

  return st.deleteStatus;
}

export async function getDeleteAllStatus(): Promise<DataDeleteStatus> {

  if (st.deleteStatus) return st.deleteStatus;

  try {
    const row = await db.appSetting.findUnique({ where: { key: DATA_DELETE_STATUS_KEY } });
    if (row) {
      const parsed = JSON.parse(row.value) as DataDeleteStatus;
      if (parsed.status === "running") {
        parsed.status = "interrupted";
        try {
          await db.appSetting.update({
            where: { key: DATA_DELETE_STATUS_KEY },
            data: { value: JSON.stringify({ ...parsed, updatedAt: Date.now() }) },
          });
        } catch {
        }
        await logProblem({
          kind: "engine-error",
          where: "data-actions/getDeleteAllStatus",
          detail: "A DELETE ALL DATA run was interrupted (the server stopped mid-wipe — every delete is its own committed transaction, so the rows already deleted stay deleted). Press DELETE ALL DATA again to finish the wipe, or FETCH ALL DATA to re-download.",
          severity: "warn",
        });
      }
      return parsed;
    }
  } catch {
  }
  return freshDeleteNever();
}

export function mapBseCategory(raw: string | null): string {
  const c = (raw ?? "").toLowerCase();

  if (c.includes("voting") || c.includes("agm") || c.includes("egm") || c.includes("postal ballot") || c.includes("e-voting") || c.includes("evoting")) return "voting";
  if (c.includes("result")) return "result";
  if (c.includes("order")) return "order";
  if (c.includes("insider") || c.includes("sast")) return "insider";
  if (c.includes("corp")) return "corporate-action";
  if (c.includes("new listing") || c.includes("ipo")) return "ipo";
  return "regulatory";
}

async function stageUniverse(): Promise<{ rows: number; priced: number }> {
  const { warmLiveMarket, ensureExtendedUniverse, syncYahooEnrichment } = await import("@/lib/market-data/universe");

  setWarmupGate(false);
  try {
    await db.appSetting.deleteMany({ where: { key: DATA_WIPED_AT_KEY } });
  } catch {
  }
  await warmLiveMarket({ manual: true });
  await ensureExtendedUniverse(true);
  await syncYahooEnrichment().catch(() => 0);

  const priced = await db.liveStock.count({ where: { price: { not: null } } }).catch(() => 0);
  return { rows: await countTable("LiveStock"), priced };
}

async function stageFunds(): Promise<{ funds: number; navPoints: number; relinked: number; unlinked: number }> {
  const { importAmfiMasterList } = await import("@/lib/market-data/mutual-fund-tracker");
  const res = await importAmfiMasterList({ force: true });
  const funds = await countTable("MutualFund");
  const navPoints = await countTable("FundNavPoint");
  if (!res.fetched && funds === 0) {
    throw new Error(res.error ?? "AMFI master list could not be fetched");
  }

  const relink = await relinkWatchlistFunds();
  return { funds, navPoints, relinked: relink.relinked, unlinked: relink.unlinked.length };
}

async function stageFundamentals(): Promise<{ queued: number }> {
  const { startLiveImport } = await import("@/lib/market-data/live-import");

  const status = await startLiveImport({ force: true, expand: 6000 });
  return { queued: status.total };
}

async function stageHistory(): Promise<{
  pricePoints: number;
  bench: number;
  priceBatch: number;
  navPoints: number;
  deepRows: number;
}> {
  const { backfillBenchmark, pickBackfillScope, backfillBatch } = await import("@/lib/market-data/price-backfill");
  const { backfillNavBatch } = await import("@/lib/market-data/mf-nav-backfill");
  const { pickDeepHistoryScope, extendBatch } = await import("@/lib/market-data/deep-history");

  const [bench, batch, nav, deep] = await Promise.all([
    backfillBenchmark(),
    (async () => {
      const scope = await pickBackfillScope(20);
      return scope.length ? await backfillBatch(scope) : { processed: 0, pointsWritten: 0 };
    })(),
    backfillNavBatch(10).catch(() => ({ backfilled: 0, pointsWritten: 0, skipped: 0, errors: 0, scanned: 0, remainingFunds: 0, totalPoints: 0 })),
    (async () => {
      const deepTickers = await pickDeepHistoryScope(10).catch(() => [] as string[]);
      return deepTickers.length ? await extendBatch(deepTickers).catch(() => ({ processed: 0, rowsInserted: 0 })) : { processed: 0, rowsInserted: 0 };
    })(),
  ]);
  return {
    pricePoints: await countTable("StockPricePoint"),
    bench: bench.pointsWritten,
    priceBatch: batch.pointsWritten,
    navPoints: nav.pointsWritten,
    deepRows: deep.rowsInserted,
  };
}

export async function runAnnouncementsStage(): Promise<{ feedRows: number; persisted: number; newsRows: number }> {
  const out = { feedRows: 0, persisted: 0, newsRows: 0 };

  try {
    const { tryExchangeAnnouncements } = await import("@/lib/market-data/exchange-feeds");
    const feed = await tryExchangeAnnouncements();
    if (feed.bse && feed.bse.length > 0) {
      out.feedRows = feed.bse.length;

      const stocks = await db.liveStock.findMany({ select: { ticker: true, name: true, bseCode: true } });
      const byCode = new Map<string, { ticker: string; name: string }>();
      for (const s of stocks) if (s.bseCode) byCode.set(String(s.bseCode), { ticker: s.ticker, name: s.name });
      const now = new Date();
      const rows: Array<{
        ticker: string;
        companyName: string;
        dateKey: string;
        occurredAt: Date;
        category: string;
        title: string;
        snippet: string | null;
        url: string | null;
        source: string;
        sourceRef: string | null;
      }> = [];
      for (const a of feed.bse) {
        if (!a.scripCode) continue;
        const hit = byCode.get(a.scripCode);
        if (!hit) continue;
        const at = a.date && !Number.isNaN(Date.parse(a.date)) ? new Date(a.date) : now;
        rows.push({
          ticker: hit.ticker,
          companyName: hit.name,
          dateKey: istDateKey(at),
          occurredAt: at,
          category: mapBseCategory(a.category ?? null),
          title: (a.title || "Exchange filing").slice(0, 240),
          snippet: (a.category ?? "").slice(0, 400) || null,
          url: a.url ?? null,
          source: "bseindia.com announcements feed",
          sourceRef: a.scripCode,
        });
      }

      if (rows.length > 0) {
        const tickers = [...new Set(rows.map((r) => r.ticker))];
        const existing = await db.announcement.findMany({
          where: { ticker: { in: tickers } },
          select: { ticker: true, dateKey: true, category: true, title: true },
        });
        const seen = new Set(existing.map((e) => `${e.ticker}|${e.dateKey}|${e.category}|${e.title}`));
        const fresh = rows.filter((r) => {
          const key = `${r.ticker}|${r.dateKey}|${r.category}|${r.title}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (fresh.length > 0) out.persisted = (await db.announcement.createMany({ data: fresh })).count;
      }
    }
  } catch (e) {
    logFetchFailure("[data-actions] BSE feed leg failed", (e as Error).message);
  }

  try {
    const { sweepWatchlistNews } = await import("@/lib/research/daily-engine");
    out.newsRows = await sweepWatchlistNews();
  } catch (e) {
    logFetchFailure("[data-actions] watchlist news leg failed", (e as Error).message);
  }
  return out;
}

export function startFetchAllData(): DataFetchAllStatus {
  refuseUnderTestRunner();
  if (st.fetchRunning) return st.fetchStatus ?? freshFetchNever();

  st.fetchRunning = true;
  st.fetchStatus = {
    status: "running",
    stage: "universe",
    stages: freshFetchStages(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    counts: {},
  };
  void persistFetch();

  if (st.fetchHeartbeat) clearInterval(st.fetchHeartbeat);
  st.fetchHeartbeat = setInterval(() => { void persistFetch(); }, 30_000);
  (st.fetchHeartbeat as ReturnType<typeof setInterval> & { unref?: () => void }).unref?.();

  void (async () => {
    const run = async (id: FetchAllStageId, fn: () => Promise<string>): Promise<void> => {
      setFetchStage(id, "running");
      try {
        const note = await fn();
        setFetchStage(id, "done", note);
        await markProblemsFixedSafe(`data-actions/${id}`);
      } catch (e) {
        setFetchStage(id, "error", (e as Error).message.slice(0, 200));
        await logProblem({
          kind: "fetch-failure",
          where: `data-actions/${id}`,
          detail: `fetch-all stage ${id} failed: ${(e as Error).message}`,
          severity: id === "universe" || id === "funds" ? "high" : "warn",
        });
      }
    };

    try {
      await run("universe", async () => {
        const r = await stageUniverse();
        return `${r.rows.toLocaleString("en-IN")} securities (live quotes for ${r.priced.toLocaleString("en-IN")}) fetched (tickertape + Yahoo screener + Kite)`;
      });

      await run("funds", async () => {
        const r = await stageFunds();
        return (
          `${r.funds.toLocaleString("en-IN")} funds + ${r.navPoints.toLocaleString("en-IN")} NAV points from the AMFI master list` +
          (r.relinked > 0 ? ` · ${r.relinked} starred fund row(s) re-linked` : "")
        );
      });

      await run("fundamentals", async () => {
        const r = await stageFundamentals();
        return `deep sweep ARMED for ${r.queued.toLocaleString("en-IN")} companies (screener.in, verification-gated) — imports in rate-limit-aware batches for a few hours; live progress on the AUTO-IMPORT chip`;
      });

      await run("history", async () => {
        const r = await stageHistory();
        return `real points only — benchmark +${r.bench} closes, biggest companies +${r.priceBatch}, fund NAVs +${r.navPoints}, deep annual rows +${r.deepRows} (${r.pricePoints.toLocaleString("en-IN")} price points stored in total) — the background pilots keep filling while auto-fetch is ON`;
      });

      await run("market", async () => {

        const nseLane = async () => {

          const { sweepSurveillance } = await import("@/lib/market-data/surveillance");
          const surv = await sweepSurveillance();
          const { sweepIndexValuation } = await import("@/lib/market-data/index-valuation");
          const valuation = await sweepIndexValuation();
          const { sweepOptionsOi } = await import("@/lib/market-data/options-oi");
          const options = await sweepOptionsOi("NIFTY");
          const { backfillBhavcopyDelivery } = await import("@/lib/market-data/bhavcopy-delivery");
          const bhav = await backfillBhavcopyDelivery(3);
          const { backfillBhavcopyArchive, backfillBhavcopyCoverage } = await import("@/lib/market-data/bhavcopy-archive");
          const archive = await backfillBhavcopyArchive(3);
          const archiveCoverage = await backfillBhavcopyCoverage();
          const { backfillBhavcopyFo } = await import("@/lib/market-data/bhavcopy-fo");
          const foBhav = await backfillBhavcopyFo(3);
          const { backfillBhavcopySlb } = await import("@/lib/market-data/bhavcopy-slb");
          const slbBhav = await backfillBhavcopySlb(3);
          const { syncFnoBanList } = await import("@/lib/market-data/fno-ban-list");
          const fnoBanList = await syncFnoBanList();
          const { syncNseShortSelling } = await import("@/lib/market-data/nse-short-selling");
          const nseShort = await syncNseShortSelling(3);
          const { backfillSectorIndexLevels } = await import("@/lib/market-data/sector-index-levels");
          const sectorIdx = await backfillSectorIndexLevels(3);
          const { backfillParticipantOi } = await import("@/lib/market-data/participant-oi");
          const participantOi = await backfillParticipantOi(3);
          const { sweepAllIndicesValuationHistory } = await import("@/lib/market-data/index-valuation-history");
          const allIndicesValuation = await sweepAllIndicesValuationHistory();
          return { surv, valuation, options, bhav, archive, archiveCoverage, foBhav, slbBhav, fnoBanList, nseShort, sectorIdx, participantOi, allIndicesValuation };
        };
        const bseLane = async () => {

          const { syncBseCorpCalendar } = await import("@/lib/market-data/bse-corp-calendar");
          const bseCorpCalendar = await syncBseCorpCalendar();
          const { backfillBseBhavcopy } = await import("@/lib/market-data/bse-bhavcopy");
          const bseBhavcopy = await backfillBseBhavcopy(3);
          const { fetchBseGrossDelivery } = await import("@/lib/market-data/bse-delivery");
          const bseDelivery = await fetchBseGrossDelivery();
          const { sweepBseResultsFilings } = await import("@/lib/market-data/bse-xbrl-results");
          const bseResults = await sweepBseResultsFilings();
          return { bseCorpCalendar, bseBhavcopy, bseDelivery, bseResults };
        };
        const yahooLane = async () => {

          const { fetchBenchmarkIndex } = await import("@/lib/market-data/benchmark-index");
          const bench = await fetchBenchmarkIndex();
          const { backfillGoldHistoryFromYahoo } = await import("@/lib/market-data/market-indicators");
          const goldLeg = await backfillGoldHistoryFromYahoo();
          const { fetchBroaderBenchmarks } = await import("@/lib/market-data/benchmark-broader");
          const broader = await fetchBroaderBenchmarks();
          const { sweepIndiaVix } = await import("@/lib/market-data/market-indicators");
          const vix = await sweepIndiaVix();
          const { sweepDividendHistory, collectDividendUniverse } = await import("@/lib/market-data/dividend-history");
          const dividendUniverse = await collectDividendUniverse();
          const divMaxFreshRaw = Number.parseInt(process.env.MARKET_DATA_DIVIDENDS_MAX_FRESH ?? "", 10);
          const divMaxFresh = Number.isFinite(divMaxFreshRaw) && divMaxFreshRaw > 0 ? divMaxFreshRaw : undefined;
          const dividendHistory = dividendUniverse.length ? await sweepDividendHistory(dividendUniverse, { maxFresh: divMaxFresh }) : null;
          const { sweepAllAnalystEstimates } = await import("@/lib/market-data/analyst-estimates");
          const allTickers = await db.company
            .findMany({
              orderBy: [{ marketCapCr: "desc" }],
              select: { ticker: true },
            })
            .then((rows) => rows.map((r) => r.ticker).filter((t): t is string => typeof t === "string" && t.length > 0));
          const estMaxFreshRaw = Number.parseInt(process.env.MARKET_DATA_ESTIMATES_MAX_FRESH ?? "", 10);
          const estMaxFresh = Number.isFinite(estMaxFreshRaw) && estMaxFreshRaw > 0 ? estMaxFreshRaw : undefined;
          const est = allTickers.length ? await sweepAllAnalystEstimates(allTickers, { maxFresh: estMaxFresh }) : null;
          return { bench, goldLeg, broader, vix, dividendHistory, est };
        };
        const aggregatorLane = async () => {

          const { sweepMarketFlows } = await import("@/lib/market-data/market-flow");
          const flows = await sweepMarketFlows();
          const { sweepGsecYield, sweepMacroSeries } = await import("@/lib/market-data/market-indicators");
          const gsec = await sweepGsecYield();
          const macro = await sweepMacroSeries();
          return { flows, gsec, macro };
        };
        const fredLane = async () => {
          const { backfillMacroHistoryFromFred } = await import("@/lib/market-data/market-indicators");
          const fredLegs = await backfillMacroHistoryFromFred();
          return { fredLegs };
        };
        const fdaLane = async () => {

          const { istDateKey } = await import("@/lib/engine/order-tracking");
          const { fetchFdaRecalls } = await import("@/lib/market-data/fda-recalls");
          const fdaRecalls = await fetchFdaRecalls();
          const { syncFdaApprovals } = await import("@/lib/market-data/usfda-approvals");
          const fdaApprovals = await syncFdaApprovals(istDateKey(Date.now()));
          return { fdaRecalls, fdaApprovals };
        };
        const ccilLane = async () => {
          const { sweepGsecCurve } = await import("@/lib/market-data/gsec-curve");
          const gsecCurve = await sweepGsecCurve();
          return { gsecCurve };
        };
        const depositoryLane = async () => {
          const { syncDepositoryStats } = await import("@/lib/market-data/depository-stats");
          const depositoryStats = await syncDepositoryStats();
          return { depositoryStats };
        };
        const gstLane = async () => {
          const { syncGstEwayStats } = await import("@/lib/market-data/gst-eway-stats");
          const gstEway = await syncGstEwayStats();
          return { gstEway };
        };
        const officialSeriesLane = async () => {

          const [googleTrends, ppacFuel, npciUpi, amfiFlows, imdMonsoon, ceaPower, traiSubs, siamSales] = await Promise.all([
            import("@/lib/market-data/google-trends").then((m) => m.syncGoogleTrends()),
            import("@/lib/market-data/ppac-fuel").then((m) => m.syncPpacFuelPrices()),
            import("@/lib/market-data/npci-upi").then((m) => m.syncNpciUpi()),
            import("@/lib/market-data/amfi-flows").then((m) => m.syncAmfiFlows()),
            import("@/lib/market-data/imd-monsoon").then((m) => m.syncImdMonsoon()),
            import("@/lib/market-data/cea-power").then((m) => m.syncCeaPower()),
            import("@/lib/market-data/trai-subs").then((m) => m.syncTraiSubs()),
            import("@/lib/market-data/siam-sales").then((m) => m.syncSiamSales()),
          ]);
          return { googleTrends, ppacFuel, npciUpi, amfiFlows, imdMonsoon, ceaPower, traiSubs, siamSales };
        };
        const localComputeLane = async () => {

          const { materializeBenchmarkTri } = await import("@/lib/market-data/benchmark-tri");
          const tri = await materializeBenchmarkTri();
          const { computeMarketBreadth } = await import("@/lib/market-data/breadth-compute");
          const breadth = await computeMarketBreadth();
          return { tri, breadth };
        };
        const [nseR, bseR, yahooR, aggR, fredR, fdaR, ccilR, depR, gstR, offR, locR] = await Promise.all([
          nseLane(),
          bseLane(),
          yahooLane(),
          aggregatorLane(),
          fredLane(),
          fdaLane(),
          ccilLane(),
          depositoryLane(),
          gstLane(),
          officialSeriesLane(),
          localComputeLane(),
        ]);
        const { surv, valuation, options, bhav, archive, archiveCoverage, foBhav, slbBhav, fnoBanList, nseShort, sectorIdx, participantOi, allIndicesValuation } = nseR;
        const { bseCorpCalendar, bseBhavcopy, bseDelivery, bseResults } = bseR;
        const { bench, goldLeg, broader, vix, dividendHistory, est } = yahooR;
        const { flows, gsec, macro } = aggR;
        const { fredLegs } = fredR;
        const { fdaRecalls, fdaApprovals } = fdaR;
        const { gsecCurve } = ccilR;
        const { depositoryStats } = depR;
        const { gstEway } = gstR;
        const { googleTrends, ppacFuel, npciUpi, amfiFlows, imdMonsoon, ceaPower, traiSubs, siamSales } = offR;
        const { tri, breadth } = locR;
        const parts = [
          bseBhavcopy.ok
            ? `BSE bhavcopy: +${bseBhavcopy.rowsWritten} row(s) across ${bseBhavcopy.daysTried} weekday(s)`
            : `BSE bhavcopy degraded (${bseBhavcopy.note.slice(0, 80)})`,
          bseDelivery.ok
            ? `BSE gross deliverables: +${bseDelivery.rowsWritten} row(s) for ${bseDelivery.dateKey}`
            : `BSE gross deliverables degraded (${bseDelivery.note.slice(0, 80)})`,
          flows.ok ? `FII/DII ${flows.rowsWritten} day(s)` : `FII/DII FAILED (${flows.note || "no rows"})`,
          gsec.ok ? `10Y G-sec ${gsec.yieldPct}%` : `G-sec FAILED (${gsec.note || "—"})`,
          surv.ok ? `ASM/GSM ${surv.written} flag(s)` : `ASM/GSM FAILED (${surv.note || "—"})`,
          bench.ok
            ? `benchmark NIFTY 50: ${bench.pointsStored.toLocaleString("en-IN")} daily level(s) stored ${bench.firstDate ?? "?"} → ${bench.lastDate ?? "?"} (${bench.pointsWritten.toLocaleString("en-IN")} new/revised this fetch)`
            : `benchmark NIFTY 50 FAILED (${bench.note || "—"})`,
          tri.ok
            ? `NIFTY 50 TRI proxy: ${tri.rowsStored.toLocaleString("en-IN")} level(s) ${tri.firstDate ?? "?"} → ${tri.lastDate ?? "?"} (${tri.rowsWritten.toLocaleString("en-IN")} new/revised)`
            : `NIFTY 50 TRI FAILED (${tri.note || "—"})`,
          macro.length
            ? `macro: ${macro.filter((m) => m.ok).map((m) => `${m.name} ${m.value}`).join(", ") || "all four series FAILED"}`
            : "macro: not swept",
          fredLegs.some((f) => f.ok)
            ? `FRED history: ${fredLegs.filter((f) => f.ok).map((f) => `${f.name} +${f.rowsWritten} (${f.firstDateKey ?? "?"} → ${f.lastDateKey ?? "?"})`).join(" · ")}`
            : `FRED history FAILED (${fredLegs[0]?.note ?? "all legs unreachable"})`,
          goldLeg.ok
            ? `gold history: +${goldLeg.rowsWritten} (${goldLeg.firstDateKey ?? "?"} → ${goldLeg.lastDateKey ?? "?"})`
            : `gold history FAILED (${goldLeg.note || "—"})`,
          broader.some((b) => b.ok)
            ? `broader benchmarks: ${broader.filter((b) => b.ok).map((b) => `${b.symbol.split("_").slice(1).join(" ")} ${b.rowsStored}`).join(" · ")}`
            : `broader benchmarks FAILED (${broader[0]?.note ?? "all legs"})`,
          valuation.ok
            ? `NIFTY 50 valuation: PE ${valuation.pe ?? "—"} · PB ${valuation.pb ?? "—"} · DY ${valuation.dy ?? "—"}%${valuation.asOf ? ` (as of ${valuation.asOf})` : ""}`
            : `NIFTY 50 valuation: ${valuation.reason ?? "not swept"}`,
          options.ok
            ? `options OI: NIFTY PCR ${options.pcr?.toFixed(2) ?? "—"} (${options.leg} leg)`
            : `options OI: unreachable from this network (${options.note?.slice(0, 80) ?? "—"}) — the module stays wired`,
          vix.ok
            ? `India VIX: ${vix.pointsStored.toLocaleString("en-IN")} level(s) ${vix.firstDate ?? "?"} → ${vix.lastDate ?? "?"} (latest ${vix.latestValue ?? "?"})`
            : `India VIX FAILED (${vix.note})`,
          bhav.some((b) => b.ok)
            ? `bhavcopy delivery: ${bhav.filter((b) => b.ok).reduce((n, b) => n + b.rowsWritten, 0).toLocaleString("en-IN")} leg(s) across ${bhav.filter((b) => b.ok).length} day(s)`
            : `bhavcopy delivery FAILED (${bhav[0]?.note ?? "no days"})`,
          archive.some((a) => a.ok)
            ? `bhavcopy ARCHIVE: ${archive.filter((a) => a.ok).reduce((n, a) => n + a.rowsWritten, 0).toLocaleString("en-IN")} scrip(s) across ${archive.filter((a) => a.ok).length} day(s) — ALL series, kept forever (the truth archive)`
            : `bhavcopy ARCHIVE FAILED (${archive[0]?.note ?? "no days"})`,

          `bhavcopy H/L coverage: ${archiveCoverage.note}`,

          foBhav.some((f) => f.ok)
            ? `bhavcopy F&O: ${foBhav.filter((f) => f.ok).reduce((n, f) => n + f.rowsWritten, 0).toLocaleString("en-IN")} contract row(s) across ${foBhav.filter((f) => f.ok).length} day(s)`
            : `bhavcopy F&O FAILED (${foBhav[0]?.note ?? "no days"})`,

          slbBhav.some((s) => s.ok)
            ? `bhavcopy SLB: ${slbBhav.filter((s) => s.ok).reduce((n, s) => n + s.rowsWritten, 0).toLocaleString("en-IN")} session row(s) across ${slbBhav.filter((s) => s.ok).length} day(s)`
            : `bhavcopy SLB FAILED (${slbBhav[0]?.note ?? "no days"})`,

          fdaRecalls.ok
            ? `US FDA recalls: ${fdaRecalls.rowsStored.toLocaleString("en-IN")} India record(s) stored (${fdaRecalls.rowsWritten.toLocaleString("en-IN")} new/revised)`
            : `US FDA recalls FAILED (${fdaRecalls.note.slice(0, 100)})`,

          fdaApprovals.ok
            ? `US FDA approvals: ${fdaApprovals.rowsWritten.toLocaleString("en-IN")} application row(s) upserted`
            : `US FDA approvals FAILED (${(fdaApprovals.note ?? "").slice(0, 90)})`,
          fnoBanList.ok
            ? `NSE F&O ban list: ${fnoBanList.rowsWritten.toLocaleString("en-IN")} symbol row(s) stored`
            : `NSE F&O ban list FAILED (${(fnoBanList.note ?? "").slice(0, 90)})`,
          bseCorpCalendar.ok
            ? `BSE corp-action calendar: ${bseCorpCalendar.rowsWritten.toLocaleString("en-IN")} row(s) upserted`
            : `BSE corp-action calendar FAILED (${(bseCorpCalendar.note ?? "").slice(0, 90)})`,

          googleTrends.ok
            ? `Google Trends: ${googleTrends.rowsWritten} India trending quer(ies) stored (${googleTrends.dateKey})`
            : `Google Trends FAILED (${googleTrends.note.slice(0, 90)})`,
          ppacFuel.ok
            ? `PPAC fuel: ${ppacFuel.rowsWritten} four-metro price row(s)${ppacFuel.rejected ? `, ${ppacFuel.rejected} rejected` : ""}`
            : `PPAC fuel FAILED (${ppacFuel.note.slice(0, 90)})`,
          nseShort.ok
            ? `NSE short-selling: ${nseShort.rowsWritten} symbol-day row(s) (${nseShort.dateKey})`
            : `NSE short-selling FAILED (${nseShort.note.slice(0, 90)})`,
          npciUpi.ok
            ? `NPCI UPI: ${npciUpi.rowsWritten} monthly volume/value row(s)`
            : `NPCI UPI FAILED (${npciUpi.note.slice(0, 90)})`,
          amfiFlows.ok
            ? `AMFI flows: ${amfiFlows.rowsWritten} monthly SIP/net-flow row(s)`
            : `AMFI flows FAILED (${amfiFlows.note.slice(0, 90)})`,
          imdMonsoon.ok
            ? `IMD monsoon: ${imdMonsoon.rowsWritten} weekly rainfall row(s)`
            : `IMD monsoon FAILED (${imdMonsoon.note.slice(0, 90)})`,
          ceaPower.ok
            ? `CEA power: ${ceaPower.rowsWritten} daily demand row(s)`
            : `CEA power FAILED (${ceaPower.note.slice(0, 90)})`,
          traiSubs.ok
            ? `TRAI subscribers: ${traiSubs.rowsWritten} monthly row(s)`
            : `TRAI subscribers FAILED (${traiSubs.note.slice(0, 90)})`,
          siamSales.ok
            ? `SIAM dispatches: ${siamSales.rowsWritten} monthly PV row(s)`
            : `SIAM dispatches FAILED (${siamSales.note.slice(0, 90)})`,

          sectorIdx.some((d) => d.ok)
            ? `sector-index levels: ${sectorIdx.filter((d) => d.ok).reduce((n, d) => n + d.rowsWritten, 0).toLocaleString("en-IN")} index-day close(s) across ${sectorIdx.filter((d) => d.ok).length} day(s) — the relative-strength foundation`
            : `sector-index levels FAILED (${sectorIdx[0]?.note ?? "no days"})`,
          participantOi.some((d) => d.ok)
            ? `participant OI: ${participantOi.filter((d) => d.ok).reduce((n, d) => n + d.rowsWritten, 0)} participant-day row(s) across ${participantOi.filter((d) => d.ok).length} day(s) — FII/DII/Client positioning (contracts)`
            : `participant OI FAILED (${participantOi[0]?.note ?? "no days"})`,

          depositoryStats.some((d) => d.ok)
            ? `depository stats: ${depositoryStats.filter((d) => d.ok).map((d) => `${d.depository} ${d.rowsWritten}m`).join(" + ")} — the demat-account participation series`
            : `depository stats FAILED (${depositoryStats.map((d) => d.note.slice(0, 60)).join(" / ")})`,
          gstEway.ok
            ? `GST e-way bills: ${gstEway.rowsWritten} series row(s) — the goods-movement gauge`
            : `GST e-way bills FAILED (${gstEway.note.slice(0, 80)})`,
          bseResults.ok
            ? `BSE results filings: ${bseResults.persisted} new mirrored of ${bseResults.rowsSeen} seen across ${bseResults.pagesFetched} page(s) — the exchange's own results category`
            : `BSE results filings FAILED (${bseResults.note.slice(0, 80)})`,
          allIndicesValuation.ok
            ? `all-indices valuation: ${allIndicesValuation.rowsWritten} point(s) ${allIndicesValuation.firstDateKey ?? "?"} → ${allIndicesValuation.lastDateKey ?? "?"} — the size/style depth`
            : `all-indices valuation not filled from this network (${allIndicesValuation.note.slice(0, 80)})`,

          dividendHistory
            ? dividendHistory.ok
              ? `dividend history: ${dividendHistory.eventsWritten.toLocaleString("en-IN")} event(s) upserted across ${dividendHistory.processed} ticker(s)${dividendHistory.remainingUnswept > 0 ? ` — ${dividendHistory.remainingUnswept} left for the next run` : ""} (Yahoo 5y events=div)`
              : `dividend history FAILED (${dividendHistory.note.slice(0, 90)})`
            : "dividend history: no companies/watchlist names stored yet",
          gsecCurve.ok
            ? `G-sec curve: ${gsecCurve.series.filter((s) => s.ok).map((s) => `${s.name} ${s.value}%`).join(" · ")}`
            : `G-sec curve FAILED (${gsecCurve.note.slice(0, 90)})`,
          breadth.ok
            ? `market breadth: ${breadth.atlas?.universeCount ?? 0} names · composite ${breadth.atlas?.compositePct ?? "n/a"}/100 (${breadth.atlas?.zone ?? "n/a"})`
            : `market breadth not computable (${breadth.note})`,
          est ? `analyst estimates: ${est.note}` : "analyst estimates: no companies stored yet",
        ];
        return parts.join(" · ");
      });

      await run("announcements", async () => {
        const r = await runAnnouncementsStage();
        return `BSE feed: ${r.feedRows} rows read · ${r.persisted} new exchange filings persisted (resolved to listed companies) · ${r.newsRows} watchlist news rows refreshed`;
      });

      await run("orders", async () => {
        const { sweepOrderWins, bridgeOrderWinsToCompanyOrders, rebuildOrderBookIntakeYears } = await import("@/lib/market-data/order-tracker");
        const s = await sweepOrderWins({ force: true, backfill: true });

        const bridge = await bridgeOrderWinsToCompanyOrders();
        const intake = await rebuildOrderBookIntakeYears();
        return `${s.persisted} order win(s) persisted · ${s.completions ?? 0} completion(s) matched from ${s.searches} searches + the BSE live leg (${s.llm})${s.backfill ? ` · 3y backfill: ${s.backfill.months} month(s), ${s.backfill.hits} hit(s)` : ""} · order-book bridge: ${bridge.written} new + ${bridge.skippedExisting} existing CompanyOrder row(s), ${intake.yearsUpserted} FY intake row(s) across ${intake.companies} compan(ies)`;
      });

      await run("insider", async () => {
        const { sweepInsiderTrades } = await import("@/lib/market-data/insider-tracker");
        const s = await sweepInsiderTrades({ force: true, backfill: true });
        return `${s.persisted} insider/SAST trade(s) persisted from ${s.searches} searches + the BSE live leg (${s.llm})${s.backfill ? ` · 3y backfill: ${s.backfill.months} month(s), ${s.backfill.hits} hit(s)` : ""}`;
      });

      await run("corporate", async () => {
        const { sweepCorporateActions } = await import("@/lib/market-data/corporate-actions-tracker");
        const s = await sweepCorporateActions({ force: true, backfill: true });
        return `${s.persisted} corporate action(s) persisted from ${s.searches} searches + the BSE live leg (${s.llm})${s.backfill ? ` · 3y backfill: ${s.backfill.months} month(s), ${s.backfill.hits} hit(s)` : ""}`;
      });

      await run("deep-layers", async () => {

        const trendlyneLane = async () => {
          const { runPromoterPledgeSweep } = await import("@/lib/market-data/promoter-pledge");
          const pledge = await runPromoterPledgeSweep();
          const { runSegmentResultsSweep } = await import("@/lib/market-data/segment-results");
          const segments = await runSegmentResultsSweep();
          const { runRatingActionsSweep, runRatingRationalesPass } = await import("@/lib/market-data/rating-actions");
          const ratings = await runRatingActionsSweep();
          const rationales = await runRatingRationalesPass();
          return { pledge, segments, ratings, rationales };
        };
        const exchangeLane = async () => {
          const { runIndexMembershipSweep } = await import("@/lib/market-data/index-membership");
          const membership = await runIndexMembershipSweep();
          const { runBulkBlockDealsSweep } = await import("@/lib/market-data/bulk-block-deals");
          const deals = await runBulkBlockDealsSweep({ backfill: true, backfillMaxDays: 120 });
          return { membership, deals };
        };
        const legalLane = async () => {

          const { runLegalProceedingsSweep } = await import("@/lib/market-data/legal-proceedings");
          const legal = await runLegalProceedingsSweep();
          return { legal };
        };
        const sebiLane = async () => {

          const { fetchSebiOrders } = await import("@/lib/market-data/sebi-orders");
          const sebi = await fetchSebiOrders({ maxPages: 3 });
          return { sebi };
        };
        const mfLane = async () => {

          const { fetchMfDividendHistory } = await import("@/lib/market-data/mf-dividend-history");
          const dividends = await fetchMfDividendHistory({ limit: 25 });
          return { dividends };
        };
        const [tl, ex, lg, sb, mf] = await Promise.all([trendlyneLane(), exchangeLane(), legalLane(), sebiLane(), mfLane()]);
        const { pledge, segments, ratings, rationales } = tl;
        const { membership, deals } = ex;
        const { legal } = lg;
        const { sebi } = sb;
        const { dividends } = mf;
        return [
          `pledge ${pledge.written} written / ${pledge.swept} swept`,
          `segments ${segments.written} written / ${segments.swept} swept`,
          `ratings ${ratings.written} written (${ratings.rejected} rejected by gates)`,
          `rationales ${rationales.filled} filled / ${rationales.candidates} candidate(s)`,
          `index membership ${membership.written + membership.updated} written/updated`,
          `bulk-block deals ${deals.written} written across ${deals.days} day(s)${deals.backfill ? ` · 3y walk: ${deals.backfill.walkedDays} day(s) walked, oldest done ${deals.backfill.oldestDoneKey ?? "-"}` : ""}`,
          `legal proceedings ${legal.written} written (NCLT ${legal.ncltRows} · NCLAT ${legal.nclatRows} · SAT ${legal.satRows} parsed)`,
          `SEBI orders ${sebi.fetched} written / ${sebi.ordersSeen} seen`,
          `MF dividends ${dividends.fetched} payout row(s) / ${dividends.schemesSeen} scheme(s)`,
        ].join(" · ");
      });

      await run("ipo", async () => {
        const { sweepIpos } = await import("@/lib/market-data/ipo-tracker");
        const s = await sweepIpos({ force: true });
        return `${s.created} new + ${s.updated} updated IPO event(s) · ${s.deepQueued ?? 0} listing(s) queued for deep research (${s.llm})`;
      });

      await run("mf-deep", async () => {
        const { sweepFundDeepDive, deepSweepAutoPlan, countDeepSweepPending } = await import("@/lib/market-data/mutual-fund-tracker");
        const pending = await countDeepSweepPending().catch(() => null);
        const plan = deepSweepAutoPlan(pending?.total ?? null);
        const s = await sweepFundDeepDive({ force: true, ...plan });
        return `${s.deepened ?? 0} fund(s) deep-dived (ALL pending — no cap) · ${s.holdingsPersisted ?? 0} holdings rows (${s.llm ?? "-"})`;
      });

      await run("deep-research", async () => {
        const { sweepUserListResearch } = await import("@/lib/market-data/user-list-research");
        const s = await sweepUserListResearch();
        if (!s.ok) throw new Error(s.error ?? "user-list research sweep failed");
        return `${s.refreshed} AI dossier(s) refreshed for your list (${s.tickers} ticker(s) checked; ${s.remaining} left for the 2-hourly scheduler) — needs your AI key; degrades honestly without one`;
      });

      await run("master-pass", async () => {
        const { runDailyResearch } = await import("@/lib/research/daily-engine");
        const s = await runDailyResearch(true);
        return `daily master pass done — ${s.universeCount.toLocaleString("en-IN")} research rows, ${s.changedToday} changed today, ${s.announcementsToday} announcements today (delta + watchlist news + alerts + score snapshots + PDF reports + self-heal + improvement sweep)`;
      });

      await run("verify", async () => {
        const { runHealPass } = await import("@/lib/market-data/self-heal-service");
        const r = await runHealPass("post-fetch-all");
        return `health ${r.scoreAfter}/100 (${r.verdictAfter}) — ${r.found} gap(s) logged as open problems, every later heal pass keeps repairing them`;
      });

      if (st.fetchStatus) {
        st.fetchStatus.status = "done";
        st.fetchStatus.finishedAt = new Date().toISOString();
        st.fetchStatus.counts = { ...(st.fetchStatus.counts ?? {}), final: await snapshotCounts() };
      }
      await persistFetch();
      await logHealAction({
        category: "rebuild",
        routine: "fetch-all-complete",
        problem: "owner requested FETCH ALL DATA",
        action: `FETCH ALL DATA finished: all 15 stages ran (universe, AMFI funds, fundamentals deep sweep armed, history backfills, market context (FII/DII + G-sec + ASM/GSM + NIFTY 50 benchmark index + FRED macro history + gold history + analyst-estimate loop-all over every stored company), announcements, order tracker (+ order-book bridge into the yearly intake table), insider, corporate actions, deep governance layers (pledge/segments/ratings/index membership/bulk-block deals), IPO, mutual-fund deep sweep, AI deep research for the owner's list, daily master pass, self-heal verification). The fundamentals deep sweep continues importing in background batches until 100% — watch the AUTO-IMPORT chip.`,
        outcome: "ok",
      });
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      if (st.fetchStatus) {
        st.fetchStatus.status = "error";
        st.fetchStatus.error = msg;
        st.fetchStatus.finishedAt = new Date().toISOString();
      }
      await persistFetch();
      await logProblem({
        kind: "engine-error",
        where: "data-actions/startFetchAllData",
        detail: `fetch-all aborted: ${msg}`,
        severity: "high",
      });
    } finally {
      st.fetchRunning = false;

      if (st.fetchHeartbeat) {
        clearInterval(st.fetchHeartbeat);
        st.fetchHeartbeat = null;
      }
    }
  })();

  return st.fetchStatus;
}

async function markProblemsFixedSafe(where: string): Promise<void> {
  try {
    const { markProblemsFixed } = await import("@/lib/market-data/problem-log");
    await markProblemsFixed(where, "data-actions-stage-recovered");
  } catch {
  }
}

export async function getFetchAllStatus(): Promise<DataFetchAllStatus> {

  if (st.fetchStatus) return st.fetchStatus;

  try {
    const row = await db.appSetting.findUnique({ where: { key: DATA_FETCH_ALL_STATUS_KEY } });
    if (row) {
      const parsed = JSON.parse(row.value) as DataFetchAllStatus & { updatedAt?: number };
      if (parsed.status === "running") {
        const heartbeatFresh =
          typeof parsed.updatedAt === "number" && Date.now() - parsed.updatedAt < 120_000;
        if (!heartbeatFresh) {
          parsed.status = "interrupted";
          try {
            await db.appSetting.update({
              where: { key: DATA_FETCH_ALL_STATUS_KEY },
              data: { value: JSON.stringify({ ...parsed, updatedAt: Date.now() }) },
            });
          } catch {
          }
          if (!st.fetchInterruptedLogged) {
            st.fetchInterruptedLogged = true;
            await logProblem({
              kind: "engine-error",
              where: "data-actions/getFetchAllStatus",
              detail: "A FETCH ALL DATA run was interrupted by a server restart — the stages that finished kept their data; run FETCH ALL DATA again to complete the rest.",
              severity: "warn",
            });
            await markProblemsFixedSafe("data-actions/getFetchAllStatus");
          }
        }
      }
      return parsed;
    }
  } catch {
  }
  return freshFetchNever();
}

export function fetchAllRunning(): boolean {
  return st.fetchRunning === true;
}
