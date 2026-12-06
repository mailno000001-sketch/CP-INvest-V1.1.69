import { excessKurtosis, median, omegaRatio, skewness, sortino } from "./math";
import { normalCdf, inverseNormalCdf } from "./skill-score";

export interface BacktestCostModel {

  brokeragePct: number;

  stampDutyBuyPct: number;

  sttSellPct: number;

  exchangePct: number;

  sebiPct: number;

  gstRate: number;

  slippagePct: number;
}

export const BACKTEST_DEFAULT_COSTS: BacktestCostModel = {
  brokeragePct: 0.03,
  stampDutyBuyPct: 0.015,
  sttSellPct: 0.1,
  exchangePct: 0.00297,
  sebiPct: 0.0001,
  gstRate: 0.18,
  slippagePct: 0.1,
};

export function backtestBuyRatePct(c: BacktestCostModel): number {
  const gstOn = c.brokeragePct + c.exchangePct + c.sebiPct;
  return c.brokeragePct + c.stampDutyBuyPct + c.exchangePct + c.sebiPct + c.gstRate * gstOn + c.slippagePct;
}

export function backtestSellRatePct(c: BacktestCostModel): number {
  const gstOn = c.brokeragePct + c.exchangePct + c.sebiPct;
  return c.brokeragePct + c.sttSellPct + c.exchangePct + c.sebiPct + c.gstRate * gstOn + c.slippagePct;
}

export function netCagrAfterCosts(
  entryPrice: number,
  exitPrice: number,
  yearsHeld: number,
  c: BacktestCostModel,
): number | null {
  if (!(entryPrice > 0) || !(exitPrice > 0) || !(yearsHeld > 0)) return null;
  const netExit = exitPrice * (1 - backtestSellRatePct(c) / 100);
  const netEntry = entryPrice * (1 + backtestBuyRatePct(c) / 100);
  if (netExit <= 0 || netEntry <= 0) return null;
  return (Math.pow(netExit / netEntry, 1 / yearsHeld) - 1) * 100;
}

export const TRIALS_LEDGER_SETTING_KEY = "backtest-trials";

export const BACKTEST_TRIALS_LEDGER_CAP = 200;

export interface BacktestTrialRecord {
  strategyLabel: string;
  atMs: number;
  entries: number;
  medianSpreadPct: number;

  sharpe: number;

  sortinoRatio?: number | null;
  calmarRatio?: number | null;
  omegaRatio?: number | null;

  returnSeries?: number[] | null;
}

export function parseTrialsLedger(raw: string | null | undefined): BacktestTrialRecord[] | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const out: BacktestTrialRecord[] = [];
  for (const r of parsed) {
    if (r == null || typeof r !== "object") continue;
    const rec = r as Record<string, unknown>;
    if (typeof rec.strategyLabel !== "string") continue;
    const atMs = typeof rec.atMs === "number" && Number.isFinite(rec.atMs) ? rec.atMs : null;
    const entries = typeof rec.entries === "number" && Number.isFinite(rec.entries) ? rec.entries : null;
    const medianSpreadPct = typeof rec.medianSpreadPct === "number" && Number.isFinite(rec.medianSpreadPct) ? rec.medianSpreadPct : null;
    const sharpe = typeof rec.sharpe === "number" && Number.isFinite(rec.sharpe) ? rec.sharpe : null;
    if (atMs === null || entries === null || medianSpreadPct === null || sharpe === null) continue;

    const optRatio = (key: string): { value: number | null; present: boolean } => {
      if (!Object.prototype.hasOwnProperty.call(rec, key)) return { value: null, present: false };
      const v = rec[key];
      return typeof v === "number" && Number.isFinite(v) ? { value: v, present: true } : { value: null, present: true };
    };
    const s = optRatio("sortinoRatio");
    const c = optRatio("calmarRatio");
    const o = optRatio("omegaRatio");

    const rawSeries = rec.returnSeries;
    const series: { value: number[] | null; present: boolean } = !Object.prototype.hasOwnProperty.call(rec, "returnSeries")
      ? { value: null, present: false }
      : Array.isArray(rawSeries) && rawSeries.length > 0 && rawSeries.every((x) => typeof x === "number" && Number.isFinite(x))
        ? { value: rawSeries as number[], present: true }
        : { value: null, present: true };
    out.push({
      strategyLabel: rec.strategyLabel,
      atMs,
      entries,
      medianSpreadPct,
      sharpe,
      ...(s.present ? { sortinoRatio: s.value } : {}),
      ...(c.present ? { calmarRatio: c.value } : {}),
      ...(o.present ? { omegaRatio: o.value } : {}),
      ...(series.present ? { returnSeries: series.value } : {}),
    });
  }
  return out;
}

