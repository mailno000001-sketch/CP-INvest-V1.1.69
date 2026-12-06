import type {
  CompanyProfile,
  YearlyFinancials,
  CompanyType,
} from "./types";

export const PEAD_LABEL =
  "FY-END CLOSE APPROXIMATION — post-ANNUAL-result drift, not a quarterly PEAD study";

export const PEAD_QUARTER_LABEL =
  "QUARTER-END CLOSE MEASUREMENT — announcement dates not stored; drift windows start at quarter end (not classic PEAD)";

export const PEAD_QUARTER_REAL_LABEL =
  "ANNOUNCEMENT-DATE MEASUREMENT — drift windows start at the first close on/after the stored announcement date (measured from actual announcement dates)";

export interface QuarterlyWindowInput {

  fy: number;

  quarter: number;

  periodLabel: string;

  periodEndKey: string;

  revenueCr: number | null;

  patCr: number | null;

  opmPct?: number | null;

  eps?: number | null;

  announcementDate?: string | null;
}

export interface QuarterlyPeadInputs {
  quarters: QuarterlyWindowInput[];
  closes: { dateKey: string; close: number }[];
}

export interface QuarterlyPeadWindow {
  fy: number;
  quarter: number;

  periodLabel: string;
  periodEndKey: string;
  revenueCr: number | null;
  patCr: number | null;

  closeAtResult: number | null;

  closeNext: number | null;

  driftPct: number | null;

  patYoyPct: number | null;

  sueLite: number | null;

  announcementDate?: string | null;

  anchor?: "announcement" | "quarter-end";
}

export interface QuarterlyPeadSection {

  label: string;
  windows: QuarterlyPeadWindow[];

  hitRatePct: number | null;

  avgDriftPct: number | null;

  quartersStored: number;
  quartersWithClose: number;
  windowsWithDrift: number;

  linkedQuarters?: number;
  measuredFromAnnouncements?: number;
  why: string;
}

export interface PeadWindow {

  fy: string;
  year: number;

  closeAtResult: number;

  closeNext: number | null;

  driftPct: number | null;

  vsUniversePct: number | null;
}

export interface PeadResult {

  label: string;
  windows: PeadWindow[];

  hitRatePct: number | null;

  avgDriftPct: number | null;

  universeMedianDriftPct: number | null;

  quarterly?: QuarterlyPeadSection;
  why: string;
}

export function fyEndClose(row: YearlyFinancials, companyType: CompanyType): number | null {
  if (companyType === "financial") {
    if (row.histPb == null || row.histPb <= 0) return null;
    if (row.equity == null || row.shares == null || row.shares <= 0) return null;
    const bvps = row.equity / row.shares;
    if (bvps <= 0) return null;
    return row.histPb * bvps;
  }
  if (row.histPe == null || row.histPe <= 0) return null;
  if (row.eps == null || row.eps <= 0) return null;
  return row.histPe * row.eps;
}

export function universeMedianFyOverFyDriftPct(
  companies: { companyType: CompanyType; financials: YearlyFinancials[] }[]
): number | null {
  const drifts: number[] = [];
  for (const c of companies) {
    const fs = c.financials;
    for (let i = 0; i + 1 < fs.length; i++) {
      if (fs[i + 1].year !== fs[i].year + 1) continue;
      const a = fyEndClose(fs[i], c.companyType);
      const b = fyEndClose(fs[i + 1], c.companyType);
      if (a != null && a > 0 && b != null && b > 0) {
        drifts.push((b / a - 1) * 100);
      }
    }
  }
  if (drifts.length < 5) return null;
  const s = [...drifts].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return Math.round(med * 10) / 10;
}

