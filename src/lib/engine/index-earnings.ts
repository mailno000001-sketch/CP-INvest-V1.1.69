export interface IndexSeriesPoint {

  date: string;

  value: number;
}

export type ExcessVerdict = "EXCESS_POSITIVE" | "EXCESS_NEGATIVE";

export type EpsTrend = "RISING" | "FALLING" | "FLAT";

export interface IndexEarningsResult {

  eps: number | null;

  epsYoYPct: number | null;

  earningsYieldPct: number | null;

  gsec10yPct: number | null;

  excessYieldPct: number | null;

  verdict: ExcessVerdict | null;

  epsTrend: EpsTrend | null;

  alignedBars: number;

  droppedPairs: number;

  note: string;
}

const MIN_ALIGNED_BARS = 60;

const YOY_TARGET_LAG_DAYS = 365;

const YOY_ANCHOR_WINDOW_DAYS = 10;

const GSEC_MAX_STALENESS_DAYS = 7;

const EPS_TREND_BAND_PCT = 2;

const MS_PER_DAY = 86_400_000;

function parseDateKey(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const rt = new Date(ms);

  if (
    rt.getUTCFullYear() !== y ||
    rt.getUTCMonth() !== mo - 1 ||
    rt.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

interface EpsBar {
  date: string;
  ms: number | null;
  eps: number;
  pe: number;
}

export function indexEarnings(
  levelSeries: ReadonlyArray<IndexSeriesPoint>,
  peSeries: ReadonlyArray<IndexSeriesPoint>,
  gsecSeries?: ReadonlyArray<IndexSeriesPoint>,
): IndexEarningsResult {

  const peByDate = new Map<string, number>();
  for (const p of peSeries) peByDate.set(p.date, p.value);

  const joined: Array<{ date: string; level: number; pe: number }> = [];
  const seenLevelDates = new Set<string>();
  for (const l of levelSeries) {
    if (seenLevelDates.has(l.date)) continue;
    seenLevelDates.add(l.date);
    const pe = peByDate.get(l.date);
    if (pe === undefined) continue;
    joined.push({ date: l.date, level: l.value, pe });
  }

  joined.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const alignedBars = joined.length;

  if (alignedBars < MIN_ALIGNED_BARS) {
    return {
      eps: null,
      epsYoYPct: null,
      earningsYieldPct: null,
      gsec10yPct: null,
      excessYieldPct: null,
      verdict: null,
      epsTrend: null,
      alignedBars,
      droppedPairs: 0,
      note:
        `INSUFFICIENT ALIGNED BARS (<60) — only ${alignedBars} level ∩ PE bars align on ` +
        "exact dates; the EPS derivation and every derived read abstain (honest DATA-GAP, nothing fabricated)",
    };
  }

  const epsBars: EpsBar[] = [];
  let droppedPairs = 0;
  for (const j of joined) {
    if (!Number.isFinite(j.level) || !Number.isFinite(j.pe) || j.pe <= 0) {
      droppedPairs++;
      continue;
    }
    epsBars.push({ date: j.date, ms: parseDateKey(j.date), eps: j.level / j.pe, pe: j.pe });
  }

  const last = epsBars.at(-1) ?? null;
  const eps = last !== null && Number.isFinite(last.eps) ? last.eps : null;

  const earningsYieldPct = last !== null && last.pe > 0 ? 100 / last.pe : null;

  let epsYoYPct: number | null = null;
  let anchorNote: string | null = null;
  if (last === null || last.ms === null || eps === null) {
    if (eps !== null) {
      anchorNote =
        "EPS_YOY_ANCHOR_NOT_FOUND — the latest bar date key is not a parseable calendar date";
    }

  } else {
    const targetMs = last.ms - YOY_TARGET_LAG_DAYS * MS_PER_DAY;
    let anchor: EpsBar | null = null;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const b of epsBars) {
      if (b.ms === null) continue;
      const diff = Math.abs(b.ms - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        anchor = b;
      }
    }
    if (anchor === null || bestDiff > YOY_ANCHOR_WINDOW_DAYS * MS_PER_DAY) {
      anchorNote =
        `EPS_YOY_ANCHOR_NOT_FOUND — no EPS bar within ±${YOY_ANCHOR_WINDOW_DAYS} days of the ` +
        `${YOY_TARGET_LAG_DAYS}-days-before-latest target; YoY and trend abstain (no fudged anchor)`;
    } else if (anchor.eps === 0) {
      anchorNote =
        "EPS_YOY_ANCHOR_ZERO_EPS — the anchor bar EPS is 0, the YoY ratio is undefined (division guard)";
    } else {
      const yoy = (eps / anchor.eps - 1) * 100;
      if (Number.isFinite(yoy)) {
        epsYoYPct = yoy;
      } else {
        anchorNote = "EPS_YOY_NON_FINITE — the YoY ratio did not compute to a finite number";
      }
    }
  }

  const epsTrend: EpsTrend | null =
    epsYoYPct === null
      ? null
      : epsYoYPct > EPS_TREND_BAND_PCT
        ? "RISING"
        : epsYoYPct < -EPS_TREND_BAND_PCT
          ? "FALLING"
          : "FLAT";

  let gsec10yPct: number | null = null;
  let gsecDate: string | null = null;
  let gsecMs: number | null = null;
  if (gsecSeries !== undefined) {
    for (const g of gsecSeries) {
      const ms = parseDateKey(g.date);
      if (ms === null) continue;

      if (gsecMs === null || ms >= gsecMs) {
        gsecMs = ms;
        gsecDate = g.date;

        gsec10yPct = Number.isFinite(g.value) ? g.value : null;
      }
    }
  }

  const excessYieldPct =
    earningsYieldPct !== null && gsec10yPct !== null
      ? earningsYieldPct - gsec10yPct
      : null;
  let verdict: ExcessVerdict | null = null;
  if (excessYieldPct !== null && excessYieldPct > 0) verdict = "EXCESS_POSITIVE";
  else if (excessYieldPct !== null && excessYieldPct < 0) verdict = "EXCESS_NEGATIVE";

  let gsecMismatchNote: string | null = null;
  if (gsecMs !== null && last !== null && last.ms !== null) {
    const staleDays = Math.abs(gsecMs - last.ms) / MS_PER_DAY;
    if (staleDays > GSEC_MAX_STALENESS_DAYS) {
      gsecMismatchNote =
        `GSEC_DATE_MISMATCH — the G-Sec latest date ${gsecDate} is ${Math.round(staleDays)} days ` +
        `from the read as-of date ${last.date} (tolerance ${GSEC_MAX_STALENESS_DAYS} days); ` +
        "the excess is still computed but carries this staleness";
    }
  }

  const parts: string[] = [];
  if (droppedPairs > 0) {
    parts.push(
      `DROPPED_PAIRS(${droppedPairs}) — PE ≤ 0 or non-finite level/PE; the pair is excluded from the EPS series`,
    );
  }
  if (eps === null) {
    parts.push("EPS_UNAVAILABLE — no aligned pair survived the PE guard; no EPS read exists");
  } else if (anchorNote !== null) {
    parts.push(anchorNote);
  }
  if (gsecSeries !== undefined && gsec10yPct === null) {
    parts.push(
      "GSEC_UNAVAILABLE — the provided 10Y G-Sec series has no parseable-date, finite-value point",
    );
  }
  if (gsecMismatchNote !== null) parts.push(gsecMismatchNote);
  if (excessYieldPct === 0) {
    parts.push(
      "EXCESS_EXACTLY_ZERO — the earnings yield equals the G-Sec yield; neither cross-asset verdict applies",
    );
  }
  if (parts.length === 0) parts.push(`OK — EPS derived over ${alignedBars} aligned bars`);

  return {
    eps,
    epsYoYPct,
    earningsYieldPct,
    gsec10yPct,
    excessYieldPct,
    verdict,
    epsTrend,
    alignedBars,
    droppedPairs,
    note: parts.join(" · "),
  };
}
