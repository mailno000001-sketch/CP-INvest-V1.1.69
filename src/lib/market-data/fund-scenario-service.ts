import { db } from "@/lib/db";
import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { totalReturnSeries } from "@/lib/engine/fund-rolling";
import { loadIdcwPayoutsForAmfiCode } from "@/lib/market-data/mf-dividend-history";
import {
  simulateFundScenarioOutcomes,
  FUND_SCENARIO_METHOD,
  FUND_SCENARIO_METHOD_POOLED,
  FUND_SCENARIO_HORIZON_YEARS,
  FUND_SCENARIO_DEFAULT_PATHS,
  FUND_SCENARIO_MIN_MONTH_ENDS,
  type FundScenarioNavPoint,
} from "@/lib/engine/fund-scenario-mc";
import { ensureGoalProfile } from "@/lib/goal-service";
import { requiredCagrWithProgram } from "@/lib/engine/goal-math";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const DAILY_DUE_MINUTES = 21 * 60 + 30;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const POOLED_PEER_MAX_FUNDS = 12;
const POOLED_PEER_NAV_TAKE = 1000;

export const FUND_SCENARIO_COMPLETED_DATE_SETTING = "fundScenarios.completedDate";

const DEFAULT_PATHS = FUND_SCENARIO_DEFAULT_PATHS;

export interface FundScenarioAbstention {
  fundKey: string;
  schemeName: string;
  reason: string;
}

export interface FundScenarioPassResult {
  ranAt: string;
  asOfKey: string;
  funds: number;
  rowsWritten: number;
  abstained: number;
  errors: string[];
  abstentions: FundScenarioAbstention[];
}

interface ServiceState {
  running: boolean;
  inFlight: Promise<FundScenarioPassResult> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __fundScenario?: ServiceState };
const state: ServiceState = (g.__fundScenario ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function istMinutesSinceMidnight(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isFundScenarioDue(now: Date = new Date()): boolean {
  return istMinutesSinceMidnight(now) >= DAILY_DUE_MINUTES;
}

export async function getFundScenarioCompletedDate(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: FUND_SCENARIO_COMPLETED_DATE_SETTING } });
  return row?.value ?? null;
}

async function setCompletedDate(dateKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: FUND_SCENARIO_COMPLETED_DATE_SETTING },
    create: { key: FUND_SCENARIO_COMPLETED_DATE_SETTING, value: dateKey },
    update: { value: dateKey },
  });
}

function seedFromFundKey(fundKey: string): number {
  let h = 5381;
  for (let i = 0; i < fundKey.length; i++) {
    h = ((h << 5) + h + fundKey.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}

async function loadPooledPeerNavPoints(category: string, excludeFundId: string): Promise<FundScenarioNavPoint[][]> {
  const peers = await db.mutualFund.findMany({
    where: { category, id: { not: excludeFundId } },
    select: { id: true, amfiCode: true },
    take: POOLED_PEER_MAX_FUNDS,
    orderBy: { id: "asc" },
  });
  const out: FundScenarioNavPoint[][] = [];
  for (const peer of peers) {
    try {
      const rows = await db.fundNavPoint.findMany({
        where: { fundId: peer.id },
        orderBy: { dateKey: "desc" },
        take: POOLED_PEER_NAV_TAKE,
        select: { dateKey: true, nav: true },
      });
      if (rows.length === 0) continue;

      rows.reverse();
      let pts: FundScenarioNavPoint[] = rows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));

      if (rows.length === POOLED_PEER_NAV_TAKE) {
        const partialYm = rows[0]!.dateKey.slice(0, 7);
        pts = pts.filter((p) => p.dateKey.slice(0, 7) !== partialYm);
      }

      const payouts = peer.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(peer.amfiCode) : [];
      if (payouts.length > 0) {
        const tr = totalReturnSeries(pts, payouts);
        if (tr.reinvestedPayouts > 0) {
          pts = tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit }));
        }
      }
      if (pts.length > 0) out.push(pts);
    } catch {
    }
  }
  return out;
}

