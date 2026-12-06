import { benjaminiHochberg, BH_DEFAULT_Q } from "./signal-statistics";
import { median } from "./math";

export interface CategoryIcRow {

  category: string;

  pillar: string | null;
  n: number;

  ic: number | null;

  pValue: number | null;

  qValue: number | null;
  significant: boolean;
  label: string;
}

export interface PillarEvidence {
  rows: CategoryIcRow[];

  pillars: Array<{ pillar: string; categories: number; significant: number; medianSignificantIc: number | null }>;
  testedCount: number;
  significantCount: number;
  autopsy: AutopsyResult | null;
  note: string;
}

export interface AutopsyResult {

  byCause: Array<{ cause: string; count: number; sharePct: number }>;

  dominantCause: string | null;
  note: string;
}

export const CATEGORY_IC_MIN_N = 8;

export const CATEGORY_PILLAR_MAP: Record<string, string> = {
  "coffee-can": "growth",
  profitability: "businessQuality",
  "competitive-advantage": "businessQuality",
  "financial-strength": "financialStrength",
  "cash-flow": "cashFlow",
  valuation: "valuation",
  management: "management",
  "order-book": "growth",
  momentum: "growth",
};

export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const rank = (vals: number[]): number[] => {
    const idx = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const out = new Array<number>(vals.length);
    let i = 0;
    while (i < idx.length) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1]!.v === idx[i]!.v) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) out[idx[k]!.i] = avg;
      i = j + 1;
    }
    return out;
  };
  const rx = rank([...xs]);
  const ry = rank([...ys]);
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i]! - mx) * (ry[i]! - my);
    dx += (rx[i]! - mx) ** 2;
    dy += (ry[i]! - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}

export function spearmanPValue(rho: number, n: number): number | null {
  if (n < 4) return null;
  const denom = Math.sqrt((1 - rho * rho) / (n - 2));
  if (!(denom > 0)) return rho === 0 ? 1 : 0;
  const t = rho / denom;

  const z = Math.abs(t);
  const p = 2 * (1 - normalCdf(z));
  return Math.max(0, Math.min(1, p));
}

function normalCdf(z: number): number {

  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const cdf = 1 - (Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI)) * poly;
  return z >= 0 ? cdf : 1 - cdf;
}