export function computePead(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  universeMedianDriftPct?: number | null,
  quarterly?: QuarterlyPeadInputs | null
): PeadResult | null {
  const uMed =
    universeMedianDriftPct != null && Number.isFinite(universeMedianDriftPct)
      ? universeMedianDriftPct
      : null;

  const qSection = buildQuarterlyPeadSection(quarterly);

  const windows: PeadWindow[] = [];
  for (let i = 0; i < financials.length; i++) {
    const row = financials[i];
    const next = financials[i + 1];
    const close = fyEndClose(row, profile.companyType);
    if (close == null || close <= 0) continue;
    const closeNext = next && next.year === row.year + 1 ? fyEndClose(next, profile.companyType) : null;
    const driftPct =
      closeNext != null && closeNext > 0 ? (closeNext / close - 1) * 100 : null;
    windows.push({
      fy: row.fiscalYear,
      year: row.year,
      closeAtResult: Math.round(close * 100) / 100,
      closeNext: closeNext == null ? null : Math.round(closeNext * 100) / 100,
      driftPct: driftPct == null ? null : Math.round(driftPct * 100) / 100,
      vsUniversePct:
        driftPct == null || uMed == null
          ? null
          : Math.round((driftPct - uMed) * 100) / 100,
    });
  }

  const withDrift = windows.filter((w) => w.driftPct != null);

  if (withDrift.length === 0 && qSection == null) return null;

  const hits = withDrift.filter((w) => (w.driftPct as number) > 0).length;
  const hitRatePct = withDrift.length ? Math.round((hits / withDrift.length) * 1000) / 10 : null;
  const avgDriftPct = withDrift.length
    ? Math.round(
        (withDrift.reduce((s, w) => s + (w.driftPct as number), 0) / withDrift.length) * 100
      ) / 100
    : null;

  const wins = withDrift.filter((w) => (w.vsUniversePct ?? 0) > 0).length;
  const why =
    (withDrift.length > 0
      ? `${PEAD_LABEL}. Drift = next FY-end close ÷ this FY-end close − 1, so earnings news timing inside the year is NOT resolved — a strong result in April and a poor one in March both land on the same window. ` +
        `Closes are reconstructed from the stored FY-end marks (${profile.companyType === "financial" ? "histPb × book value per share" : "histPe × EPS"}); years without a usable mark are skipped, and only ADJACENT fiscal years form a window (${windows.length - withDrift.length} window(s) had no next-year close). `
      : `${PEAD_LABEL}. No usable FY-end valuation marks — the annual approximation could not form a single window; the quarterly study below (where present) stands on its own. `) +
    (uMed != null && withDrift.length > 0
      ? `Universe median same-window drift ${uMed.toFixed(1)}% (median of all adjacent close pairs in the cached universe) — ${wins}/${withDrift.length} window(s) beat it.`
      : uMed != null
        ? `Universe median same-window drift ${uMed.toFixed(1)}% supplied, but no annual window to compare.`
        : "No universe median was supplied — vsUniversePct stays null instead of comparing the company against itself.");

  return {
    label: PEAD_LABEL,
    windows,
    hitRatePct,
    avgDriftPct,
    universeMedianDriftPct: uMed,
    ...(qSection ? { quarterly: qSection } : {}),
    why,
  };
}

const QUARTER_CLOSE_LOOKBACK_DAYS = 14;

