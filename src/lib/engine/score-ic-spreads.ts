export const SCORE_EVIDENCE_MIN_ROWS = 8;

export interface ScoreEvidenceRow {
  ticker: string;
  dateKey: string;

  score: number | null;

  forwardReturnPct: number | null;
}

export interface ScoreEvidenceResult {

  n: number;

  decileSpreadPct: number;

  rankIc: number;
  topDecileMedianPct: number;
  bottomDecileMedianPct: number;

  topVsBottomWinRate: number;

  note: string;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function averageRanks(values: number[]): number[] {
  const n = values.length;
  const idx = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && idx[j + 1].v === idx[i].v) j += 1;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k].i] = avg;
    i = j + 1;
  }
  return ranks;
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx <= 0 || dy <= 0) return 0;
  return num / Math.sqrt(dx * dy);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export const SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT =
  "measured over the companies whose data the terminal already fetched and kept — delisted losers are absent, so the spread and the IC lean optimistic";

export function computeScoreEvidence(rows: ScoreEvidenceRow[]): ScoreEvidenceResult | null {
  const usable = (Array.isArray(rows) ? rows : [])
    .filter((r) => r != null && isNum(r.score) && isNum(r.forwardReturnPct))
    .map((r) => ({ ticker: r.ticker, dateKey: r.dateKey, score: r.score as number, fwd: r.forwardReturnPct as number }));
  if (usable.length < SCORE_EVIDENCE_MIN_ROWS) return null;

  usable.sort((a, b) => a.score - b.score || a.ticker.localeCompare(b.ticker) || a.dateKey.localeCompare(b.dateKey));

  const k = Math.max(1, Math.floor(usable.length / 10));
  const bottom = usable.slice(0, k).map((r) => r.fwd);
  const top = usable.slice(usable.length - k).map((r) => r.fwd);
  const topDecileMedianPct = median(top);
  const bottomDecileMedianPct = median(bottom);
  const decileSpreadPct = topDecileMedianPct - bottomDecileMedianPct;

  let pairScore = 0;
  for (const t of top) {
    for (const b of bottom) {
      pairScore += t > b ? 1 : t === b ? 0.5 : 0;
    }
  }
  const topVsBottomWinRate = pairScore / (top.length * bottom.length);

  const rankIc = Math.round(pearson(averageRanks(usable.map((r) => r.score)), averageRanks(usable.map((r) => r.fwd))) * 1000) / 1000;

  const dp = (x: number): string => `${Math.round(x * 10) / 10}`;
  const note =
    `top decile median ${dp(topDecileMedianPct)}% vs bottom ${dp(bottomDecileMedianPct)}% (spread ${dp(decileSpreadPct)}pp), ` +
    `rank IC ${rankIc.toFixed(3)}, top-beats-bottom ${Math.round(topVsBottomWinRate * 1000) / 10}% of pairs — ${rankIc > 0.05 ? "higher scores tended to be followed by higher forward returns" : rankIc < -0.05 ? "higher scores tended to be followed by LOWER forward returns (the ranking points the wrong way)" : "no clear ranking power at this sample size"} · ` +
    SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT;

  return { n: usable.length, decileSpreadPct, rankIc, topDecileMedianPct, bottomDecileMedianPct, topVsBottomWinRate, note };
}

export const IC_TERM_STRUCTURE_DEAD_BAND = 0.02;

export interface IcHorizonPoint {
  horizonMonths: number;
  rankIc: number;
  n: number;
}

export interface IcTermStructureResult {

  points: IcHorizonPoint[];
  horizonsMeasured: number;

  bestHorizonMonths: number | null;

  worstHorizonMonths: number | null;

  shape: "DECAYING" | "FLAT" | "RISING" | "INCONSISTENT";

  icSpread: number | null;

  note: string;
}

