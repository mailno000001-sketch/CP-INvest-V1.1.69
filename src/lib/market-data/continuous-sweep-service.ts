import { db } from "@/lib/db";
import { logFetchFailure } from "./http";
import {
  armContinuousSweepCoordinator,
  autoFetchEnabled,
  markContinuousSweepBeat,
} from "@/lib/auto-fetch-control";
import { BOOT_STAGGER_MS, bootDeferNote, bootGraceRemainingMs } from "@/lib/boot-grace";

const CONTINUOUS_SWEEP_STATUS_KEY = "continuousSweepStatus";

export const SWEEP_COOLDOWN_MS = 30 * 60_000;

const HEARTBEAT_MS = 60_000;

const FIRST_HEARTBEAT_MS = 5_000;

const PROBE_CACHE_MS = 60_000;

const QUOTES_FRESH_MS = 36 * 60 * 60_000;

const CATCH_UP_STALL_MS = 3 * 60 * 60_000;

const POKE_MIN_GAP_MS = 10_000;

const IST_OFFSET_MS = 5.5 * 3_600_000;

export function istDateKeyOfMs(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function istWeekdayOfKey(key: string): number {

  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

function prevDayKey(key: string): string {
  return new Date(new Date(`${key}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
}

export function expectedDailyKey(nowMs: number): string {
  let key = prevDayKey(istDateKeyOfMs(nowMs));
  while (istWeekdayOfKey(key) === 0 || istWeekdayOfKey(key) === 6) key = prevDayKey(key);
  return key;
}

export function expectedNavKey(nowMs: number): string {
  let key = prevDayKey(expectedDailyKey(nowMs));
  while (istWeekdayOfKey(key) === 0 || istWeekdayOfKey(key) === 6) key = prevDayKey(key);
  return key;
}

const EXPECTED_KEY_MAX_WALK_DAYS = 40;

function isTradingDayKey(dateKey: string, holidayKeys: ReadonlySet<string>): boolean {
  const dow = istWeekdayOfKey(dateKey);
  if (dow === 0 || dow === 6) return false;
  return !holidayKeys.has(dateKey);
}

function expectedDailyKeySkipping(holidayKeys: ReadonlySet<string>, nowMs: number): string {
  let key = prevDayKey(istDateKeyOfMs(nowMs));
  let walked = 0;
  while (!isTradingDayKey(key, holidayKeys) && walked < EXPECTED_KEY_MAX_WALK_DAYS) {
    key = prevDayKey(key);
    walked++;
  }
  return key;
}

function expectedNavKeySkipping(holidayKeys: ReadonlySet<string>, nowMs: number): string {
  let key = prevDayKey(expectedDailyKeySkipping(holidayKeys, nowMs));
  let walked = 0;
  while (!isTradingDayKey(key, holidayKeys) && walked < EXPECTED_KEY_MAX_WALK_DAYS) {
    key = prevDayKey(key);
    walked++;
  }
  return key;
}

export interface SweepPaceInput {
  now: number;

  enabled: boolean;

  sweepInFlight: boolean;

  fetchAllInFlight: boolean;

  dataComplete: boolean | null;

  catchUpFullDone: boolean;

  lastSweepEndedAt: number | null;
  cooldownMs: number;

  stallGuardTripped: boolean;
}

export type SweepPaceAction =
  | { action: "off" }
  | { action: "waiting"; reason: "sweep-in-flight" | "fetch-all-in-flight" }
  | { action: "start-full" }
  | { action: "refresh" }
  | { action: "cooldown"; nextSweepAt: number; remainingMs: number };

export function decideSweepAction(input: SweepPaceInput): SweepPaceAction {
  if (!input.enabled) return { action: "off" };
  if (input.sweepInFlight) return { action: "waiting", reason: "sweep-in-flight" };
  if (input.fetchAllInFlight) return { action: "waiting", reason: "fetch-all-in-flight" };

  const incomplete = input.dataComplete !== true;
  if (incomplete && !input.stallGuardTripped) {

    return input.catchUpFullDone ? { action: "refresh" } : { action: "start-full" };
  }

  if (input.lastSweepEndedAt == null) return { action: "refresh" };
  const elapsed = input.now - input.lastSweepEndedAt;
  if (elapsed >= input.cooldownMs) return { action: "refresh" };
  return {
    action: "cooldown",
    nextSweepAt: input.lastSweepEndedAt + input.cooldownMs,
    remainingMs: input.cooldownMs - elapsed,
  };
}

export interface ProbeFailure {
  id: string;
  note: string;
}

export interface DataCurrencyProbe {
  complete: boolean;
  failures: ProbeFailure[];
  checkedAt: number;

  summary: string;
}

export async function probeDataCurrency(nowMs: number): Promise<DataCurrencyProbe> {
  const failures: ProbeFailure[] = [];
  const push = (id: string, note: string) => failures.push({ id, note });

  let holidayKeys = new Set<string>();
  try {
    const { getStoredHolidayKeys } = await import("@/lib/market-data/trading-holidays");
    holidayKeys = await getStoredHolidayKeys();
  } catch {
    holidayKeys = new Set();
  }
  const expectedDaily = expectedDailyKeySkipping(holidayKeys, nowMs);
  const expectedNav = expectedNavKeySkipping(holidayKeys, nowMs);

  try {
    const n = await db.liveStock.count();
    if (n === 0) push("universe", "the stock universe is not fetched yet (0 securities)");
  } catch (e) {
    push("universe", `could not read the universe: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const latest = await db.liveStock.findFirst({ orderBy: { updatedAt: "desc" }, select: { updatedAt: true } });
    if (!latest || nowMs - latest.updatedAt.getTime() > QUOTES_FRESH_MS) {
      push(
        "quotes",
        latest
          ? `live quotes are stale (last refresh ${latest.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC)`
          : "live quotes have never been fetched",
      );
    }
  } catch (e) {
    push("quotes", `could not read quote freshness: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const latest = await db.stockPricePoint.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    if (!latest || latest.dateKey < expectedDaily) {
      push(
        "prices",
        latest
          ? `daily price history stops at ${latest.dateKey} (expected through ${expectedDaily})`
          : `no daily price history stored yet (expected through ${expectedDaily})`,
      );
    }
  } catch (e) {
    push("prices", `could not read price history: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const funds = await db.mutualFund.count();
    if (funds > 0) {
      const latest = await db.fundNavPoint.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
      if (!latest || latest.dateKey < expectedNav) {
        push(
          "navs",
          latest
            ? `fund NAVs stop at ${latest.dateKey} (expected through ${expectedNav})`
            : `no fund NAV points stored yet (expected through ${expectedNav})`,
        );
      }
    }
  } catch (e) {
    push("navs", `could not read fund NAVs: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const latest = await db.marketFlowDay.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    if (!latest || latest.dateKey < expectedDaily) {
      push(
        "flows",
        latest
          ? `FII/DII market flows stop at ${latest.dateKey} (expected through ${expectedDaily})`
          : "no FII/DII market flow days stored yet",
      );
    }
  } catch (e) {
    push("flows", `could not read market flows: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const day = await db.researchDay.findUnique({ where: { dateKey: istDateKeyOfMs(nowMs) }, select: { status: true } });
    if (day?.status !== "done") {
      push("master-pass", day ? "today's daily master pass is still running or interrupted" : "today's daily master pass has not run yet");
    }
  } catch (e) {
    push("master-pass", `could not read the research day: ${(e as Error).message.slice(0, 90)}`);
  }

  try {
    const { getSyncStatus } = await import("@/lib/market-data/live-import");
    const sync = getSyncStatus();
    if (sync.running) {
      push(
        "import-idle",
        sync.total > 0
          ? `the fundamentals import is still running (${sync.done}/${sync.total} — ${sync.phase})`
          : `the fundamentals import is still running (${sync.phase})`,
      );
    }
  } catch (e) {
    push("import-idle", `could not read the import status: ${(e as Error).message.slice(0, 90)}`);
  }

  return {
    complete: failures.length === 0,
    failures,
    checkedAt: nowMs,
    summary:
      failures.length === 0
        ? `all datasets current through ${expectedDaily}`
        : `${failures.length} dataset(s) not current through ${expectedDaily}: ${failures.map((f) => f.id).join(", ")}`,
  };
}

interface SweepStageNote {
  id: string;
  ok: boolean;
  ms: number;
  note: string;
}

interface CoordinatorGlobalState {
  armed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  sweepInFlight: boolean;

  heartbeatInFlight: boolean;
  lastSweepStartedAt: number | null;
  lastSweepEndedAt: number | null;
  lastSweepKind: "full" | "refresh" | null;
  lastSweepStages: SweepStageNote[];
  sweepsCompleted: number;
  catchUpFullDone: boolean;
  catchUpChainRunning: boolean;
  catchUpStartedAt: number | null;
  stallGuardTripped: boolean;
  lastFailuresSignature: string | null;
  stallGuardLogged: boolean;
  lastError: string | null;
  mode: "off" | "catch-up" | "steady";
  probeCache: DataCurrencyProbe | null;
  lastPersistedJson: string | null;
  bootDeferLogged: boolean;
  lastPokeAt: number;
  onSince: number | null;
}

const G = globalThis as typeof globalThis & { __ccContinuousSweep?: CoordinatorGlobalState };

function state(): CoordinatorGlobalState {
  return (G.__ccContinuousSweep ??= {
    armed: false,
    timer: null,
    sweepInFlight: false,
    heartbeatInFlight: false,
    lastSweepStartedAt: null,
    lastSweepEndedAt: null,
    lastSweepKind: null,
    lastSweepStages: [],
    sweepsCompleted: 0,
    catchUpFullDone: false,
    catchUpChainRunning: false,
    catchUpStartedAt: null,
    stallGuardTripped: false,
    lastFailuresSignature: null,
    stallGuardLogged: false,
    lastError: null,
    mode: "off",
    probeCache: null,
    lastPersistedJson: null,
    bootDeferLogged: false,
    lastPokeAt: 0,
    onSince: null,
  });
}

function underTestRunner(): boolean {
  return process.env.CC_TEST_RUNNER === "1";
}

export interface ContinuousSweepStatus {
  mode: "off" | "catch-up" | "steady";
  detail: string;
  sweepInFlight: boolean;
  fetchAllInFlight: boolean;
  lastSweepKind: "full" | "refresh" | null;
  lastSweepStartedAt: string | null;
  lastSweepEndedAt: string | null;
  lastSweepStages: SweepStageNote[];
  sweepsCompleted: number;
  nextSweepAt: string | null;
  dataComplete: boolean | null;
  probeSummary: string | null;
  probeFailures: ProbeFailure[];
  stallGuardTripped: boolean;
  onSince: string | null;
}

export async function getContinuousSweepStatus(): Promise<ContinuousSweepStatus> {
  const s = state();
  let fetchAllInFlight = false;
  try {
    const { fetchAllRunning } = await import("@/lib/market-data/data-actions-service");
    fetchAllInFlight = fetchAllRunning();
  } catch {
  }
  const probe = s.probeCache;
  const coolingUntil =
    s.mode === "steady" && s.lastSweepEndedAt != null && !s.sweepInFlight && !fetchAllInFlight
      ? s.lastSweepEndedAt + SWEEP_COOLDOWN_MS
      : null;
  const detail =
    s.mode === "off"
      ? "Auto-fetch is OFF — nothing sweeps automatically; your fetch buttons always work."
      : s.sweepInFlight
        ? s.lastSweepKind === "full"
          ? "Catch-up sweep running (the full FETCH ALL stages)…"
          : "Refresh sweep running…"
        : fetchAllInFlight
          ? "Catch-up sweep running (the full FETCH ALL stages)…"
          : s.mode === "catch-up"
            ? s.stallGuardTripped
              ? `Catch-up stalled on an unreachable source — keeping the 30-minute pace instead of hammering it. ${probe?.summary ?? ""}`.trim()
              : `Catching up — sweeping continuously until every dataset is current. ${probe?.summary ?? ""}`.trim()
            : coolingUntil != null && coolingUntil > Date.now()
              ? `Up to date — next full sweep in ${Math.max(1, Math.round((coolingUntil - Date.now()) / 60_000))} min (30-minute cooldown).`
              : "Up to date — next full sweep due now (30-minute cadence).";
  return {
    mode: s.mode,
    detail,
    sweepInFlight: s.sweepInFlight,
    fetchAllInFlight,
    lastSweepKind: s.lastSweepKind,
    lastSweepStartedAt: s.lastSweepStartedAt != null ? new Date(s.lastSweepStartedAt).toISOString() : null,
    lastSweepEndedAt: s.lastSweepEndedAt != null ? new Date(s.lastSweepEndedAt).toISOString() : null,
    lastSweepStages: s.lastSweepStages,
    sweepsCompleted: s.sweepsCompleted,
    nextSweepAt: coolingUntil != null ? new Date(coolingUntil).toISOString() : null,
    dataComplete: probe?.complete ?? null,
    probeSummary: probe?.summary ?? null,
    probeFailures: probe?.failures ?? [],
    stallGuardTripped: s.stallGuardTripped,
    onSince: s.onSince != null ? new Date(s.onSince).toISOString() : null,
  };
}

async function persistStatus(): Promise<void> {
  try {
    const json = JSON.stringify(await getContinuousSweepStatus());
    const s = state();
    if (json === s.lastPersistedJson) return;
    s.lastPersistedJson = json;
    await db.appSetting.upsert({
      where: { key: CONTINUOUS_SWEEP_STATUS_KEY },
      update: { value: json },
      create: { key: CONTINUOUS_SWEEP_STATUS_KEY, value: json },
    });
  } catch {
  }
}

async function runRefreshSweepOnce(nowMs: number): Promise<void> {
  const s = state();
  s.lastSweepKind = "refresh";
  s.lastSweepStartedAt = nowMs;
  const stages: SweepStageNote[] = [];
  const stage = async (id: string, fn: () => Promise<string>): Promise<void> => {
    const t0 = Date.now();
    try {
      const note = await fn();
      stages.push({ id, ok: true, ms: Date.now() - t0, note: note.slice(0, 160) });
    } catch (e) {
      stages.push({ id, ok: false, ms: Date.now() - t0, note: (e as Error).message.slice(0, 160) });
    }
  };

  await stage("universe-local", async () => {
    const { ensureUniverse } = await import("@/lib/market-data/universe");
    await ensureUniverse({ localOnly: true });
    return "universe directory loaded locally";
  });

  await stage("quotes", async () => {
    const { syncTickertapeQuotes } = await import("@/lib/market-data/universe");
    await syncTickertapeQuotes();
    return "live quote snapshots refreshed";
  });

  await stage("market-context", async () => {
    const { sweepMarketFlows } = await import("@/lib/market-data/market-flow");
    const { sweepGsecYield, sweepGsec2yYield, sweepMacroSeries, sweepCrossAssetHistory } = await import("@/lib/market-data/market-indicators");
    const { sweepSurveillance } = await import("@/lib/market-data/surveillance");
    const { sweepTradingHolidays } = await import("@/lib/market-data/trading-holidays");
    const { fetchBenchmarkIndex } = await import("@/lib/market-data/benchmark-index");
    const parts: string[] = [];
    const flows = await sweepMarketFlows().catch(() => null);
    if (flows) parts.push(`FII/DII ${flows.rowsWritten}d`);
    const gsec = await sweepGsecYield().catch(() => null);
    if (gsec) parts.push(`G-sec 10Y ${gsec.yieldPct}%`);
    const gsec2y = await sweepGsec2yYield().catch(() => null);
    if (gsec2y) parts.push(`G-sec 2Y ${gsec2y.yieldPct}%`);

    const macro = await sweepMacroSeries().catch(() => null);
    if (macro) parts.push(`macro ${macro.filter((m) => m.ok).length}/${macro.length}`);

    const cross = await sweepCrossAssetHistory().catch(() => null);
    if (cross) parts.push(`cross-asset ${cross.filter((c) => c.ok).length}/${cross.length}`);

    const holidays = await sweepTradingHolidays().catch(() => null);
    if (holidays) parts.push(holidays.ok ? `holidays ${holidays.stored}` : `holidays FAILED (${holidays.note.slice(0, 60)})`);
    const surv = await sweepSurveillance().catch(() => null);
    if (surv) parts.push(`ASM/GSM ${surv.written}`);
    const bench = await fetchBenchmarkIndex().catch(() => null);
    if (bench) parts.push(`NIFTY 50 +${bench.pointsWritten}`);

    const { syncGoogleTrends } = await import("@/lib/market-data/google-trends");
    const trends = await syncGoogleTrends().catch(() => null);
    if (trends) parts.push(trends.ok ? `Google Trends ${trends.rowsWritten}q` : `Google Trends FAILED (${trends.note.slice(0, 60)})`);
    const { syncPpacFuelPrices } = await import("@/lib/market-data/ppac-fuel");
    const ppac = await syncPpacFuelPrices().catch(() => null);
    if (ppac) parts.push(ppac.ok ? `PPAC fuel ${ppac.rowsWritten}r` : `PPAC fuel FAILED (${ppac.note.slice(0, 60)})`);
    return parts.length > 0 ? parts.join(" · ") : "market context sources unreachable";
  });

  await stage("announcements", async () => {
    const { runAnnouncementsStage } = await import("@/lib/market-data/data-actions-service");
    const r = await runAnnouncementsStage();
    return `BSE feed ${r.feedRows} rows · ${r.persisted} new filings · ${r.newsRows} news rows`;
  });

  await stage("orders", async () => {
    const { sweepOrderWins, bridgeOrderWinsToCompanyOrders, rebuildOrderBookIntakeYears } = await import("@/lib/market-data/order-tracker");
    const r = await sweepOrderWins();

    const bridge = await bridgeOrderWinsToCompanyOrders().catch(() => null);
    const intake = bridge ? await rebuildOrderBookIntakeYears().catch(() => null) : null;
    const bridgeNote = bridge ? ` · order-book bridge +${bridge.written}` : "";
    return `${r.persisted} new order win(s) · ${r.completions ?? 0} completion(s)${r.error ? ` · ${r.error}` : ""}${bridgeNote}${intake ? ` · FY intake ${intake.yearsUpserted}` : ""}`;
  });
  await stage("insider", async () => {
    const { sweepInsiderTrades } = await import("@/lib/market-data/insider-tracker");
    const r = await sweepInsiderTrades();
    return `${r.persisted} insider/SAST trade(s) persisted${r.error ? ` · ${r.error}` : ""}`;
  });
  await stage("corporate", async () => {
    const { sweepCorporateActions } = await import("@/lib/market-data/corporate-actions-tracker");
    const r = await sweepCorporateActions();
    return `${r.persisted} corporate action(s) persisted${r.error ? ` · ${r.error}` : ""}`;
  });

  await stage("deep-layers", async () => {
    const { runPromoterPledgeSweep } = await import("@/lib/market-data/promoter-pledge");
    const { runSegmentResultsSweep } = await import("@/lib/market-data/segment-results");
    const { runRatingActionsSweep, runRatingRationalesPass } = await import("@/lib/market-data/rating-actions");
    const { runIndexMembershipSweep } = await import("@/lib/market-data/index-membership");
    const { runBulkBlockDealsSweep } = await import("@/lib/market-data/bulk-block-deals");
    const { runLegalProceedingsSweep } = await import("@/lib/market-data/legal-proceedings");
    const { fetchSebiOrders } = await import("@/lib/market-data/sebi-orders");
    const pledge = await runPromoterPledgeSweep();
    const segments = await runSegmentResultsSweep();
    const ratings = await runRatingActionsSweep();
    const membership = await runIndexMembershipSweep();
    const deals = await runBulkBlockDealsSweep();

    const legal = await runLegalProceedingsSweep();

    const sebi = await fetchSebiOrders({ maxPages: 3 });
    const rationales = await runRatingRationalesPass();
    return [
      `pledge ${pledge.written}/${pledge.swept}`,
      `segments ${segments.written}/${segments.swept}`,
      `ratings ${ratings.written}`,
      `rationales ${rationales.filled} filled`,
      `index membership ${membership.written + membership.updated}`,
      `bulk-block deals ${deals.written}/${deals.days}d`,
      `legal proceedings ${legal.written} written (NCLT ${legal.ncltRows} · NCLAT ${legal.nclatRows} · SAT ${legal.satRows})`,
      `SEBI orders ${sebi.fetched} written / ${sebi.ordersSeen} seen`,
    ].join(" · ");
  });
  await stage("ipo", async () => {
    const { sweepIpos } = await import("@/lib/market-data/ipo-tracker");
    const r = await sweepIpos();
    return `${r.created} new + ${r.updated} updated IPO event(s)${r.error ? ` · ${r.error}` : ""}`;
  });

  await stage("mf-amfi", async () => {
    const { importAmfiMasterList } = await import("@/lib/market-data/mutual-fund-tracker");
    const r = await importAmfiMasterList();
    return r.fetched ? `AMFI master refreshed · ${r.navPointsRecorded} NAV point(s)` : r.error ?? "AMFI unreachable";
  });
  await stage("mf-deep", async () => {
    const { countDeepSweepPending, deepSweepAutoPlan, sweepFundDeepDive } = await import(
      "@/lib/market-data/mutual-fund-tracker"
    );
    const pending = await countDeepSweepPending().catch(() => null);
    if (pending == null) return "pending-count unreadable — skipped honestly";
    const plan = deepSweepAutoPlan(pending.total);
    const r = await sweepFundDeepDive({ ...plan });
    return `${r.deepened ?? 0} fund(s) deep-dived of ${pending.total} pending${r.error ? ` · ${r.error}` : ""}`;
  });

  await stage("user-list", async () => {
    const { sweepUserListResearch } = await import("@/lib/market-data/user-list-research");
    const r = await sweepUserListResearch();
    return r.ok ? `${r.refreshed} dossier(s) refreshed` : r.error ?? "sweep unavailable";
  });

  await stage("master-pass", async () => {
    const { runDailyResearch } = await import("@/lib/research/daily-engine");
    const r = await runDailyResearch(false);
    return `daily master pass: ${r.universeCount.toLocaleString("en-IN")} research rows · ${r.changedToday} changed today`;
  });

  s.lastSweepStages = stages;
  const failed = stages.filter((x) => !x.ok).length;
  console.log(
    `[continuous-sweep] refresh sweep done: ${stages.length - failed}/${stages.length} stages ok` +
      (failed > 0 ? ` · ${failed} failed (honest notes in the stage list)` : ""),
  );
}

async function fetchAllChainRunning(): Promise<boolean> {
  try {
    const { fetchAllRunning } = await import("@/lib/market-data/data-actions-service");
    return fetchAllRunning();
  } catch {
    return false;
  }
}

export async function continuousSweepHeartbeat(): Promise<void> {
  const s = state();

  if (s.heartbeatInFlight) return;
  s.heartbeatInFlight = true;
  try {
    if (!s.armed) return;
    markContinuousSweepBeat();
    const now = Date.now();
    try {
      const { pruneHistoryOlderThanCap } = await import("./history-cap");
      void pruneHistoryOlderThanCap().catch(() => undefined);
    } catch {
    }

    if (!(await autoFetchEnabled())) {
      if (s.mode !== "off") {
        console.log("[continuous-sweep] auto-fetch OFF — continuous sweeping stopped (manual fetch buttons always work)");
        s.mode = "off";
        s.catchUpFullDone = false;
        s.catchUpChainRunning = false;
        s.catchUpStartedAt = null;
        s.stallGuardTripped = false;
        s.lastFailuresSignature = null;
        s.onSince = null;
        s.probeCache = null;
        await persistStatus();
      }
      return;
    }
    if (s.mode === "off") {
      s.mode = "catch-up";
      s.onSince = now;
      console.log("[continuous-sweep] auto-fetch ON — continuous sweeping starts (catch-up first, then one sweep per 30-minute cooldown)");
    }

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.continuousSweep);
    if (graceLeft > 0) {
      if (!s.bootDeferLogged) {
        s.bootDeferLogged = true;
        bootDeferNote("continuous-sweep coordinator", graceLeft);
      }
      return;
    }

    if (s.catchUpChainRunning) {
      if (await fetchAllChainRunning()) return;
      s.catchUpChainRunning = false;
      s.catchUpFullDone = true;
      s.probeCache = null;
      console.log("[continuous-sweep] the FETCH ALL catch-up chain finished — re-probing data currency…");
    }
    if (s.sweepInFlight) return;
    if (await fetchAllChainRunning()) return;

    if (s.probeCache == null || now - s.probeCache.checkedAt > PROBE_CACHE_MS) {
      s.probeCache = await probeDataCurrency(now);
    }
    const probe = s.probeCache;

    if (!probe.complete && !s.stallGuardTripped) {
      const signature = probe.failures.map((f) => f.id).sort().join(",");
      if (signature !== s.lastFailuresSignature) {
        s.catchUpStartedAt = now;
      } else {
        s.catchUpStartedAt ??= now;
      }
      if (signature === s.lastFailuresSignature && now - s.catchUpStartedAt > CATCH_UP_STALL_MS) {
        s.stallGuardTripped = true;
        console.error(
          `[continuous-sweep] STALL GUARD: catch-up has made no progress for ${Math.round(CATCH_UP_STALL_MS / 3_600_000)}h (${probe.summary}) — switching to the steady 30-minute pace instead of hammering an unreachable source`,
        );
        try {
          const { logProblem } = await import("@/lib/market-data/problem-log");
          await logProblem({
            kind: "engine-error",
            where: "continuous-sweep/stall-guard",
            detail: `catch-up stalled for >3h on: ${probe.summary}. The coordinator switched to the steady 30-minute pace (an external source is unreachable — not a bug in the app).`,
            severity: "warn",
          });
        } catch {
        }
      }
      s.lastFailuresSignature = signature;
    } else if (probe.complete) {
      s.stallGuardTripped = false;
      s.lastFailuresSignature = null;
      s.catchUpStartedAt = null;
    }

    const decision = decideSweepAction({
      now,
      enabled: true,
      sweepInFlight: s.sweepInFlight,
      fetchAllInFlight: await fetchAllChainRunning(),
      dataComplete: probe.complete,
      catchUpFullDone: s.catchUpFullDone,
      lastSweepEndedAt: s.lastSweepEndedAt,
      cooldownMs: SWEEP_COOLDOWN_MS,
      stallGuardTripped: s.stallGuardTripped,
    });

    if (decision.action === "start-full") {
      if (underTestRunner()) {

        s.catchUpFullDone = true;
        return;
      }
      console.log("[continuous-sweep] catch-up sweep: starting the full FETCH ALL chain (14 stages, single-flight)");
      try {
        const { startFetchAllData } = await import("@/lib/market-data/data-actions-service");
        const st = startFetchAllData();
        s.catchUpChainRunning = st.status === "running";
        s.lastSweepKind = "full";
        s.lastSweepStartedAt = now;
        if (!s.catchUpChainRunning) s.catchUpFullDone = true;
        s.catchUpStartedAt ??= now;
      } catch (e) {
        s.catchUpFullDone = true;
        s.lastError = (e as Error).message.slice(0, 160);
      }
      await persistStatus();
      return;
    }

    if (decision.action === "refresh") {
      if (underTestRunner()) return;
      s.sweepInFlight = true;
      s.mode = probe.complete ? "steady" : "catch-up";
      try {
        await runRefreshSweepOnce(Date.now());
      } catch (e) {
        s.lastError = (e as Error).message.slice(0, 160);
        logFetchFailure("[continuous-sweep] refresh sweep failed (heartbeat will retry)", (e as Error).message);
      } finally {
        s.sweepInFlight = false;
        s.lastSweepEndedAt = Date.now();
        s.sweepsCompleted++;
        s.probeCache = null;
      }

      s.probeCache = await probeDataCurrency(Date.now());
      s.mode = s.probeCache.complete ? "steady" : "catch-up";
      await persistStatus();
      return;
    }

    if (s.mode !== (probe.complete ? "steady" : s.stallGuardTripped ? "steady" : "catch-up")) {
      s.mode = probe.complete || s.stallGuardTripped ? "steady" : "catch-up";
      await persistStatus();
    }
  } catch (err) {
    logFetchFailure("[continuous-sweep] heartbeat failed (re-arming anyway)", (err as Error).message);
  } finally {
    state().heartbeatInFlight = false;
  }
}

function autoSchedule(ms: number): void {
  const s = state();
  if (s.timer != null) return;
  s.timer = setTimeout(() => {
    state().timer = null;
    void continuousSweepHeartbeat().finally(() => {
      if (state().armed) autoSchedule(HEARTBEAT_MS);
    });
  }, ms);
}

export function ensureContinuousSweepScheduler(): void {
  const s = state();
  s.armed = true;
  armContinuousSweepCoordinator();
  markContinuousSweepBeat();
  if (s.timer != null) return;
  autoSchedule(FIRST_HEARTBEAT_MS);
}

export function pokeContinuousSweep(): void {
  const s = state();
  const now = Date.now();
  if (now - s.lastPokeAt < POKE_MIN_GAP_MS) return;
  s.lastPokeAt = now;
  void continuousSweepHeartbeat();
}

export function resetContinuousSweepForTests(): void {
  const s = state();
  if (s.timer != null) {
    clearTimeout(s.timer);
    s.timer = null;
  }
  delete G.__ccContinuousSweep;
}