export function appendTrial(ledger: BacktestTrialRecord[], record: BacktestTrialRecord): BacktestTrialRecord[] {
  const next = [...(Array.isArray(ledger) ? ledger : []), record];
  return next.length > BACKTEST_TRIALS_LEDGER_CAP ? next.slice(next.length - BACKTEST_TRIALS_LEDGER_CAP) : next;
}

export interface BacktestFyPathEntry {
  ticker: string;

  entryYear: number;

  exitYear: number;

  closesByYear: Map<number, number>;
}

function usableFyClose(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function strategyFyReturnSeries(entries: BacktestFyPathEntry[]): number[] | null {
  const usable = (Array.isArray(entries) ? entries : []).filter(
    (e) =>
      Number.isInteger(e.entryYear) &&
      Number.isInteger(e.exitYear) &&
      e.entryYear < e.exitYear &&
      e.closesByYear instanceof Map &&
      usableFyClose(e.closesByYear.get(e.entryYear)) &&
      usableFyClose(e.closesByYear.get(e.exitYear)),
  );
  if (usable.length === 0) return null;
  const firstFy = Math.min(...usable.map((e) => e.entryYear)) + 1;
  const lastFy = Math.max(...usable.map((e) => e.exitYear));
  if (lastFy - firstFy + 1 < 2) return null;
  const series: number[] = [];
  for (let fy = firstFy; fy <= lastFy; fy++) {
    const rets: number[] = [];
    for (const e of usable) {
      if (!(e.entryYear < fy && fy <= e.exitYear)) continue;
      const now = e.closesByYear.get(fy);
      const prev = e.closesByYear.get(fy - 1);
      if (!usableFyClose(now) || !usableFyClose(prev)) continue;
      rets.push((now / prev - 1) * 100);
    }
    if (rets.length === 0) return null;
    series.push(rets.reduce((s, r) => s + r, 0) / rets.length);
  }
  return series;
}

const EULER_MASCHERONI = 0.5772156649015329;

export interface BacktestRiskBlock {

  n: number;

  sharpe: number;

  downsideDevPp: number;
  skewness: number;
  excessKurtosis: number;

  sr0: number;

  trialsCount: number;

  deflatedSharpeP: number;
  verdict: string;

  sortinoRatio?: number | null;

  omegaRatio?: number | null;
}

export function crossSectionalSharpeStats(
  spreads: number[],
  trialsSharpeValues?: number[] | null,
): BacktestRiskBlock | null {
  const v = (Array.isArray(spreads) ? spreads : []).filter((x) => typeof x === "number" && Number.isFinite(x));
  const n = v.length;
  if (n < 3) return null;
  const mu = v.reduce((s, x) => s + x, 0) / n;
  let ss = 0;
  for (const x of v) ss += (x - mu) ** 2;
  const sd = Math.sqrt(ss / (n - 1));
  if (!(sd > 0)) return null;
  const sharpe = mu / sd;
  const downside = Math.sqrt(v.reduce((s, x) => s + Math.min(x, 0) ** 2, 0) / n);
  const sk = skewness(v);
  const ku = excessKurtosis(v);
  if (sk === null || ku === null) return null;

  const trials = (Array.isArray(trialsSharpeValues) ? trialsSharpeValues : []).filter(
    (x) => typeof x === "number" && Number.isFinite(x),
  );
  const N = trials.length;
  let sr0 = 0;
  if (N >= 2) {
    const tMu = trials.reduce((s, x) => s + x, 0) / N;
    const tVar = trials.reduce((s, x) => s + (x - tMu) ** 2, 0) / (N - 1);
    sr0 =
      Math.sqrt(tVar) *
      ((1 - EULER_MASCHERONI) * inverseNormalCdf(1 - 1 / N) + EULER_MASCHERONI * inverseNormalCdf(1 - 1 / (N * Math.E)));
  }

  const kurtosis = ku + 3;
  const denomSq = 1 - sk * sharpe + ((kurtosis - 1) / 4) * sharpe * sharpe;
  if (!(denomSq > 0)) return null;
  const deflatedSharpeP = normalCdf(((sharpe - sr0) * Math.sqrt(n - 1)) / Math.sqrt(denomSq));

  const verdict =
    N < 2
      ? `cross-sectional Sharpe ${sharpe.toFixed(2)} over ${n} entries — no trials history yet, so this is the plain P(SR > 0) = ${deflatedSharpeP.toFixed(3)} (the multiple-testing deflation needs ≥ 2 ledgered trials)`
      : deflatedSharpeP >= 0.95
        ? `cross-sectional Sharpe ${sharpe.toFixed(2)} SURVIVES deflation against ${N} ledgered trials (DSR ${deflatedSharpeP.toFixed(3)} ≥ 0.95) — the edge is unlikely to be selection luck`
        : deflatedSharpeP >= 0.5
          ? `cross-sectional Sharpe ${sharpe.toFixed(2)} does NOT clearly survive deflation against ${N} ledgered trials (DSR ${deflatedSharpeP.toFixed(3)}) — read the edge as possibly selection luck`
          : `cross-sectional Sharpe ${sharpe.toFixed(2)} FAILS deflation against ${N} ledgered trials (DSR ${deflatedSharpeP.toFixed(3)}) — after trying ${N} strategies, an edge this size is what selection luck alone would deliver`;

  const sortinoRatio = downside > 0 ? sortino(mu, 0, downside, 1) : null;
  const omega = omegaRatio(v, 0);

  return {
    n,
    sharpe,
    downsideDevPp: downside,
    skewness: sk,
    excessKurtosis: ku,
    sr0,
    trialsCount: N,
    deflatedSharpeP,
    verdict,
    sortinoRatio,
    omegaRatio: omega,
  };
}

export interface BacktestCostBlock {

  model: BacktestCostModel;
  buyRatePct: number;
  sellRatePct: number;

  roundTripPct: number;

  n: number;
  medianGrossCagrPct: number | null;
  medianNetCagrPct: number | null;

  medianDragPp: number | null;

  turnoverPctPerYear: number | null;

  winRateAfterCostsPct: number | null;
}

export interface BacktestOptions {

  costs?: Partial<BacktestCostModel> | null;

  trialsSharpeValues?: number[] | null;
}

export interface BacktestEntryInput {
  ticker: string;
  name: string;

  strategyLabel: string;

  entryPrice: number;

  exitPrice: number;
  yearsHeld: number;
}

export interface BacktestEntryResult {
  ticker: string;
  name: string;
  strategyLabel: string;
  entryPrice: number;
  exitPrice: number;
  yearsHeld: number;
  totalReturnPct: number;
  cagrPct: number;
  vsUniversePct: number | null;
  beatUniverse: boolean | null;
}

export interface BacktestSummary {

  entries: number;

  skipped: number;

  winRatePct: number | null;

  medianCagrPct: number | null;

  universeMedianCagrPct: number | null;

  medianSpreadPct: number | null;

  p25SpreadPct: number | null;

  p75SpreadPct: number | null;
}

export interface BacktestResult {
  summary: BacktestSummary;
  entries: BacktestEntryResult[];
  honestyNote: string;

  risk?: BacktestRiskBlock | null;

  costs?: BacktestCostBlock | null;
}

export const BACKTEST_HONESTY_NOTE =
  "FY-end closes, no costs (no brokerage/STT/slippage), no dividends, survivorship of today's-listed only — companies that delisted or failed are absent by construction, which flatters every strategy. SELECTION IS AS-OF-TODAY: companies qualify on their CURRENT computed state (today's Saurabh Mukherjea status, quality score, earnings yield), then their past N-year price path is measured — a company that only recently became great shows its whole run; one that recently decayed shows the decay. This measures 'what happens to today's qualifiers over the lookback', NOT the forward performance a same-time screening would have delivered. ENTRY WINDOWS ARE ROW-BASED: a company with missing fiscal-year rows enters at its Nth-row-back FY-end close, which can sit MORE than N calendar years before the exit (each entry's holding-period math uses its actual fiscal-year span, so per-entry CAGRs are honest — but different companies' entries do not necessarily start in the same calendar year). A thinking aid about discipline, not a performance promise.";

function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const medianOf = median;

export function runBacktest(
  inputs: BacktestEntryInput[],
  universeReturns: number[],
  opts?: BacktestOptions
): BacktestResult {
  const valid = inputs.filter(
    (e) =>
      Number.isFinite(e.entryPrice) &&
      Number.isFinite(e.exitPrice) &&
      Number.isFinite(e.yearsHeld) &&
      e.entryPrice > 0 &&
      e.exitPrice > 0 &&
      e.yearsHeld > 0
  );
  const skipped = inputs.length - valid.length;

  const universeCagrs = universeReturns.filter((r) => Number.isFinite(r));
  const universeMedian = medianOf(universeCagrs);

  const entries: BacktestEntryResult[] = valid.map((e) => {
    const totalReturnPct = (e.exitPrice / e.entryPrice - 1) * 100;
    const cagrPct = (Math.pow(e.exitPrice / e.entryPrice, 1 / e.yearsHeld) - 1) * 100;
    const vsUniversePct =
      universeMedian != null
        ? Math.round((cagrPct - universeMedian) * 100) / 100
        : null;
    return {
      ticker: e.ticker,
      name: e.name,
      strategyLabel: e.strategyLabel,
      entryPrice: e.entryPrice,
      exitPrice: e.exitPrice,
      yearsHeld: e.yearsHeld,
      totalReturnPct: Math.round(totalReturnPct * 100) / 100,
      cagrPct: Math.round(cagrPct * 100) / 100,
      vsUniversePct,
      beatUniverse: universeMedian != null ? cagrPct > universeMedian : null,
    };
  });

  const spreads = entries
    .map((e) => (e.vsUniversePct != null ? e.vsUniversePct : null))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const winners = entries.filter((e) => e.beatUniverse === true).length;
  const comparable = entries.filter((e) => e.beatUniverse != null).length;

  const summary: BacktestSummary = {
    entries: entries.length,
    skipped,
    winRatePct:
      comparable > 0 ? Math.round((winners / comparable) * 1000) / 10 : null,
    medianCagrPct: medianOf(entries.map((e) => e.cagrPct)),
    universeMedianCagrPct: universeMedian,
    medianSpreadPct: medianOf(spreads),
    p25SpreadPct: quantile(spreads, 0.25),
    p75SpreadPct: quantile(spreads, 0.75),
  };

  const note =
    BACKTEST_HONESTY_NOTE +
    (skipped > 0 ? ` ${skipped} input entr${skipped === 1 ? "y" : "ies"} dropped (unusable entry/exit price or holding years).` : "") +
    (universeMedian == null ? " No usable universe returns were supplied — win rate and spread stay null rather than self-referential." : "");

  const risk = opts != null ? crossSectionalSharpeStats(spreads, opts.trialsSharpeValues ?? null) : null;

  let costs: BacktestCostBlock | null = null;
  if (opts?.costs != null) {
    const model: BacktestCostModel = { ...BACKTEST_DEFAULT_COSTS, ...opts.costs };
    const buyRatePct = backtestBuyRatePct(model);
    const sellRatePct = backtestSellRatePct(model);
    const netCagrs: number[] = [];
    const grossCagrs: number[] = [];
    const drags: number[] = [];
    let beatAfterCosts = 0;
    let comparableAfterCosts = 0;
    for (const e of valid) {
      const net = netCagrAfterCosts(e.entryPrice, e.exitPrice, e.yearsHeld, model);
      const gross = (Math.pow(e.exitPrice / e.entryPrice, 1 / e.yearsHeld) - 1) * 100;
      if (net === null) continue;
      netCagrs.push(net);
      grossCagrs.push(gross);
      drags.push(gross - net);
      if (universeMedian != null) {
        comparableAfterCosts += 1;
        if (net > universeMedian) beatAfterCosts += 1;
      }
    }
    const turnover =
      valid.length > 0
        ? (valid.reduce((s, e) => s + (e.yearsHeld > 0 ? 1 / e.yearsHeld : 0), 0) / valid.length) * 100
        : null;
    costs = {
      model,
      buyRatePct,
      sellRatePct,
      roundTripPct: buyRatePct + sellRatePct,
      n: netCagrs.length,
      medianGrossCagrPct: medianOf(grossCagrs),
      medianNetCagrPct: medianOf(netCagrs),
      medianDragPp: medianOf(drags),
      turnoverPctPerYear: turnover,
      winRateAfterCostsPct: comparableAfterCosts > 0 ? (beatAfterCosts / comparableAfterCosts) * 100 : null,
    };
  }

  return {
    summary,
    entries,
    honestyNote: note,
    ...(risk !== null ? { risk } : {}),
    ...(costs !== null ? { costs } : {}),
  };
}
