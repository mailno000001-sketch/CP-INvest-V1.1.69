import { roundTo } from "./math";

export const BENFORD_EXPECTED_SHARES: readonly number[] = Array.from(
  { length: 9 },
  (_, k) => Math.log10(1 + 1 / (k + 1)),
);

export interface BenfordResult {
  n: number;
  skipped: number;
  digitCounts: number[];
  digitShares: number[];
  expectedShares: number[];
  chiSq: number | null;
  chiSqCrit5: number | null;
  madAbs: number | null;
  maxAbsDevShare: number | null;
  verdict: "insufficient-data" | "benford-consistent" | "benford-suspect";
  verdictBasis: "chi-square" | "mad-null-95" | null;
  note: string;
}

const DEFAULT_MIN_N = 30;

const CHI_SQ_CRITICAL_DF8 = 15.507;

const CHI_SQ_VALID_MIN_N = 110;

const MAD_NULL_95 = 0.3355;

const MIN_ABS_VALUE = 0.01;

function leadingDigit(abs: number): number | null {
  const d = abs.toExponential().charCodeAt(0) - 48;
  return d >= 1 && d <= 9 ? d : null;
}

const plural = (k: number): string => (k === 1 ? "" : "s");

export function benfordAnalysis(values: number[], opts?: { minN?: number }): BenfordResult {

  const rawMinN = opts?.minN;
  const minN =
    rawMinN !== undefined && Number.isFinite(rawMinN) && rawMinN >= 1
      ? Math.floor(rawMinN)
      : DEFAULT_MIN_N;

  const digitCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let n = 0;
  let skipped = 0;
  for (const v of Array.isArray(values) ? values : []) {
    if (!Number.isFinite(v)) {
      skipped++;
      continue;
    }
    const abs = Math.abs(v);
    if (abs < MIN_ABS_VALUE) {
      skipped++;
      continue;
    }
    const d = leadingDigit(abs);
    if (d === null) {
      skipped++;
      continue;
    }
    digitCounts[d - 1]++;
    n++;
  }

  const digitShares: number[] = digitCounts.map((c) =>
    n > 0 ? roundTo(c / n, 6) ?? c / n : 0,
  );

  if (n < minN) {
    return {
      n,
      skipped,
      digitCounts,
      digitShares,
      expectedShares: [...BENFORD_EXPECTED_SHARES],
      chiSq: null,
      chiSqCrit5: null,
      madAbs: null,
      maxAbsDevShare: null,
      verdict: "insufficient-data",
      verdictBasis: null,
      note: `Benford screen abstains: ${n} usable figure${plural(n)} against a minimum of ${minN} — a leading-digit distribution needs figures spanning orders of magnitude before chi-square can say anything (${skipped} value${plural(skipped)} skipped: zero, |v| < 0.01, or non-finite — leading digit undefined). No verdict is claimed.`,
    };
  }

  let chiSq = 0;
  let devSum = 0;
  let maxAbsDevShare = 0;
  let worstDigit = 1;
  for (let d = 0; d < 9; d++) {
    const expectedCount = n * BENFORD_EXPECTED_SHARES[d];
    const diff = digitCounts[d] - expectedCount;
    chiSq += (diff * diff) / expectedCount;

    const dev = Math.abs(digitCounts[d] / n - BENFORD_EXPECTED_SHARES[d]);
    devSum += dev;
    if (dev > maxAbsDevShare) {
      maxAbsDevShare = dev;
      worstDigit = d + 1;
    }
  }
  const madAbs = devSum / 9;

  const chiValid = n >= CHI_SQ_VALID_MIN_N;
  const madCrit = MAD_NULL_95 / Math.sqrt(n);
  const consistent = chiValid ? chiSq <= CHI_SQ_CRITICAL_DF8 : madAbs <= madCrit;
  const basis: "chi-square" | "mad-null-95" = chiValid ? "chi-square" : "mad-null-95";
  const chiTxt = roundTo(chiSq, 2) ?? chiSq;
  const madTxt = roundTo(madAbs, 4) ?? madAbs;
  const madCritTxt = roundTo(madCrit, 4) ?? madCrit;
  const basisTxt = chiValid
    ? `chi-square ${chiTxt} ≤ 15.507, the 5% critical value at df = 8 (n = ${n} ≥ 110, Cochran's expected-count rule holds — the χ² verdict basis)`
    : `mean absolute share deviation ${madTxt} ≤ ${madCritTxt}, the null-calibrated 95% MAD rail 0.3355/√n (n = ${n} < 110 — the 9-cell χ² over-rejects at small expected counts, so the MAD decides; χ² = ${chiTxt} stays reported)`;
  const basisTxtSuspect = chiValid
    ? `chi-square ${chiTxt} > 15.507, the 5% critical value at df = 8 (n = ${n} ≥ 110, Cochran's expected-count rule holds — the χ² verdict basis)`
    : `mean absolute share deviation ${madTxt} > ${madCritTxt}, the null-calibrated 95% MAD rail 0.3355/√n (n = ${n} < 110 — the 9-cell χ² over-rejects at small expected counts, so the MAD decides; χ² = ${chiTxt} stays reported)`;
  const worstTxt = `mean absolute share deviation ${madTxt}, widest at digit ${worstDigit} (${roundTo(
    digitCounts[worstDigit - 1] / n,
    4,
  ) ?? 0} observed vs ${roundTo(BENFORD_EXPECTED_SHARES[worstDigit - 1], 4) ?? 0} expected)`;
  const note = consistent
    ? `Leading digits of ${n} figures follow Benford's law (P(d) = log10(1 + 1/d)): ${basisTxt} — ${worstTxt}. Figures arising from multiplicative growth and spanning orders of magnitude — genuine revenue, profit and cash rows — carry these shares; the screen detects no distributional anomaly. A read-only forensic signal, never a verdict on intent.`
    : `Leading digits of ${n} figures deviate from Benford's law (P(d) = log10(1 + 1/d)): ${basisTxtSuspect} — ${worstTxt}. Fabricated or smoothed accounts often flatten or spike this distribution; the screen flags a distributional anomaly for human review — never proof of manipulation.`;

  return {
    n,
    skipped,
    digitCounts,
    digitShares,
    expectedShares: [...BENFORD_EXPECTED_SHARES],
    chiSq,
    chiSqCrit5: CHI_SQ_CRITICAL_DF8,
    madAbs,
    maxAbsDevShare,
    verdict: consistent ? "benford-consistent" : "benford-suspect",
    verdictBasis: basis,
    note,
  };
}
