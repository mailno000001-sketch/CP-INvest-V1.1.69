export const INSIDER_BUY_STRONG_MCAP_PCT = 0.5;

export const INSIDER_BUY_STRONG_MIN_CR = 5;

export const INSIDER_SELL_WARNING_MCAP_PCT = 1;

export const INSIDER_SELL_WARNING_MIN_CR = 50;

export const INSIDER_SELL_ROUTINE_MAX_CR = 5;

export const INSIDER_CLUSTER_WINDOW_DAYS = 30;

export const INSIDER_CLUSTER_WEIGHT_BONUS = 0.5;

export const INSIDER_QUALITY_MAX = 3;

export interface InsiderTradeInput {
  person: string;

  type: string;

  valueCr: number | null;

  occurredAt: string | Date;
}

export type InsiderTradeGradeKind = "STRONG" | "MODERATE" | "ROUTINE" | "WARNING" | "UNKNOWN";

export interface InsiderTradeGrade {
  person: string;
  type: string;
  valueCr: number | null;

  date: string;
  grade: InsiderTradeGradeKind;

  weight: number;
  reasons: string[];
}

export interface InsiderSignalQuality {

  netQualityScore: number | null;

  graded: InsiderTradeGrade[];

  summary: string;
}

const round2 = (x: number): number => {

  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

function dateOf(x: string | Date): Date {
  return x instanceof Date ? x : new Date(x);
}

function isoDay(d: Date | null): string {
  if (d === null) return "";
  const t = d.getTime();
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

export function gradeInsiderTrades(
  trades: InsiderTradeInput[],
  ctx: { mcapCr: number | null }
): InsiderSignalQuality | null {
  if (!Array.isArray(trades) || trades.length === 0) return null;

  const mcap = typeof ctx?.mcapCr === "number" && Number.isFinite(ctx.mcapCr) && ctx.mcapCr > 0 ? ctx.mcapCr : null;
  const buyThresholdCr = Math.max(mcap !== null ? (mcap * INSIDER_BUY_STRONG_MCAP_PCT) / 100 : 0, INSIDER_BUY_STRONG_MIN_CR);

  const parsed = trades.map((t) => {
    const isBuy = typeof t.type === "string" && t.type.toUpperCase() === "BUY";
    const isSell = typeof t.type === "string" && t.type.toUpperCase() === "SELL";
    const value = typeof t.valueCr === "number" && Number.isFinite(t.valueCr) ? t.valueCr : null;
    const date = dateOf(t.occurredAt);
    const validDate = !Number.isNaN(date.getTime());

    let grade: InsiderTradeGradeKind = "UNKNOWN";
    let weight = 0;
    let reasons: string[] = [];

    if (value === null || (!isBuy && !isSell)) {
      grade = "UNKNOWN";
      weight = 0;
      reasons = [
        value === null
          ? "value undisclosed — size rules abstain"
          : `unrecognized dealing type "${t.type}" — not graded`,
      ];
    } else if (isBuy) {
      if (value >= buyThresholdCr) {
        grade = "STRONG";
        weight = 1.5;
        reasons = ["large buy vs market cap"];
      } else {
        grade = "MODERATE";
        weight = 1.0;
        reasons = [];
      }
    } else {
      const warningByMcap = mcap !== null && value >= (mcap * INSIDER_SELL_WARNING_MCAP_PCT) / 100;
      if (warningByMcap || value >= INSIDER_SELL_WARNING_MIN_CR) {
        grade = "WARNING";
        weight = 1.5;
        reasons = ["large sell"];
      } else if (value < INSIDER_SELL_ROUTINE_MAX_CR) {
        grade = "ROUTINE";
        weight = 0.3;
        reasons = ["small/routine sell"];
      } else {
        grade = "MODERATE";
        weight = 1.0;
        reasons = [];
      }
    }

    return { t, isBuy, isSell, value, date: validDate ? date : null, grade, weight, reasons };
  });

  const WINDOW_MS = INSIDER_CLUSTER_WINDOW_DAYS * 86_400_000;
  for (const p of parsed) {
    const pDate = p.date;
    if (!p.isBuy || pDate === null || p.value === null) continue;
    const clustered = parsed.some(
      (o) =>
        o !== p &&
        o.isBuy &&
        o.date !== null &&
        o.value !== null &&
        o.t.person !== p.t.person &&
        Math.abs(o.date.getTime() - pDate.getTime()) <= WINDOW_MS,
    );
    if (clustered) {
      p.weight = round2(p.weight + INSIDER_CLUSTER_WEIGHT_BONUS);
      p.reasons = [...p.reasons, "cluster buying"];
    }
  }

  const graded: InsiderTradeGrade[] = parsed.map((p) => ({
    person: p.t.person,
    type: p.t.type,
    valueCr: p.value,
    date: isoDay(p.date),
    grade: p.grade,
    weight: p.weight,
    reasons: p.reasons,
  }));

  const signed = parsed.reduce((s, p) => s + (p.isBuy ? p.weight : p.isSell ? -p.weight : 0), 0);
  const anyGradable = parsed.some((p) => p.weight > 0);
  const netQualityScore = anyGradable
    ? round2(clamp(signed / Math.max(1, parsed.length), -INSIDER_QUALITY_MAX, INSIDER_QUALITY_MAX))
    : null;

  const buys = parsed.filter((p) => p.isBuy).length;
  const sells = parsed.filter((p) => p.isSell).length;
  const ungraded = parsed.filter((p) => p.grade === "UNKNOWN").length;
  const clusterBuys = parsed.filter((p) => p.reasons.includes("cluster buying")).length;
  const reading =
    netQualityScore === null
      ? "no size-gradable trade — the net quality is withheld, never a neutral 0"
      : netQualityScore >= 1
        ? "insiders are meaningfully net buyers on graded quality"
        : netQualityScore <= -1
          ? "insiders are meaningfully net sellers on graded quality"
          : netQualityScore > 0
            ? "mild net buying on graded quality"
            : netQualityScore < 0
              ? "mild net selling on graded quality"
              : "graded buying and selling balance out";
  const summary =
    `${parsed.length} trade${parsed.length === 1 ? "" : "s"} graded (${buys} buy${buys === 1 ? "" : "s"}, ` +
    `${sells} sell${sells === 1 ? "" : "s"}${ungraded ? `, ${ungraded} ungraded` : ""}) over the window — ` +
    `net quality ${netQualityScore === null ? "—" : (netQualityScore > 0 ? "+" : "") + netQualityScore.toFixed(2)} of ±3: ${reading}` +
    (mcap === null ? ` · company size unknown — the % thresholds abstain, only the ₹ thresholds applied` : "") +
    (clusterBuys > 0
      ? ` · cluster buying detected: ${clusterBuys} buy${clusterBuys === 1 ? "" : "s"} carries the +0.5 cluster weight (2+ insiders buying within ${INSIDER_CLUSTER_WINDOW_DAYS} days — many insiders moving the same direction is the stronger signal)`
      : "");

  return { netQualityScore, graded, summary };
}