export function icTermStructure(points: IcHorizonPoint[]): IcTermStructureResult | null {
  const valid = (Array.isArray(points) ? points : [])
    .filter(
      (p) =>
        p != null &&
        isNum(p.horizonMonths) &&
        p.horizonMonths >= 1 &&
        isNum(p.rankIc) &&
        isNum(p.n) &&
        p.n >= SCORE_EVIDENCE_MIN_ROWS,
    )
    .sort((a, b) => a.horizonMonths - b.horizonMonths);
  if (valid.length < 2) return null;

  const first = valid[0];
  const last = valid[valid.length - 1];
  const icSpread = first.rankIc - last.rankIc;
  const best = valid.reduce((a, b) => (b.rankIc > a.rankIc ? b : a));
  const worst = valid.reduce((a, b) => (b.rankIc < a.rankIc ? b : a));

  let shape: IcTermStructureResult["shape"];
  if (Math.abs(icSpread) <= IC_TERM_STRUCTURE_DEAD_BAND) {
    shape = "FLAT";
  } else {
    const dir = icSpread > 0 ? -1 : +1;
    let inconsistent = false;
    for (let i = 1; i < valid.length; i++) {
      const step = valid[i].rankIc - valid[i - 1].rankIc;
      if (Math.sign(step) === -dir && Math.abs(step) > IC_TERM_STRUCTURE_DEAD_BAND) {
        inconsistent = true;
        break;
      }
    }
    shape = inconsistent ? "INCONSISTENT" : icSpread > 0 ? "DECAYING" : "RISING";
  }

  const icStr = (x: number): string => x.toFixed(3);
  const shapeNote: Record<IcTermStructureResult["shape"], string> = {
    DECAYING: `the ranking power DECAYS with the window — the edge is a SIGNAL, not a thesis: act on it early or lose it`,
    RISING: `the ranking power GROWS with the window — slow information diffusion: the market takes months to price what the score sees (patience pays)`,
    FLAT: `the ranking power is FLAT across horizons — a persistent edge, thesis-grade rather than signal-grade`,
    INCONSISTENT: `the IC moves NON-monotonically across horizons — no single speed describes this score's edge; read each horizon on its own number`,
  };
  const note =
    `rank IC by horizon: ${valid.map((p) => `${p.horizonMonths}m ${icStr(p.rankIc)} (n=${p.n})`).join(" · ")} — ` +
    `${shape.toLowerCase()} (first−last ${icSpread >= 0 ? "+" : ""}${icStr(icSpread)}, best ${best.horizonMonths}m at ${icStr(best.rankIc)}, worst ${worst.horizonMonths}m at ${icStr(worst.rankIc)}); ${shapeNote[shape]} · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`;

  return {
    points: valid,
    horizonsMeasured: valid.length,
    bestHorizonMonths: best.horizonMonths,
    worstHorizonMonths: worst.horizonMonths,
    shape,
    icSpread,
    note,
  };
}

export const MASTER_EVIDENCE_SETTING_KEY = "master-evidence";

export const MASTER_RULE_ID_BY_COLUMN: Record<string, string> = {
  lynchScore: "peter-lynch",
  mukherjeaScore: "coffee-can",
  greenblattScore: "greenblatt-magic",
};

export interface MasterEvidenceRecord {
  hitRate: number;
  n: number;
  rankIc?: number;
  decileSpreadPct?: number;
  horizonMonths?: 3 | 6 | 12;

  scoreVariance?: number | null;
}

export type MasterEvidenceStore = Record<string, MasterEvidenceRecord>;

export interface MasterEvidenceStudyColumn {
  master: string;
  rowId?: string | null;
  ruleId?: string | null;
  evidence: Record<string, ScoreEvidenceResult | null>;

  scoreVariance?: number | null;
}

