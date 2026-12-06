import { roundTo } from "./math";

export interface GrangerResult {
  n: number;
  lagUsed: number;
  fStat: number | null;
  pValue: number | null;
  significant: boolean | null;
  verdict: "insufficient-data" | "no-evidence" | "causes";
  note: string;
}

const PRECEDENCE_NOT_CAUSATION =
  "Granger causality is predictive precedence — lagged forecast value — NOT causation in the philosophical sense: no intervention, no mechanism, and a third series may drive both.";

const dp4 = (x: number): string => (Math.round(x * 1e4) / 1e4).toFixed(4);

const pDisplay = (p: number): string => (p > 0 && p < 1e-4 ? p.toExponential(2) : dp4(p));

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {

    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zz = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) x += LANCZOS_COEFFS[i] / (zz + i);
  const t = zz + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const MAX_ITER = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAX_ITER; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function betainc(a: number, b: number, x: number): number {
  if (!(x > 0)) return 0;
  if (!(x < 1)) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

export function fDistUpperTail(f: number, d1: number, d2: number): number | null {
  if (!Number.isFinite(f) || !Number.isFinite(d1) || !Number.isFinite(d2)) return null;
  if (f < 0) return null;
  if (d1 <= 0 || d2 <= 0) return null;
  if (f === 0) return 1;
  return betainc(d2 / 2, d1 / 2, d2 / (d2 + d1 * f));
}

export function studentTTwoSidedP(t: number, df: number): number | null {
  if (!Number.isFinite(t)) return t === Number.POSITIVE_INFINITY || t === Number.NEGATIVE_INFINITY ? 0 : null;
  if (!Number.isFinite(df)) return null;
  if (df <= 0) return null;
  if (t === 0) return 1;
  return betainc(df / 2, 0.5, df / (df + t * t));
}

export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const k = b.length;
  if (k === 0 || A.length !== k) return null;
  const M: number[][] = A.map((row, i) => [...row, b[i]]);
  let maxAbs = 0;
  for (const row of A) for (const v of row) maxAbs = Math.max(maxAbs, Math.abs(v));
  const tol = 1e-12 * Math.max(1, maxAbs);
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) <= tol) return null;
    if (piv !== col) {
      const tmp = M[piv];
      M[piv] = M[col];
      M[col] = tmp;
    }
    for (let r = col + 1; r < k; r++) {
      const factor = M[r][col] / M[col][col];
      if (factor === 0) continue;
      for (let c = col; c <= k; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const beta = new Array<number>(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = M[r][k];
    for (let c = r + 1; c < k; c++) s -= M[r][c] * beta[c];
    beta[r] = s / M[r][r];
  }
  return beta;
}

function olsRss(X: number[][], y: number[]): number | null {
  const m = y.length;
  if (m === 0 || X.length !== m) return null;
  const k = X[0].length;
  if (k === 0) return null;

  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < m; i++) {
    const row = X[i];
    if (row.length !== k) return null;
    const yi = y[i];
    for (let j = 0; j < k; j++) {
      b[j] += row[j] * yi;
      for (let l = j; l < k; l++) {
        const v = row[j] * row[l];
        A[j][l] += v;
        if (l !== j) A[l][j] += v;
      }
    }
  }
  let beta = solveLinearSystem(A, b);
  if (beta === null) {

    for (let j = 0; j < k; j++) A[j][j] += 1e-9;
    beta = solveLinearSystem(A, b);
    if (beta === null) return null;
  }
  let rss = 0;
  for (let i = 0; i < m; i++) {
    const row = X[i];
    let pred = 0;
    for (let j = 0; j < k; j++) pred += row[j] * beta[j];
    const e = y[i] - pred;
    rss += e * e;
  }
  return Number.isFinite(rss) ? rss : null;
}