export function quarterEndClose(
  periodEndKey: string,
  closesAscending: { dateKey: string; close: number }[],
): number | null {
  const endMs = Date.parse(periodEndKey);
  if (!Number.isFinite(endMs)) return null;
  const cutoff = new Date(endMs - QUARTER_CLOSE_LOOKBACK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  let best: number | null = null;
  for (const c of closesAscending) {
    if (c.dateKey > periodEndKey) break;
    if (c.dateKey >= cutoff) best = c.close;
  }
  return best;
}

const quarterSeq = (fy: number, quarter: number) => fy * 4 + quarter;

const validKeyMs = (k: string | null | undefined): number | null =>
  typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(Date.parse(`${k}T00:00:00Z`))
    ? Date.parse(`${k}T00:00:00Z`)
    : null;

const ANNOUNCEMENT_CLOSE_LOOKAHEAD_DAYS = 14;

export function firstCloseOnOrAfter(
  fromKey: string,
  closesAscending: { dateKey: string; close: number }[],
): number | null {
  const fromMs = validKeyMs(fromKey);
  if (fromMs === null) return null;
  const limitKey = new Date(fromMs + ANNOUNCEMENT_CLOSE_LOOKAHEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  for (const c of closesAscending) {
    if (c.dateKey < fromKey) continue;
    if (c.dateKey > limitKey) break;
    return c.close;
  }
  return null;
}

export function buildQuarterlyPeadSection(
  quarterly?: QuarterlyPeadInputs | null,
): QuarterlyPeadSection | null {
  if (!quarterly || !Array.isArray(quarterly.quarters) || quarterly.quarters.length === 0) {
    return null;
  }
  const rows = quarterly.quarters
    .filter((q) => q && typeof q.periodEndKey === "string" && Number.isFinite(q.fy) && Number.isFinite(q.quarter))
    .slice()
    .sort((a, b) => a.periodEndKey.localeCompare(b.periodEndKey));
  if (rows.length === 0) return null;
  const closes = (Array.isArray(quarterly.closes) ? quarterly.closes : [])
    .filter((c) => c && typeof c.dateKey === "string" && typeof c.close === "number" && Number.isFinite(c.close) && c.close > 0)
    .slice()
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const patByKey = new Map<string, number | null>();
  for (const q of rows) patByKey.set(`${q.quarter}:${q.fy}`, q.patCr ?? null);

  const yoyHistoryByQuarter = new Map<number, number[]>();

  const windows: QuarterlyPeadWindow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const q = rows[i]!;
    const next = rows[i + 1];
    const adjacent =
      next != null && quarterSeq(next.fy, next.quarter) === quarterSeq(q.fy, q.quarter) + 1;

    const annMs = validKeyMs(q.announcementDate ?? null);
    const annKey = annMs !== null ? ((q.announcementDate as string) ?? null) : null;
    let close: number | null;
    let nextClose: number | null;
    let anchor: "announcement" | "quarter-end";
    if (annMs !== null) {
      anchor = "announcement";
      close = firstCloseOnOrAfter(annKey!, closes);
      if (adjacent && next) {

        const nextEndMs = validKeyMs(next.periodEndKey);
        const thisEndMs = validKeyMs(q.periodEndKey);
        const windowDays = nextEndMs !== null && thisEndMs !== null ? Math.round((nextEndMs - thisEndMs) / 86_400_000) : null;
        nextClose =
          windowDays != null && windowDays > 0
            ? firstCloseOnOrAfter(new Date(annMs + windowDays * 86_400_000).toISOString().slice(0, 10), closes)
            : null;
      } else {
        nextClose = null;
      }
    } else {
      anchor = "quarter-end";
      close = quarterEndClose(q.periodEndKey, closes);
      nextClose = adjacent ? quarterEndClose((rows[i + 1] as QuarterlyWindowInput).periodEndKey, closes) : null;
    }
    const driftPct =
      close != null && nextClose != null ? (nextClose / close - 1) * 100 : null;

    const priorPat = patByKey.get(`${q.quarter}:${q.fy - 1}`) ?? null;
    const thisPat = q.patCr ?? null;
    const patYoyPct =
      thisPat != null && priorPat != null && priorPat > 0
        ? (thisPat / priorPat - 1) * 100
        : null;

    const history = yoyHistoryByQuarter.get(q.quarter) ?? [];
    let sueLite: number | null = null;
    if (patYoyPct != null && history.length >= 3) {
      const mean = history.reduce((s, v) => s + v, 0) / history.length;
      const variance = history.reduce((s, v) => s + (v - mean) ** 2, 0) / (history.length - 1);
      const std = Math.sqrt(variance);

      if (std > 1e-9) sueLite = (patYoyPct - mean) / std;
    }
    if (patYoyPct != null) {
      yoyHistoryByQuarter.set(q.quarter, [...history, patYoyPct]);
    }

    windows.push({
      fy: q.fy,
      quarter: q.quarter,
      periodLabel: q.periodLabel,
      periodEndKey: q.periodEndKey,
      revenueCr: q.revenueCr ?? null,
      patCr: thisPat,
      closeAtResult: close == null ? null : Math.round(close * 100) / 100,
      closeNext: nextClose == null ? null : Math.round(nextClose * 100) / 100,
      driftPct: driftPct == null ? null : Math.round(driftPct * 100) / 100,
      patYoyPct: patYoyPct == null ? null : Math.round(patYoyPct * 100) / 100,
      sueLite: sueLite == null ? null : Math.round(sueLite * 100) / 100,

      ...(annKey != null ? { announcementDate: annKey, anchor } : {}),
    });
  }

  const driftWindows = windows.filter((w) => w.driftPct != null);
  const quartersWithClose = windows.filter((w) => w.closeAtResult != null).length;
  const hitRatePct = driftWindows.length
    ? Math.round((driftWindows.filter((w) => (w.driftPct as number) > 0).length / driftWindows.length) * 1000) / 10
    : null;
  const avgDriftPct = driftWindows.length
    ? Math.round(
        (driftWindows.reduce((s, w) => s + (w.driftPct as number), 0) / driftWindows.length) * 100,
      ) / 100
    : null;
  const gaps = windows.filter((w) => w.closeAtResult != null && w.closeNext == null).length;

  const linkedQuarters = windows.filter((w) => w.announcementDate != null).length;
  const measuredFromAnnouncements = driftWindows.filter((w) => w.anchor === "announcement").length;
  const anyLinked = linkedQuarters > 0;

  const label = !anyLinked
    ? PEAD_QUARTER_LABEL
    : driftWindows.length > 0
      ? `${PEAD_QUARTER_REAL_LABEL} — ${measuredFromAnnouncements} of ${driftWindows.length} drift windows${measuredFromAnnouncements < driftWindows.length ? "; the remaining windows still use the quarter-end approximation" : ""}`
      : `${PEAD_QUARTER_REAL_LABEL} — announcement dates linked to ${linkedQuarters} quarter(s), but no complete drift window yet`;

  const legacyWhy =
    `${PEAD_QUARTER_LABEL}. ${rows.length} quarter result(s) stored; ${quartersWithClose} had a stored close on the quarter-end date or within the previous ${QUARTER_CLOSE_LOOKBACK_DAYS} days ` +
    `(${rows.length - quartersWithClose} without → null, never interpolated). ` +
    `Drift runs from one quarter end to the NEXT ADJACENT quarter end only — ${gaps} window(s) were skipped for a missing next quarter or next close, never stretched across a gap. ` +
    (driftWindows.length
      ? `${driftWindows.length} drift window(s): ${hitRatePct?.toFixed(1)}% positive, average ${avgDriftPct?.toFixed(2)}%. `
      : "No complete drift window could be formed — the table below shows what is stored, honestly null. ") +
    `SUE-lite compares each quarter's PAT YoY with the mean/std of the SAME quarter's earlier YoY changes (≥ 3 observations needed; quarters with less history stay null — never noise).`;

  const why = !anyLinked
    ? legacyWhy
    : `${PEAD_QUARTER_REAL_LABEL} — measured from actual announcement dates (${measuredFromAnnouncements} of ${driftWindows.length} drift windows; ${linkedQuarters} of ${rows.length} stored quarters carry a linked announcement date). ` +
      `A linked window starts at the FIRST stored close ON or within ${ANNOUNCEMENT_CLOSE_LOOKAHEAD_DAYS} days after the announcement date and keeps the existing window LENGTH (this quarter end → next quarter end), so an after-market announcement uses the same day's close — the standard daily-data PEAD approximation; no stored close in the forward window → null, never interpolated, never a close from before the announcement. ` +
      (measuredFromAnnouncements < driftWindows.length
        ? `MIXED RECORD: ${driftWindows.length - measuredFromAnnouncements} window(s) still use the quarter-end approximation (announcement date not linked for that quarter) — read those rows with the old caveat. `
        : "") +
      `${rows.length} quarter result(s) stored; ${quartersWithClose} had a stored anchor close. ` +
      (driftWindows.length
        ? `${driftWindows.length} drift window(s): ${hitRatePct?.toFixed(1)}% positive, average ${avgDriftPct?.toFixed(2)}%. `
        : "No complete drift window could be formed — the table below shows what is stored, honestly null. ") +
      `SUE-lite compares each quarter's PAT YoY with the mean/std of the SAME quarter's earlier YoY changes (≥ 3 observations needed; quarters with less history stay null — never noise).`;

  return {
    label,
    windows,
    hitRatePct,
    avgDriftPct,
    quartersStored: rows.length,
    quartersWithClose,
    windowsWithDrift: driftWindows.length,

    ...(anyLinked ? { linkedQuarters, measuredFromAnnouncements } : {}),
    why,
  };
}
