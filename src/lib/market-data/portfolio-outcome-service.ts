import { db } from "@/lib/db";
import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { cholesky } from "@/lib/engine/copula-portfolio";
import { mulberry32 } from "@/lib/engine/monte-carlo-bands";
import { computeRiskAnalytics, type RiskPoint } from "@/lib/engine/risk-analytics";
import { correlation, percentile } from "@/lib/engine/math";

import { getActiveGoalProfile, computePortfolioCorpus } from "@/lib/goal-service";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const DAILY_DUE_MINUTES = 21 * 60 + 45;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const PORTFOLIO_OUTCOME_HORIZON_YEARS = [1, 3, 5, 10, 15, 20, 30] as const;

export const PORTFOLIO_OUTCOME_METHOD = "copula-mc";

const DEFAULT_PATHS = 5000;

const MIN_PATHS = 500;

const MIN_ASSETS = 2;

const MIN_PRICE_POINTS = 30;

const MIN_COVERED_WEIGHT_PCT = 50;

const MIN_CORR_COMMON_DAYS = 30;

const DEFAULT_PAIR_CORR = 0.55;

const CORR_JITTER_LADDER = [1e-6, 1e-5, 1e-4, 1e-3] as const;

export const PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING = "portfolioOutcomes.completedDate";

export interface PortfolioOutcomeAbstention {
  portfolioId: string;
  name: string;
  reason: string;
}

export interface PortfolioOutcomePassResult {
  ranAt: string;
  asOfKey: string;
  portfolios: number;
  rowsWritten: number;
  abstained: number;
  errors: string[];
  abstentions: PortfolioOutcomeAbstention[];

  defaultCorrelationPairs: number;
}

interface ServiceState {
  running: boolean;
  inFlight: Promise<PortfolioOutcomePassResult> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __portfolioOutcome?: ServiceState };
const state: ServiceState = (g.__portfolioOutcome ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function istMinutesSinceMidnightPortfolio(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isPortfolioOutcomeDue(now: Date = new Date()): boolean {
  return istMinutesSinceMidnightPortfolio(now) >= DAILY_DUE_MINUTES;
}

export async function getPortfolioOutcomeCompletedDate(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING } });
  return row?.value ?? null;
}

async function setCompletedDate(dateKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING },
    create: { key: PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING, value: dateKey },
    update: { value: dateKey },
  });
}

interface HoldingStats {
  ticker: string;
  weightPct: number;
  driftPct: number;
  volPct: number;

  byDate: Map<string, number>;
}

function adjustedSeriesByDate(points: RiskPoint[]): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const p of points) {
    if (!p || typeof p.dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.dateKey)) continue;
    const adj = typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : null;
    const close = typeof p.close === "number" && Number.isFinite(p.close) && p.close > 0 ? p.close : null;
    const basis = adj ?? close;
    if (basis === null) continue;
    byDate.set(p.dateKey, basis);
  }
  return byDate;
}

function measuredCorrelation(a: HoldingStats, b: HoldingStats): number | null {
  const common = [...a.byDate.keys()].filter((d) => b.byDate.has(d)).sort();
  if (common.length < MIN_CORR_COMMON_DAYS) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < common.length; i++) {
    const pa = a.byDate.get(common[i - 1]!)!;
    const ca = a.byDate.get(common[i]!)!;
    const pb = b.byDate.get(common[i - 1]!)!;
    const cb = b.byDate.get(common[i]!)!;
    if (pa <= 0 || ca <= 0 || pb <= 0 || cb <= 0) continue;
    xs.push(Math.log(ca / pa));
    ys.push(Math.log(cb / pb));
  }
  if (xs.length < MIN_CORR_COMMON_DAYS) return null;
  const rho = correlation(xs, ys);
  if (rho === null || !Number.isFinite(rho)) return null;

  return Math.max(-1, Math.min(1, rho));
}

