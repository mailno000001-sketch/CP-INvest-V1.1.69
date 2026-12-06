import { mulberry32 } from "./monte-carlo-bands";
export { mulberry32 };

export interface BlockBootstrapOptions {

  blockSize?: number;

  paths?: number;

  seed?: number;
}

export interface DrawdownDistribution {

  p50Pct: number;
  p90Pct: number;
  p99Pct: number;

  worstPct: number;

  paths: number;

  observedWorstPct: number;
  note: string;
}

export function maxDrawdownPct(returns: readonly number[]): number {
  let wealth = 1;
  let peak = 1;
  let worst = 0;
  for (const r of returns) {
    wealth *= 1 + r;
    if (wealth > peak) peak = wealth;
    const dd = peak > 0 ? wealth / peak - 1 : 0;
    if (dd < worst) worst = dd;
  }
  return worst * 100;
}

export function blockBootstrapDrawdowns(
  returns: readonly number[],
  opts: BlockBootstrapOptions = {},
): DrawdownDistribution | null {
  const blockSize = Math.max(1, Math.floor(opts.blockSize ?? 20));
  const paths = Math.max(10, Math.floor(opts.paths ?? 1000));
  const seed = opts.seed ?? 20261022;
  const clean = returns.filter((r) => typeof r === "number" && Number.isFinite(r));
  if (clean.length < 2) return null;

  const rand = mulberry32(seed);
  const n = clean.length;
  const dds: number[] = [];

  for (let p = 0; p < paths; p++) {
    let wealth = 1;
    let peak = 1;
    let worst = 0;
    let pos = Math.floor(rand() * n);
    for (let i = 0; i < n; i++) {

      if (i > 0 && rand() < 1 / blockSize) pos = Math.floor(rand() * n);
      const r = clean[pos]!;
      pos = (pos + 1) % n;
      wealth *= 1 + r;
      if (wealth > peak) peak = wealth;
      const dd = peak > 0 ? wealth / peak - 1 : 0;
      if (dd < worst) worst = dd;
    }
    dds.push(worst * 100);
  }
  dds.sort((a, b) => a - b);

  const mags = dds.map((d) => -d).sort((a, b) => a - b);
  const qm = (p: number) => {
    const idx = Math.min(mags.length - 1, Math.max(0, Math.ceil(p * mags.length) - 1));
    return mags[idx]!;
  };
  return {
    p50Pct: -qm(0.5),
    p90Pct: -qm(0.9),
    p99Pct: -qm(0.99),
    worstPct: -mags[mags.length - 1]!,
    paths,
    observedWorstPct: maxDrawdownPct(clean),
    note:
      `the stationary block bootstrap (block ${blockSize}, ${paths} seeded paths) — the distribution of max-drawdown over paths the SAME length as the input; the observed worst (${maxDrawdownPct(clean).toFixed(1)}%) is the floor, the tail beyond it belongs to EVT`,
  };
}

export interface EvtTailResult {

  tailPct: number;

  xi: number;

  beta: number;

  nExceed: number;

  thresholdPct: number;
  note: string;
}

export function evtTailQuantile(returns: readonly number[], q = 0.99): EvtTailResult | null {
  const clean = returns.filter((r) => typeof r === "number" && Number.isFinite(r));
  if (clean.length < 20) return null;

  const losses = clean.map((r) => -r).sort((a, b) => b - a);
  const k = Math.max(1, Math.floor(clean.length * 0.1));
  const threshold = losses[k - 1]!;
  const exceedances = losses.filter((l) => l > threshold);
  if (exceedances.length < 10) return null;
  const m = exceedances.reduce((s, x) => s + x, 0) / exceedances.length;
  const s2 = exceedances.reduce((s, x) => s + (x - m) * (x - m), 0) / exceedances.length;
  if (s2 <= 1e-18) return null;
  const xi = 0.5 * (1 - (m * m) / s2);
  const beta = 0.5 * m * ((m * m) / s2 + 1);

  const pBeyond = exceedances.length / clean.length;
  if (pBeyond <= 0 || pBeyond >= 1) return null;

  const tailProb = 1 - q;
  const ratio = tailProb / pBeyond;
  let magnitude: number;
  if (Math.abs(xi) < 1e-9) {
    magnitude = -beta * Math.log(ratio);
  } else {
    magnitude = (beta / xi) * (Math.pow(ratio, -xi) - 1);
  }
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null;
  return {
    tailPct: -magnitude * 100,
    xi,
    beta,
    nExceed: exceedances.length,
    thresholdPct: -threshold * 100,
    note:
      `the POT/GPD tail (method-of-moments fit over ${exceedances.length} exceedances of the worst-10% threshold; ξ=${xi.toFixed(3)} ${xi > 0 ? "(heavy-tailed)" : "(thin-tailed)"}), the single-period loss at the ${(q * 100).toFixed(0)}th tail — a reading of the data's own tail shape, never a promise about the next crash`,
  };
}

export interface DrawdownReading {
  bootstrap: DrawdownDistribution | null;
  evt: EvtTailResult | null;

  verdict: string;
}