export function buildPillarEvidence(
  categoryRows: readonly { category: string; passPct: number | null; forwardReturnPct: number | null }[],
  misses: readonly { cause: string }[] = [],
  opts: { q?: number } = {},
): PillarEvidence {
  const q = opts.q ?? BH_DEFAULT_Q;

  const byCat = new Map<string, Array<{ x: number; y: number }>>();
  for (const r of categoryRows) {
    if (r.passPct === null || r.forwardReturnPct === null) continue;
    if (!Number.isFinite(r.passPct) || !Number.isFinite(r.forwardReturnPct)) continue;
    let arr = byCat.get(r.category);
    if (!arr) {
      arr = [];
      byCat.set(r.category, arr);
    }
    arr.push({ x: r.passPct, y: r.forwardReturnPct });
  }
  const raw: Array<{ category: string; n: number; ic: number | null; p: number | null }> = [];
  for (const [category, pts] of byCat) {
    if (pts.length < CATEGORY_IC_MIN_N) {
      raw.push({ category, n: pts.length, ic: null, p: null });
      continue;
    }
    const ic = spearman(pts.map((p) => p.x), pts.map((p) => p.y));
    const p = ic !== null ? spearmanPValue(ic, pts.length) : null;
    raw.push({ category, n: pts.length, ic: ic !== null ? Math.round(ic * 1000) / 1000 : null, p: p !== null ? Math.round(p * 10000) / 10000 : null });
  }

  const testable = raw.filter((r) => r.p !== null) as Array<{ category: string; n: number; ic: number; p: number }>;
  const bh = benjaminiHochberg({ pValues: testable.map((r) => r.p), q });
  const sortedIdx = [...testable.keys()].sort((a, b) => testable[a]!.p - testable[b]!.p);
  const adjQ = new Map<number, number>();
  {
    const m = testable.length;
    let runMin = 1;
    for (let k = m - 1; k >= 0; k--) {
      const idx = sortedIdx[k]!;
      const rank = k + 1;
      runMin = Math.min(runMin, (testable[idx]!.p * m) / rank);
      adjQ.set(idx, Math.min(1, runMin));
    }
  }
  const rows: CategoryIcRow[] = raw.map((r) => {
    const pillar = CATEGORY_PILLAR_MAP[r.category] ?? null;
    if (r.p === null || r.ic === null) {
      return {
        category: r.category,
        pillar,
        n: r.n,
        ic: null,
        pValue: null,
        qValue: null,
        significant: false,
        label: `only ${r.n} paired observations (needs ≥ ${CATEGORY_IC_MIN_N}) — the IC stays unsaid`,
      };
    }
    const tIdx = testable.findIndex((t) => t.category === r.category);
    const adj = adjQ.get(tIdx) ?? 1;
    const qv = Math.round(adj * 10000) / 10000;
    const significant = bh !== null ? bh.rejected[tIdx] === true : adj <= q;
    return {
      category: r.category,
      pillar,
      n: r.n,
      ic: r.ic,
      pValue: r.p,
      qValue: qv,
      significant,
      label: significant
        ? `IC ${r.ic.toFixed(2)} survives the FDR gate (q = ${qv.toFixed(3)}) — this category's pass% carried real forward information in the measured record`
        : `IC ${r.ic.toFixed(2)} does NOT survive the multiple-testing gate (q = ${qv.toFixed(3)}) — indistinguishable from noise at this sample size`,
    };
  });

  const pillarMap = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.pillar || !r.significant || r.ic === null) continue;
    let arr = pillarMap.get(r.pillar);
    if (!arr) {
      arr = [];
      pillarMap.set(r.pillar, arr);
    }
    arr.push(r.ic);
  }
  const pillars = [...pillarMap.entries()].map(([pillar, ics]) => {

    const med = median(ics);
    return {
      pillar,
      categories: rows.filter((r) => r.pillar === pillar).length,
      significant: ics.length,
      medianSignificantIc: med != null ? Math.round(med * 1000) / 1000 : null,
    };
  });
  const autopsy = misses.length > 0 ? buildAutopsy(misses) : null;
  const testedCount = testable.length;
  const significantCount = rows.filter((r) => r.significant).length;
  return {
    rows,
    pillars,
    testedCount,
    significantCount,
    autopsy,
    note: `${significantCount} of ${testedCount} tested rule categories survive the Benjamini–Hochberg FDR gate (q = ${q}) — the ICs are shown for honesty, the LABELS are what the gate decides. EVIDENCE for the weight editor, never auto-application: no pillar weight changes without the owner's hand (the C8 rule).`,
  };
}