export function grangerCausality(
  cause: number[],
  effect: number[],
  maxLag: number,
  opts?: { minObs?: number },
): GrangerResult {
  const causeArr = Array.isArray(cause) ? cause : [];
  const effectArr = Array.isArray(effect) ? effect : [];

  const L = Number.isFinite(maxLag) ? Math.floor(maxLag) : 0;
  if (L < 1) {
    return {
      n: 0,
      lagUsed: 0,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "insufficient-data",
      note:
        `Granger screen refused: maxLag ${maxLag} is not a usable lag (a lag is a whole number ≥ 1) — never silently repaired. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  if (causeArr.length !== effectArr.length) {
    return {
      n: 0,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "insufficient-data",
      note:
        `Granger screen refused: the cause series (${causeArr.length} points) and the effect series (${effectArr.length} points) differ in length — no aligned (cause, effect) pairs exist to build lagged design rows from. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }
  const nSeries = effectArr.length;

  for (let i = 0; i < nSeries; i++) {
    if (!Number.isFinite(causeArr[i])) {
      return {
        n: 0,
        lagUsed: L,
        fStat: null,
        pValue: null,
        significant: null,
        verdict: "insufficient-data",
        note:
          `Granger screen refused: non-finite value at index ${i} of the CAUSE series — not a measurement; the pair fails honestly rather than dropping or bridging the entry. ` +
          PRECEDENCE_NOT_CAUSATION,
      };
    }
    if (!Number.isFinite(effectArr[i])) {
      return {
        n: 0,
        lagUsed: L,
        fStat: null,
        pValue: null,
        significant: null,
        verdict: "insufficient-data",
        note:
          `Granger screen refused: non-finite value at index ${i} of the EFFECT series — not a measurement; the pair fails honestly rather than dropping or bridging the entry. ` +
          PRECEDENCE_NOT_CAUSATION,
      };
    }
  }

  let minObs = 3 * L + 15;
  const explicitMinObs = opts?.minObs;
  if (explicitMinObs !== undefined) {
    if (!Number.isFinite(explicitMinObs) || Math.floor(explicitMinObs) < 1) {
      return {
        n: Math.max(0, nSeries - L),
        lagUsed: L,
        fStat: null,
        pValue: null,
        significant: null,
        verdict: "insufficient-data",
        note:
          `Granger screen refused: minObs ${explicitMinObs} is not a usable observation floor (a whole number ≥ 1) — never silently repaired into the default. ` +
          PRECEDENCE_NOT_CAUSATION,
      };
    }
    minObs = Math.floor(explicitMinObs);
  }

  const m = nSeries - L;
  const n = Math.max(0, m);
  const arithFloor = 2 * L + 2;
  const floor = Math.max(minObs, arithFloor);
  if (m < floor) {
    const which =
      arithFloor > minObs
        ? `the regression's own arithmetic floor of ${arithFloor} rows (2·${L}+1 parameters + one residual degree of freedom)`
        : explicitMinObs !== undefined
          ? `the minObs override of ${minObs}`
          : `the minObs default of 3·${L}+15`;
    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "insufficient-data",
      note:
        `Granger screen abstained: ${m} design rows at lag ${L} (from a ${nSeries}-point pair) sit below ${which} — below it the F-test's small-sample tails are noise dressed as evidence. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  const yRows: number[] = [];
  const restricted: number[][] = [];
  const unrestricted: number[][] = [];
  for (let t = L; t < nSeries; t++) {
    const rowR: number[] = [1];
    const rowU: number[] = [1];
    for (let l = 1; l <= L; l++) {
      rowR.push(effectArr[t - l]);
      rowU.push(effectArr[t - l]);
    }
    for (let l = 1; l <= L; l++) rowU.push(causeArr[t - l]);
    yRows.push(effectArr[t]);
    restricted.push(rowR);
    unrestricted.push(rowU);
  }

  const rssR = olsRss(restricted, yRows);
  const rssU = olsRss(unrestricted, yRows);
  if (rssR === null || rssU === null) {
    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "insufficient-data",
      note:
        `Granger screen refused: a design matrix is singular beyond the 1e−9 ridge tolerance (collinear or degenerate lag columns) — the pair is refused rather than fitted on a solve that does not exist. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  const df2 = m - 2 * L - 1;

  let ySq = 0;
  for (const v of yRows) ySq += v * v;
  if (!(rssU > 0) || rssU <= 1e-12 * Math.max(ySq, 1e-300)) {
    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "no-evidence",
      note:
        `Granger screen (lag ${L}, ${m} design rows): the effect is predicted (essentially) perfectly by its OWN lags — residual variance at machine zero (rssU = ${rssU.toExponential(2)} against an effect scale of ${ySq.toExponential(2)}), so no variance is left for any cause to explain and the F statistic has no denominator. Reported with null statistics, verdict no-evidence — a degenerate honest, never a fabricated 0/0 significance. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  const denom = rssU / df2;
  if (!(denom > 0)) {

    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "no-evidence",
      note:
        `Granger screen (lag ${L}, ${m} design rows): the F denominator collapsed (rssU = ${rssU.toExponential(2)}, residual df = ${df2}) — the statistic does not exist; null statistics, never a fabricated significance. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  let improvement = rssR - rssU;
  const clamped = improvement < 0;
  if (clamped) improvement = 0;

  const fRaw = improvement / L / denom;
  if (!Number.isFinite(fRaw)) {
    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "no-evidence",
      note:
        `Granger screen (lag ${L}, ${m} design rows): the F statistic did not come out finite (improvement ${rssR - rssU}, rssU ${rssU.toExponential(2)}, residual df ${df2}) — null statistics, never a fabricated significance. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }

  const pRaw = fDistUpperTail(fRaw, L, df2);
  if (pRaw === null) {

    return {
      n,
      lagUsed: L,
      fStat: null,
      pValue: null,
      significant: null,
      verdict: "no-evidence",
      note:
        `Granger screen (lag ${L}, ${m} design rows): the F tail could not be evaluated (F = ${dp4(fRaw)}, df ${L}/${df2}) — null statistics, never a fabricated significance. ` +
        PRECEDENCE_NOT_CAUSATION,
    };
  }
  const fStat = roundTo(fRaw, 6);
  const pValue = roundTo(pRaw, 6);
  const significant = pValue !== null && pValue < 0.05;
  const verdict: GrangerResult["verdict"] = significant ? "causes" : "no-evidence";

  const head = `Granger screen (lag ${L}, ${m} design rows from a ${nSeries}-point pair; restricted RSS ${dp4(rssR)} vs unrestricted ${dp4(rssU)})`;
  if (significant) {
    return {
      n,
      lagUsed: L,
      fStat,
      pValue,
      significant,
      verdict,
      note:
        `${head}: the lagged cause IMPROVES the effect's prediction beyond the effect's own ${L} lags at the 5% level — F(${L}, ${df2}) = ${dp4(fRaw)}, p = ${pDisplay(pRaw)} < 0.05. ${PRECEDENCE_NOT_CAUSATION} This is the macro-tilt honesty gate: passing earns consideration, never a tilt by itself.`,
    };
  }
  return {
    n,
    lagUsed: L,
    fStat,
    pValue,
    significant,
    verdict,
    note:
      `${head}: the lagged cause does NOT improve the effect's prediction beyond the effect's own ${L} lags at the 5% level — F(${L}, ${df2}) = ${dp4(fRaw)}, p = ${pDisplay(pRaw)} ≥ 0.05${clamped ? " (the unrestricted fit's RSS did not fall below the restricted one — float/ridge noise on a nested model, priced as exactly zero improvement)" : ""}. ${PRECEDENCE_NOT_CAUSATION} No lead, no tilt: a series that fails to Granger-lead never earns a macro tilt.`,
  };
}

export function grangerMatrix(
  series: Array<{ key: string; values: number[] }>,
  maxLag: number,
): Array<GrangerResult & { from: string; to: string }> {
  const list = Array.isArray(series) ? series : [];
  const rows: Array<GrangerResult & { from: string; to: string }> = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const from = list[i];
      const to = list[j];
      const res = grangerCausality(
        from != null && Array.isArray(from.values) ? from.values : [],
        to != null && Array.isArray(to.values) ? to.values : [],
        maxLag,
      );
      rows.push({
        ...res,
        from: from != null && from.key != null ? String(from.key) : "",
        to: to != null && to.key != null ? String(to.key) : "",
      });
    }
  }
  rows.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return rows;
}