export function deriveMasterEvidenceStore(
  perMaster: MasterEvidenceStudyColumn[],
): MasterEvidenceStore {
  const store: MasterEvidenceStore = {};
  for (const m of Array.isArray(perMaster) ? perMaster : []) {
    if (m == null || typeof m !== "object") continue;
    const rowId =
      typeof m.rowId === "string" && m.rowId.length > 0
        ? m.rowId
        : typeof m.ruleId === "string" && m.ruleId.length > 0
          ? m.ruleId
          : MASTER_RULE_ID_BY_COLUMN[m.master] ?? null;
    if (rowId == null) continue;
    const chosen = m.evidence?.["12m"] ?? m.evidence?.["6m"] ?? m.evidence?.["3m"] ?? null;
    if (chosen === null) continue;

    const sv = typeof m.scoreVariance === "number" && Number.isFinite(m.scoreVariance) && m.scoreVariance > 0 ? m.scoreVariance : null;
    store[rowId] = sv !== null ? { hitRate: chosen.topVsBottomWinRate, n: chosen.n, scoreVariance: sv } : { hitRate: chosen.topVsBottomWinRate, n: chosen.n };
  }
  return store;
}

export const HEADLINE_SCORE_COLUMNS: Record<string, { label: string; id: string }> = {
  iiScore: { label: "Defensive Strength score", id: "ii-score" },
  qualityScore: { label: "Business Quality score", id: "quality-score" },
  compounderScore: { label: "Compounder score", id: "compounder-score" },
  ltis: { label: "Long-Term score", id: "long-term-score" },
};

export interface ScoreBandCalibrationRow {

  lo: number;
  hi: number;
  n: number;

  medianReturnPct: number | null;

  meanReturnPct: number | null;

  positiveShare: number | null;
}

export function scoreBandCalibration(
  rows: ReadonlyArray<{ score: number | null; realizedPct: number | null }>,
  bands: ReadonlyArray<{ lo: number; hi: number; label: string }>,
): { rows: ScoreBandCalibrationRow[]; note: string } {
  const out: ScoreBandCalibrationRow[] = [];
  let usable = 0;
  for (const b of bands) {
    const inBand = rows.filter(
      (r) =>
        typeof r.score === "number" &&
        Number.isFinite(r.score) &&
        r.score >= b.lo &&
        r.score < b.hi &&
        typeof r.realizedPct === "number" &&
        Number.isFinite(r.realizedPct),
    );
    usable += inBand.length;
    if (inBand.length < SCORE_EVIDENCE_MIN_ROWS) {
      out.push({ lo: b.lo, hi: b.hi, n: inBand.length, medianReturnPct: null, meanReturnPct: null, positiveShare: null });
      continue;
    }
    const rets = inBand.map((r) => r.realizedPct as number).sort((a, b2) => a - b2);
    const median = rets.length % 2 === 1 ? rets[(rets.length - 1) / 2]! : (rets[rets.length / 2 - 1]! + rets[rets.length / 2]!) / 2;
    const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
    out.push({
      lo: b.lo,
      hi: b.hi,
      n: inBand.length,
      medianReturnPct: Math.round(median * 100) / 100,
      meanReturnPct: Math.round(mean * 100) / 100,
      positiveShare: Math.round((rets.filter((x) => x > 0).length / rets.length) * 1000) / 1000,
    });
  }
  const said = out.filter((r) => r.medianReturnPct !== null);
  const note =
    said.length === 0
      ? `no band carries the ${SCORE_EVIDENCE_MIN_ROWS}-row honesty floor yet — the calibration table stays unsaid`
      : `${said.length} of ${out.length} band(s) carry the honesty floor over ${usable} usable rows — every number is a measured median/mean realized forward return, never a promise · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`;
  return { rows: out, note };
}

export interface CompositeOverlapResult {

  avgAbsCorrelation: number | null;

  effectiveCount: number | null;

  deflation: number | null;
  nCompanies: number;
  note: string;
}