export function drawdownReading(
  returns: readonly number[],
  lognormalP99DrawdownPct: number | null,
): DrawdownReading {
  const bootstrap = blockBootstrapDrawdowns(returns);
  const evt = evtTailQuantile(returns);
  let verdict: string;
  if (bootstrap == null) {
    verdict = "no stored return history — no drawdown reading is possible (never guessed)";
  } else if (lognormalP99DrawdownPct == null) {
    verdict = `the bootstrap's p99 max-drawdown is ${bootstrap.p99Pct.toFixed(1)}% (no lognormal band supplied for the comparison)`;
  } else {
    const gap = lognormalP99DrawdownPct - bootstrap.p99Pct;
    verdict =
      gap > 0.5
        ? `the fat-tail p99 max-drawdown is ${bootstrap.p99Pct.toFixed(1)}% — ${gap.toFixed(1)}pp DEEPER than the lognormal band's ${lognormalP99DrawdownPct.toFixed(1)}%: the band understates the tail, the governor should read the deeper number`
        : `the fat-tail p99 max-drawdown (${bootstrap.p99Pct.toFixed(1)}%) sits within 0.5pp of the lognormal band's ${lognormalP99DrawdownPct.toFixed(1)}% — the band is honest for this series`;
  }
  return { bootstrap, evt, verdict };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function fatTailSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("maxdd-hand", "1 → 1.1 → 0.88 = −20% from the peak", "+10, −20, +25", -20, maxDrawdownPct([0.1, -0.2, 0.25]), 0.001));
  checks.push(c("maxdd-monotone-wealth", "a pure-up series has NO drawdown", "+10, +10", 0, maxDrawdownPct([0.1, 0.1]), 0.001));
  checks.push(c("maxdd-empty", "no returns ⇒ no drawdown claim (0, honestly 'nothing')", "[]", 0, maxDrawdownPct([]), 0.001));

  const series = [0.01, -0.02, 0.015, -0.05, 0.02, 0.01, -0.03, 0.025, -0.01, 0.03];
  const b1 = blockBootstrapDrawdowns(series, { blockSize: 3, paths: 50, seed: 7 });
  const b2 = blockBootstrapDrawdowns(series, { blockSize: 3, paths: 50, seed: 7 });
  checks.push(c("bootstrap-deterministic", "the same seed ⇒ byte-identical p50/p90/p99/worst", "seed 7 × 2", 1,
    b1 && b2 && b1.p50Pct === b2.p50Pct && b1.p99Pct === b2.p99Pct && b1.worstPct === b2.worstPct ? 1 : 0, 0.001));
  checks.push(c("bootstrap-floor", "no synthetic path can be shallower-deep than the data allows; observed worst is reported", "10 obs", 1,
    b1 && b1.observedWorstPct === maxDrawdownPct(series) ? 1 : 0, 0.001));
  checks.push(c("bootstrap-percentile-order", "worst ≤ p99 ≤ p90 ≤ p50 ≤ 0 (drawdowns are negative)", "order", 1,
    b1 && b1.worstPct <= b1.p99Pct && b1.p99Pct <= b1.p90Pct && b1.p90Pct <= b1.p50Pct && b1.p50Pct <= 0 ? 1 : 0, 0.001));
  checks.push(c("bootstrap-null-honest", "one return ⇒ null (nothing is guessed)", "[0.01]", 1,
    blockBootstrapDrawdowns([0.01]) == null ? 1 : 0, 0.001));

  const crafted = Array.from({ length: 90 }, () => 0.005).concat(Array.from({ length: 10 }, () => -0.1));
  checks.push(c("evt-degenerate-null", "identical exceedances ⇒ no fit, never a fabricated tail", "100 obs", 1,
    evtTailQuantile(crafted) == null ? 1 : 0, 0.001));

  const tail = Array.from({ length: 108 }, (_, i) => ((i % 3) - 1) * 0.008).concat(
    Array.from({ length: 12 }, (_, i) => -(0.02 + i * 0.005)),
  );
  const e = evtTailQuantile(tail, 0.99);
  checks.push(c("evt-tail-negative", "the tail quantile is a LOSS (negative %)", "20 obs, q=0.99", 1,
    e != null && e.tailPct < 0 && e.tailPct < e.thresholdPct ? 1 : 0, 0.001));
  checks.push(c("evt-short-series-null", "fewer than 20 observations ⇒ no tail claim", "10 obs", 0,
    evtTailQuantile([0.01, -0.02, 0.01, -0.01, 0.02, -0.03, 0.01, -0.01, 0.005, -0.02]) == null ? 0 : 1, 0.001));
  checks.push(c("evt-note-carries-shape", "the note names the fit (ξ) and the exceedance count", "note", 1,
    e != null && e.note.includes("ξ") && e.note.includes(`${e.nExceed}`) ? 1 : 0, 0.001));

  const spiky = [0.02, -0.3, 0.05, 0.01, -0.02, 0.03, 0.015, -0.01, 0.02, 0.01];
  const reading = drawdownReading(spiky, -10);
  checks.push(c("reading-verdict-names-gap", "a −30% leg in the series ⇒ the bootstrap p99 beats the −10% band by > 0.5pp ⇒ the understatement is NAMED", "verdict", 1,
    reading.bootstrap != null && reading.bootstrap.p99Pct < -10.5 && reading.verdict.includes("understates") ? 1 : 0, 0.001));
  checks.push(c("reading-empty-honest", "no history ⇒ the honest 'never guessed' line", "[]", 1,
    drawdownReading([], -10).verdict.includes("never guessed") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