export function buildAutopsy(misses: readonly { cause: string }[]): AutopsyResult {
  const counts = new Map<string, number>();
  for (const m of misses) {
    const cause = typeof m.cause === "string" && m.cause.length > 0 ? m.cause : "UNCLASSIFIED";
    counts.set(cause, (counts.get(cause) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const byCause = [...counts.entries()]
    .map(([cause, count]) => ({ cause, count, sharePct: Math.round((count / total) * 1000) / 10 }))
    .sort((a, b) => b.count - a.count);
  const dominant = byCause[0]?.cause ?? null;
  const causeNotes: Record<string, string> = {
    EARNINGS_MISS: "the business's earnings came in below the base case — the growth/quality pillars' inputs are the ones failing",
    MULTIPLE_DERATE: "earnings held but the market re-rated the multiple down — the valuation pillar's entry-price discipline is where to look",
    WRONG_DIRECTION: "the directional call itself was wrong — the composite signal, not any one pillar",
    BREACH: "a thesis boundary was breached (the guardrails fired) — discipline worked, the thesis did not",
    NO_BASIS: "no measurable basis was recorded — data gaps, not judgment",
  };
  return {
    byCause,
    dominantCause: dominant,
    note: dominant
      ? `Dominant miss cause: ${dominant} (${byCause[0]!.sharePct.toFixed(0)}% of classified misses). ${causeNotes[dominant] ?? "the cause histogram above says where the record actually fails"}. The autopsy feeds the weight editor's evidence — never the weights themselves.`
      : "",
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function pillarEvidenceSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("spearman-monotone", "rank agreement of a strictly increasing pair", "y = x", 1, Math.round(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50])! * 1000) / 1000, 0.001));
  checks.push(c("spearman-reversed", "rank disagreement", "y = −x", -1, Math.round(spearman([1, 2, 3, 4, 5], [50, 40, 30, 20, 10])! * 1000) / 1000, 0.001));
  checks.push(c("spearman-ties-averaged", "tied ranks average — ρ 1.5/√3 = 0.866 (ties cost the perfect 1)", "x = [1,1,2], y = [1,2,3]", 0.866, Math.round(spearman([1, 1, 2], [1, 2, 3])! * 1000) / 1000, 0.001));
  checks.push(c("spearman-constant-null-info", "a constant series carries no rank info", "y constant", 0, spearman([1, 2, 3, 4], [7, 7, 7, 7]), 0.001));
  checks.push(c("spearman-thin-null", "< 3 points ⇒ null", "2 points", null, spearman([1, 2], [1, 2]) as unknown as number));

  const rows: Array<{ category: string; passPct: number | null; forwardReturnPct: number | null }> = [];
  for (let i = 0; i < 12; i++) {

    rows.push({ category: "valuation", passPct: i * 5, forwardReturnPct: i * 2 });

    rows.push({ category: "momentum", passPct: i * 5, forwardReturnPct: i % 2 === 0 ? 10 : -10 });
  }
  const ev = buildPillarEvidence(rows);
  const valuation = ev.rows.find((r) => r.category === "valuation")!;
  const momentum = ev.rows.find((r) => r.category === "momentum")!;
  checks.push(c("valuation-ic-1", "a perfectly monotone relation", "the fixture", 1, valuation.ic, 0.001));
  checks.push(c("valuation-significant", "ρ = 1 ⇒ p ≈ 0 ⇒ survives any gate", "the fixture", 1, valuation.significant ? 1 : 0, 0.001));
  checks.push(c("momentum-ic-noise-level", "alternating noise against a ramp reads −0.145 (noise-level |ρ|)", "the fixture", -0.145, momentum.ic, 0.005));
  checks.push(c("momentum-not-significant", "ρ = 0 ⇒ p = 1 ⇒ noise-labelled", "the fixture", 1, momentum.significant === false ? 1 : 0, 0.001));
  checks.push(c("pillar-rollup-valuation", "the valuation category feeds the valuation pillar", "the map", 1, ev.pillars.some((p) => p.pillar === "valuation" && p.significant === 1) ? 1 : 0, 0.001));
  checks.push(c("note-counts", "the note reports 1 of 2", "the fixture", 1, ev.note.includes("1 of 2") ? 1 : 0, 0.001));

  const thin = buildPillarEvidence([{ category: "coffee-can", passPct: 50, forwardReturnPct: 5 }]);
  checks.push(c("thin-category-unsaid", "< 8 pairs ⇒ IC null with the count", "1 observation", null, thin.rows[0]!.ic));
  checks.push(c("thin-note-counts", "the label names the floor", "1 observation", 1, thin.rows[0]!.label.includes("1 paired") ? 1 : 0, 0.001));

  const autopsy = buildAutopsy([{ cause: "EARNINGS_MISS" }, { cause: "EARNINGS_MISS" }, { cause: "MULTIPLE_DERATE" }, { cause: "" }]);
  checks.push(c("autopsy-dominant", "2 of 4 EARNINGS_MISS (the blank → UNCLASSIFIED)", "the fixture", 1, autopsy.dominantCause === "EARNINGS_MISS" ? 1 : 0, 0.001));
  checks.push(c("autopsy-shares", "50% / 25% / 25%", "the fixture", 1, autopsy.byCause[0]!.sharePct === 50 && autopsy.byCause[1]!.sharePct === 25 ? 1 : 0, 0.001));
  checks.push(c("autopsy-note-direction", "the note points at the failing pillar", "EARNINGS_MISS", 1, autopsy.note.includes("growth/quality") ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