export function compositeOverlap(
  crossSection: ReadonlyArray<{ ii: number | null; quality: number | null; compounder: number | null; ltis: number | null }>,
): CompositeOverlapResult {
  const cols: Array<(r: { ii: number | null; quality: number | null; compounder: number | null; ltis: number | null }) => number | null> = [
    (r) => r.ii,
    (r) => r.quality,
    (r) => r.compounder,
    (r) => r.ltis,
  ];
  const names = ["II", "BQ", "Compounder", "LTS"];
  const clean = crossSection.filter((r) => r != null && typeof r === "object");
  const usable = clean.filter((r) => cols.every((c) => typeof c(r) === "number" && Number.isFinite(c(r))));
  if (usable.length < SCORE_EVIDENCE_MIN_ROWS) {
    return {
      avgAbsCorrelation: null,
      effectiveCount: null,
      deflation: null,
      nCompanies: usable.length,
      note: `only ${usable.length} companies carry all four headline scores (needs ≥ ${SCORE_EVIDENCE_MIN_ROWS}) — the overlap stays unsaid`,
    };
  }

  const pearson = (a: number[], b2: number[]): number => {
    const n = a.length;
    const ma = a.reduce((s, x) => s + x, 0) / n;
    const mb = b2.reduce((s, x) => s + x, 0) / n;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i++) {
      num += (a[i]! - ma) * (b2[i]! - mb);
      da += (a[i]! - ma) ** 2;
      db += (b2[i]! - mb) ** 2;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  };
  const series = cols.map((c) => usable.map((r) => c(r) as number));
  const pairs: Array<{ a: string; b: string; rho: number }> = [];
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      pairs.push({ a: names[i]!, b: names[j]!, rho: Math.round(pearson(series[i]!, series[j]!) * 1000) / 1000 });
    }
  }
  const avgAbs = pairs.reduce((s, p) => s + Math.abs(p.rho), 0) / pairs.length;

  let denom = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      denom += i === j ? 1 : pearson(series[i]!, series[j]!);
    }
  }
  const nEff = denom > 0 ? Math.min(4, 16 / denom) : 4;
  return {
    avgAbsCorrelation: Math.round(avgAbs * 1000) / 1000,
    effectiveCount: Math.round(nEff * 100) / 100,
    deflation: Math.round((nEff / 4) * 1000) / 1000,
    nCompanies: usable.length,
    note: `the 4 headline scores share ${Math.round(avgAbs * 100)}% average absolute correlation (pairs: ${pairs
      .map((p) => `${p.a}–${p.b} ${p.rho.toFixed(2)}`)
      .join(" · ")}) over ${usable.length} companies — "all four agree" is really ${nEff.toFixed(1)} INDEPENDENT signals agreeing (n_eff = (Σw)²/Σwᵢwⱼρᵢⱼ, the same identity the tilt-covariance cap uses) — overlapping credit is named, never compounded · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`,
  };
}

export interface CapSensitivityRow {
  level: number;
  aboveN: number;
  belowN: number;
  aboveMedianPct: number | null;
  belowMedianPct: number | null;

  separationPp: number | null;
}