export function runFundScenarioPass(
  opts: { asOfKey?: string; nPaths?: number } = {},
): Promise<FundScenarioPassResult> {

  const key = opts.asOfKey ?? istDateKey(new Date());
  if (!DATE_KEY_RE.test(key)) {
    const err = new Error(`fund-scenario: asOfKey must be an IST dateKey "YYYY-MM-DD" (got ${JSON.stringify(key)})`);
    console.error("[fund-scenario] pass refused:", err.message);
    return Promise.reject(err);
  }
  const nPaths = Number.isFinite(opts.nPaths) && (opts.nPaths as number) >= 500 ? Math.floor(opts.nPaths as number) : DEFAULT_PATHS;
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<FundScenarioPassResult> => {
    try {
      const ranAt = new Date().toISOString();
      const abstentions: FundScenarioAbstention[] = [];
      const errors: string[] = [];
      let rowsWritten = 0;

      let goalPaceAnnualPct: number | null = null;
      try {
        const goalProfile = await ensureGoalProfile();
        goalPaceAnnualPct = requiredCagrWithProgram({
          startCapital: goalProfile.startCapital,
          monthlySip: goalProfile.monthlySip,
          stepUpPct: goalProfile.stepUpPct,
          targetCorpus: goalProfile.targetCorpus,
          horizonYears: goalProfile.horizonYears,
          assumedCagrPct: goalProfile.assumedCagrPct,
          volPct: goalProfile.volPct,
        });
      } catch {
        goalPaceAnnualPct = null;
      }

      const watchRows = await db.watchlistItem.findMany({
        where: { kind: "FUND" },
        select: { ticker: true },
        orderBy: { addedAt: "asc" },
      });
      const fundIds = watchRows.map((w) => w.ticker).filter((t): t is string => Boolean(t));

      for (const fundId of fundIds) {
        try {
          const fund = await db.mutualFund.findUnique({
            where: { id: fundId },
            select: { id: true, schemeName: true, amfiCode: true, category: true },
          });
          if (!fund) {
            abstentions.push({
              fundKey: fundId,
              schemeName: fundId,
              reason: "watchlist entry does not resolve to a stored fund row — removed from the watchlist or never swept",
            });
            continue;
          }

          const projectionRow = await db.fundProjection.findUnique({
            where: { fundId },
            select: { json: true },
          });
          let basePct: number | null = null;
          if (projectionRow) {
            try {
              const parsed = JSON.parse(projectionRow.json) as { basePct?: number | null };
              basePct = typeof parsed?.basePct === "number" && Number.isFinite(parsed.basePct) ? parsed.basePct : null;
            } catch {
              basePct = null;
            }
          }
          if (basePct === null) {
            abstentions.push({
              fundKey: fund.id,
              schemeName: fund.schemeName,
              reason:
                "no stored base-case projection yet — the engine-refresh pass (21:00 IST) or the drawer's PREPARE/COMPUTE button persists one; the distribution is measured against that base, so it abstains until it exists",
            });
            continue;
          }

          const navRows = await db.fundNavPoint.findMany({
            where: { fundId },
            orderBy: { dateKey: "asc" },
            select: { dateKey: true, nav: true },
          });
          const payouts = fund.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(fund.amfiCode) : [];
          const navPointsForEngine =
            payouts.length > 0
              ? (() => {
                  const tr = totalReturnSeries(
                    navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav })),
                    payouts,
                  );
                  return tr.reinvestedPayouts > 0
                    ? tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit }))
                    : navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
                })()
              : navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));

          const ownMonthEnds = new Set(
            navPointsForEngine
              .filter((p) => DATE_KEY_RE.test(p.dateKey))
              .map((p) => p.dateKey.slice(0, 7)),
          ).size;
          const pooledPeerNavPoints =
            ownMonthEnds < FUND_SCENARIO_MIN_MONTH_ENDS && fund.category != null && fund.category.trim() !== ""
              ? await loadPooledPeerNavPoints(fund.category, fund.id).catch(() => [] as FundScenarioNavPoint[][])
              : null;

          const result = simulateFundScenarioOutcomes({
            navPoints: navPointsForEngine,
            basePct,
            horizons: FUND_SCENARIO_HORIZON_YEARS,
            nPaths,
            seed: seedFromFundKey(fund.id),
            goalPaceAnnualPct,
            pooledPeerNavPoints,
          });
          if (!result.usable) {
            abstentions.push({ fundKey: fund.id, schemeName: fund.schemeName, reason: result.insufficientReason ?? "engine abstained" });
            continue;
          }

          const methodForRow = result.modelSource === "category-pooled" ? FUND_SCENARIO_METHOD_POOLED : FUND_SCENARIO_METHOD;

          for (const o of result.outcomes) {
            await db.fundScenarioOutcome.upsert({
              where: {
                fundKey_asOfKey_horizonYears_mode: {
                  fundKey: fund.id,
                  asOfKey: key,
                  horizonYears: o.horizonYears,
                  mode: o.mode,
                },
              },
              create: {
                fundKey: fund.id,
                asOfKey: key,
                horizonYears: o.horizonYears,
                mode: o.mode,
                p10FinalPct: o.p10FinalPct,
                p50FinalPct: o.p50FinalPct,
                p90FinalPct: o.p90FinalPct,
                successProbPct: o.successProbPct,
                method: methodForRow,
              },
              update: {
                p10FinalPct: o.p10FinalPct,
                p50FinalPct: o.p50FinalPct,
                p90FinalPct: o.p90FinalPct,
                successProbPct: o.successProbPct,
                method: methodForRow,
              },
            });
            rowsWritten++;
          }
        } catch (e) {
          errors.push(`${fundId}: ${(e as Error).message?.slice(0, 140) ?? "failed"}`);
        }
      }

      const report: FundScenarioPassResult = {
        ranAt,
        asOfKey: key,
        funds: fundIds.length,
        rowsWritten,
        abstained: abstentions.length,
        errors,
        abstentions,
      };
      console.log(
        `[fund-scenario] pass: asOf ${key} — ${fundIds.length} watched fund(s) · ${rowsWritten} outcome rows · ${abstentions.length} abstained (thin data / no base case, reasons logged)${errors.length > 0 ? ` · ${errors.length} error(s)` : ""} · ${ranAt}`,
      );
      if (abstentions.length > 0) {
        for (const a of abstentions.slice(0, 8)) {
          console.log(`[fund-scenario]   abstained: ${a.schemeName} — ${a.reason}`);
        }
        if (abstentions.length > 8) console.log(`[fund-scenario]   … +${abstentions.length - 8} more abstention(s)`);
      }
      return report;
    } catch (err: unknown) {
      console.error("[fund-scenario] pass failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

export interface FundScenarioOutcomeRow {
  horizonYears: number;
  mode: string;
  p10FinalPct: number | null;
  p50FinalPct: number | null;
  p90FinalPct: number | null;
  successProbPct: number | null;
}

export interface FundScenarioOutcomes {
  fundKey: string;

  asOfKey: string | null;
  method: string | null;
  outcomes: FundScenarioOutcomeRow[];
}

export async function getFundScenarioOutcomes(fundKey: string): Promise<FundScenarioOutcomes> {
  try {
    const rows = await db.fundScenarioOutcome.findMany({
      where: { fundKey },
      orderBy: [{ asOfKey: "desc" }, { horizonYears: "asc" }, { mode: "asc" }],
      select: {
        asOfKey: true,
        horizonYears: true,
        mode: true,
        p10FinalPct: true,
        p50FinalPct: true,
        p90FinalPct: true,
        successProbPct: true,
        method: true,
      },
    });
    if (rows.length === 0) return { fundKey, asOfKey: null, method: null, outcomes: [] };
    const latestKey = rows[0]!.asOfKey;
    const latest = rows.filter((r) => r.asOfKey === latestKey);
    return {
      fundKey,
      asOfKey: latestKey,
      method: latest[0]?.method ?? null,
      outcomes: latest.map((r) => ({
        horizonYears: r.horizonYears,
        mode: r.mode,
        p10FinalPct: r.p10FinalPct,
        p50FinalPct: r.p50FinalPct,
        p90FinalPct: r.p90FinalPct,
        successProbPct: r.successProbPct,
      })),
    };
  } catch {
    return { fundKey, asOfKey: null, method: null, outcomes: [] };
  }
}

export async function fundScenarioSchedTick(now: Date = new Date()): Promise<void> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("fund-scenario daily pass", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const todayKey = istDateKey(now);
    const completed = await getFundScenarioCompletedDate();
    if (completed !== todayKey && isFundScenarioDue(now)) {
      const report = await runFundScenarioPass({ asOfKey: todayKey });

      if (report.funds === 0 || report.rowsWritten > 0) await setCompletedDate(todayKey);
    }
  } catch (err: unknown) {
    console.error("[fund-scenario] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void fundScenarioSchedTick(), delayMs);
  state.timerArmed = true;
}

const DAILY_DUE_LABEL = `${Math.floor(DAILY_DUE_MINUTES / 60)}:${String(DAILY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensureFundScenarioScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[fund-scenario] daily outcome scheduler armed (daily ${DAILY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated)`,
  );
  setTimeout(() => void fundScenarioSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function isFundScenarioRunning(): boolean {
  return state.running;
}