export function runPortfolioOutcomePass(
  opts: { asOfKey?: string; nPaths?: number } = {},
): Promise<PortfolioOutcomePassResult> {

  const key = opts.asOfKey ?? istDateKey(new Date());
  if (!DATE_KEY_RE.test(key)) {
    const err = new Error(`portfolio-outcome: asOfKey must be an IST dateKey "YYYY-MM-DD" (got ${JSON.stringify(key)})`);
    console.error("[portfolio-outcome] pass refused:", err.message);
    return Promise.reject(err);
  }
  const nPaths = Number.isFinite(opts.nPaths) && (opts.nPaths as number) >= MIN_PATHS ? Math.floor(opts.nPaths as number) : DEFAULT_PATHS;
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<PortfolioOutcomePassResult> => {
    try {
      const ranAt = new Date().toISOString();
      const abstentions: PortfolioOutcomeAbstention[] = [];
      const errors: string[] = [];
      let rowsWritten = 0;
      let defaultCorrelationPairs = 0;

      const portfolios = await db.portfolio.findMany({
        include: { holdings: { include: { company: { select: { ticker: true } } } } },
        orderBy: { createdAt: "desc" },
      });

      const goalProfile = await getActiveGoalProfile();

      const corpusByPortfolio = new Map<string, number>();
      let totalCorpusAll = 0;
      if (goalProfile !== null) {
        for (const p of portfolios) {
          const c = await computePortfolioCorpus(p.id);
          if (c !== null && c > 0) {
            corpusByPortfolio.set(p.id, c);
            totalCorpusAll += c;
          }
        }
      }

      for (const p of portfolios) {
        try {

          const weightByTicker = new Map<string, number>();
          let declaredWeight = 0;
          for (const h of p.holdings) {
            const ticker = h.company?.ticker;
            const w = Number.isFinite(h.allocationPct) ? h.allocationPct : 0;
            if (w <= 0 || !ticker) continue;
            declaredWeight += w;
            weightByTicker.set(ticker, (weightByTicker.get(ticker) ?? 0) + w);
          }
          if (declaredWeight <= 0) {
            abstentions.push({ portfolioId: p.id, name: p.name, reason: "no holding carries a positive allocation weight — nothing to simulate" });
            continue;
          }

          const stats: HoldingStats[] = [];
          for (const [ticker, weightPct] of weightByTicker) {
            const priceRows = await db.stockPricePoint.findMany({
              where: { ticker },
              orderBy: { dateKey: "asc" },
              select: { dateKey: true, close: true, adjustedClose: true },
            });
            if (priceRows.length < MIN_PRICE_POINTS) continue;
            const risk = computeRiskAnalytics(priceRows);
            if (risk.cagrPct === null || risk.annualVolPct === null) continue;
            stats.push({
              ticker,
              weightPct,
              driftPct: risk.cagrPct,
              volPct: risk.annualVolPct,
              byDate: adjustedSeriesByDate(priceRows),
            });
          }
          const coveredWeightPct = (stats.reduce((s, x) => s + x.weightPct, 0) / declaredWeight) * 100;
          if (stats.length < MIN_ASSETS) {
            abstentions.push({
              portfolioId: p.id,
              name: p.name,
              reason: `only ${stats.length} holding(s) with usable stored price history (the copula engine models the JOINT distribution of ≥ ${MIN_ASSETS} holdings — a single name has no correlation structure to simulate)`,
            });
            continue;
          }
          if (coveredWeightPct < MIN_COVERED_WEIGHT_PCT) {
            abstentions.push({
              portfolioId: p.id,
              name: p.name,
              reason: `only ${coveredWeightPct.toFixed(0)}% of the portfolio's weight has stored price history (needs ≥ ${MIN_COVERED_WEIGHT_PCT}%) — the joint simulation would describe half a portfolio`,
            });
            continue;
          }

          const k = stats.length;
          const corr: number[][] = Array.from({ length: k }, (_, i) =>
            Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)),
          );
          for (let i = 0; i < k; i++) {
            for (let j = i + 1; j < k; j++) {
              const rho = measuredCorrelation(stats[i]!, stats[j]!);
              if (rho === null) {
                corr[i]![j] = DEFAULT_PAIR_CORR;
                corr[j]![i] = DEFAULT_PAIR_CORR;
                defaultCorrelationPairs++;
              } else {
                corr[i]![j] = rho;
                corr[j]![i] = rho;
              }
            }
          }

          let L = cholesky(corr);
          if (L === null) {
            for (const epsilon of CORR_JITTER_LADDER) {
              const jittered = corr.map((row, i) => row.map((v, j) => (i === j ? v + epsilon : v)));
              L = cholesky(jittered);
              if (L !== null) break;
            }
          }
          if (L === null) {
            abstentions.push({
              portfolioId: p.id,
              name: p.name,
              reason: "the holdings' correlation matrix is not positive-definite even after the standard repair ladder — refusing to jitter its way to a fiction",
            });
            continue;
          }

          const weights = stats.map((s) => s.weightPct);
          const sumW = weights.reduce((s, w) => s + w, 0);
          const wNorm = weights.map((w) => w / sumW);
          const drifts = stats.map((s) => s.driftPct / 100);
          const vols = stats.map((s) => s.volPct / 100);
          const horizons = [...PORTFOLIO_OUTCOME_HORIZON_YEARS];
          const maxYears = horizons[horizons.length - 1]!;
          const horizonSet = new Set<number>(horizons);
          const cagrPctByH = new Map<number, number[]>();
          for (const h of horizons) cagrPctByH.set(h, []);

          const portfolioCorpusNow = goalProfile !== null ? (corpusByPortfolio.get(p.id) ?? null) : null;
          const sipBase =
            goalProfile !== null && portfolioCorpusNow !== null && totalCorpusAll > 0
              ? goalProfile.monthlySip * (portfolioCorpusNow / totalCorpusAll)
              : null;
          const sipStepPct = goalProfile !== null ? goalProfile.stepUpPct : null;
          const sipByH = new Map<number, number[]>();
          if (sipBase !== null && sipBase > 0) for (const h of horizons) sipByH.set(h, []);

          let seedH = 5381;
          for (let i = 0; i < p.id.length; i++) seedH = ((seedH << 5) + seedH + p.id.charCodeAt(i)) | 0;
          const rng = mulberry32(seedH >>> 0);

          for (let path = 0; path < nPaths; path++) {
            let value = 1;

            let valueWithSip = portfolioCorpusNow ?? 0;
            let sipMonthly = sipBase ?? 0;
            for (let y = 1; y <= maxYears; y++) {

              const normals = new Array<number>(k);
              for (let i = 0; i < k; i++) {
                const u1 = rng() + 2.3283064365386963e-10;
                const u2 = rng();
                normals[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
              }

              let portReturn = 0;
              for (let i = 0; i < k; i++) {
                let z = 0;
                for (let j = 0; j <= i; j++) z += L[i]![j]! * normals[j]!;
                const r = Math.max(-1, drifts[i]! + vols[i]! * z);
                portReturn += wNorm[i]! * r;
              }
              value *= 1 + portReturn;
              if (!(value > 0)) value = 0;

              if (sipBase !== null && sipBase > 0) {
                const mMonth = 1 + portReturn / 12;
                for (let month = 0; month < 12; month++) {
                  valueWithSip = (valueWithSip + sipMonthly) * mMonth;
                }
                sipMonthly *= 1 + (sipStepPct ?? 0) / 100;
                if (!(valueWithSip > 0)) valueWithSip = 0;
              }

              if (horizonSet.has(y)) {
                const cagrPct = value <= 0 ? -100 : (Math.pow(value, 1 / y) - 1) * 100;
                cagrPctByH.get(y)!.push(cagrPct);
                const sipList = sipByH.get(y);
                if (sipList) sipList.push(valueWithSip);
              }
            }
          }

          for (const h of horizons) {
            const sample = cagrPctByH.get(h)!;
            if (sample.length < MIN_PATHS) continue;
            const p10 = percentile(sample, 10);
            const p50 = percentile(sample, 50);
            const p90 = percentile(sample, 90);
            if (p10 === null || p50 === null || p90 === null) continue;
            const r2 = (x: number) => Math.round(x * 100) / 100;

            let goalProbPct: number | null = null;
            let goalProbWithSipPct: number | null = null;
            let goalTargetCr: number | null = null;
            if (goalProfile !== null) {
              goalTargetCr = Math.round((goalProfile.targetCorpus / 1e7) * 100) / 100;
              if (portfolioCorpusNow !== null && portfolioCorpusNow > 0) {
                const reach = sample.filter((c) => portfolioCorpusNow * Math.pow(1 + c / 100, h) >= goalProfile.targetCorpus).length;
                goalProbPct = Math.round((reach / sample.length) * 1000) / 10;
              }

              const sipSample = sipByH.get(h);
              if (sipSample && sipSample.length === sample.length) {
                const reachSip = sipSample.filter((v) => v >= goalProfile.targetCorpus).length;
                goalProbWithSipPct = Math.round((reachSip / sipSample.length) * 1000) / 10;
              }
            }
            await db.portfolioOutcomeSnapshot.upsert({
              where: {
                portfolioId_asOfKey_horizonYears: { portfolioId: p.id, asOfKey: key, horizonYears: h },
              },
              create: {
                portfolioId: p.id,
                asOfKey: key,
                horizonYears: h,
                p10CagrPct: r2(p10),
                p50CagrPct: r2(p50),
                p90CagrPct: r2(p90),
                goalProbPct,
                goalProbWithSipPct,
                goalTargetCr,
                method: PORTFOLIO_OUTCOME_METHOD,
              },
              update: {
                p10CagrPct: r2(p10),
                p50CagrPct: r2(p50),
                p90CagrPct: r2(p90),
                goalProbPct,
                goalProbWithSipPct,
                goalTargetCr,
                method: PORTFOLIO_OUTCOME_METHOD,
              },
            });
            rowsWritten++;
          }
        } catch (e) {
          errors.push(`${p.name}: ${(e as Error).message?.slice(0, 140) ?? "failed"}`);
        }
      }

      const report: PortfolioOutcomePassResult = {
        ranAt,
        asOfKey: key,
        portfolios: portfolios.length,
        rowsWritten,
        abstained: abstentions.length,
        errors,
        abstentions,
        defaultCorrelationPairs,
      };
      console.log(
        `[portfolio-outcome] pass: asOf ${key} — ${portfolios.length} portfolio(s) · ${rowsWritten} snapshot rows · ${abstentions.length} abstained${defaultCorrelationPairs > 0 ? ` · ${defaultCorrelationPairs} holding pair(s) on the stated 0.55 default correlation` : ""}${errors.length > 0 ? ` · ${errors.length} error(s)` : ""} · ${ranAt}`,
      );
      if (abstentions.length > 0) {
        for (const a of abstentions.slice(0, 8)) {
          console.log(`[portfolio-outcome]   abstained: ${a.name} — ${a.reason}`);
        }
        if (abstentions.length > 8) console.log(`[portfolio-outcome]   … +${abstentions.length - 8} more abstention(s)`);
      }
      return report;
    } catch (err: unknown) {
      console.error("[portfolio-outcome] pass failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

export interface PortfolioOutcomeSnapshotRow {
  horizonYears: number;
  p10CagrPct: number | null;
  p50CagrPct: number | null;
  p90CagrPct: number | null;
  goalProbPct: number | null;
  goalProbWithSipPct: number | null;
  goalTargetCr: number | null;
}

export interface PortfolioOutcomes {
  portfolioId: string;

  asOfKey: string | null;
  method: string | null;
  outcomes: PortfolioOutcomeSnapshotRow[];
}

export async function getPortfolioOutcomeSnapshots(portfolioId: string): Promise<PortfolioOutcomes> {
  try {
    const rows = await db.portfolioOutcomeSnapshot.findMany({
      where: { portfolioId },
      orderBy: [{ asOfKey: "desc" }, { horizonYears: "asc" }],
      select: {
        asOfKey: true,
        horizonYears: true,
        p10CagrPct: true,
        p50CagrPct: true,
        p90CagrPct: true,
        goalProbPct: true,
        goalProbWithSipPct: true,
        goalTargetCr: true,
        method: true,
      },
    });
    if (rows.length === 0) return { portfolioId, asOfKey: null, method: null, outcomes: [] };
    const latestKey = rows[0]!.asOfKey;
    const latest = rows.filter((r) => r.asOfKey === latestKey);
    return {
      portfolioId,
      asOfKey: latestKey,
      method: latest[0]?.method ?? null,
      outcomes: latest.map((r) => ({
        horizonYears: r.horizonYears,
        p10CagrPct: r.p10CagrPct,
        p50CagrPct: r.p50CagrPct,
        p90CagrPct: r.p90CagrPct,
        goalProbPct: r.goalProbPct,
        goalProbWithSipPct: r.goalProbWithSipPct,
        goalTargetCr: r.goalTargetCr,
      })),
    };
  } catch {
    return { portfolioId, asOfKey: null, method: null, outcomes: [] };
  }
}

export async function portfolioOutcomeSchedTick(now: Date = new Date()): Promise<void> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("portfolio-outcome daily pass", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const todayKey = istDateKey(now);
    const completed = await getPortfolioOutcomeCompletedDate();
    if (completed !== todayKey && isPortfolioOutcomeDue(now)) {
      const report = await runPortfolioOutcomePass({ asOfKey: todayKey });
      if (report.portfolios === 0 || report.rowsWritten > 0) await setCompletedDate(todayKey);
    }
  } catch (err: unknown) {
    console.error("[portfolio-outcome] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void portfolioOutcomeSchedTick(), delayMs);
  state.timerArmed = true;
}

const DAILY_DUE_LABEL = `${Math.floor(DAILY_DUE_MINUTES / 60)}:${String(DAILY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensurePortfolioOutcomeScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[portfolio-outcome] daily snapshot scheduler armed (daily ${DAILY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated)`,
  );
  setTimeout(() => void portfolioOutcomeSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function isPortfolioOutcomeRunning(): boolean {
  return state.running;
}