export function capSensitivityStudy(
  rows: ReadonlyArray<{ score: number | null; realizedPct: number | null }>,
  levels: readonly number[] = [45, 55, 60, 65, 70, 75, 80],
): { rows: CapSensitivityRow[]; note: string } {
  const usable = rows.filter(
    (r) => typeof r.score === "number" && Number.isFinite(r.score) && typeof r.realizedPct === "number" && Number.isFinite(r.realizedPct),
  );
  const medianOf = (vals: number[]): number | null =>
    vals.length < SCORE_EVIDENCE_MIN_ROWS
      ? null
      : vals.length % 2 === 1
        ? vals[(vals.length - 1) / 2]!
        : (vals[vals.length / 2 - 1]! + vals[vals.length / 2]!) / 2;
  const out: CapSensitivityRow[] = levels.map((level) => {
    const above = usable.filter((r) => (r.score as number) >= level).map((r) => r.realizedPct as number).sort((a, b) => a - b);
    const below = usable.filter((r) => (r.score as number) < level).map((r) => r.realizedPct as number).sort((a, b) => a - b);
    const am = medianOf(above);
    const bm = medianOf(below);
    return {
      level,
      aboveN: above.length,
      belowN: below.length,
      aboveMedianPct: am !== null ? Math.round(am * 100) / 100 : null,
      belowMedianPct: bm !== null ? Math.round(bm * 100) / 100 : null,
      separationPp: am !== null && bm !== null ? Math.round((am - bm) * 100) / 100 : null,
    };
  });
  const measured = out.filter((r) => r.separationPp !== null);
  let best: CapSensitivityRow | null = null;
  for (const r of measured) {
    if (best === null || (r.separationPp as number) > (best.separationPp as number)) best = r;
  }
  const note =
    measured.length === 0
      ? `no level carries the per-side ${SCORE_EVIDENCE_MIN_ROWS}-row floor yet — the cap study stays unsaid`
      : `the separation the discipline lines buy, measured over ${usable.length} usable rows: the strongest above-vs-below break sits at ${best!.level} (+${best!.separationPp}pp) — the cap LEVELS are measured against the return evidence, never folklore · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`;
  return { rows: out, note };
}

export interface IntervalCoverageResult {
  n: number;

  coveragePct: number | null;

  impliedWidthPct: number | null;
  verdict: "CALIBRATED" | "TOO NARROW" | "TOO WIDE" | "UNMEASURED";
  note: string;
}

export function intervalCoverageBacktest(
  rows: ReadonlyArray<{ moveAbsPct: number | null; halfWidthPct: number | null }>,
): IntervalCoverageResult {
  const usable = rows.filter(
    (r) =>
      typeof r.moveAbsPct === "number" &&
      Number.isFinite(r.moveAbsPct) &&
      r.moveAbsPct >= 0 &&
      typeof r.halfWidthPct === "number" &&
      Number.isFinite(r.halfWidthPct) &&
      r.halfWidthPct > 0,
  );
  if (usable.length < SCORE_EVIDENCE_MIN_ROWS) {
    return {
      n: usable.length,
      coveragePct: null,
      impliedWidthPct: null,
      verdict: "UNMEASURED",
      note: `only ${usable.length} measured score moves (needs ≥ ${SCORE_EVIDENCE_MIN_ROWS}) — the coverage stays unsaid`,
    };
  }
  const inside = usable.filter((r) => (r.moveAbsPct as number) <= (r.halfWidthPct as number)).length;
  const coverage = inside / usable.length;
  const sortedMoves = usable.map((r) => r.moveAbsPct as number).sort((a, b) => a - b);

  const p90 = sortedMoves[Math.min(sortedMoves.length - 1, Math.ceil(0.9 * sortedMoves.length) - 1)]!;
  const verdict: IntervalCoverageResult["verdict"] =
    coverage >= 2 / 3 && coverage <= 0.95
      ? "CALIBRATED"
      : coverage < 2 / 3
        ? "TOO NARROW"
        : "TOO WIDE";
  return {
    n: usable.length,
    coveragePct: Math.round(coverage * 1000) / 10,
    impliedWidthPct: Math.round(p90 * 100) / 100,
    verdict,
    note: `the stated ± half-widths covered ${Math.round(coverage * 100)}% of ${usable.length} realized score moves (${verdict === "CALIBRATED" ? "calibrated: ⅔–95% covered" : verdict === "TOO NARROW" ? "TOO NARROW: the realized moves escape the stated width — widen the constants" : "TOO WIDE: the stated width covers nearly everything — the intervals are padded, tighten the constants"}; the moves' own p90 is ±${(Math.round(p90 * 100) / 100).toFixed(1)}, the width that would cover 90%) · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`,
  };
}
