import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { grangerCausality } from "@/lib/engine/granger";

import {
  GSEC_10Y_NAME,
  GSEC_2Y_NAME,
  REPO_RATE_NAME,
  CPI_YOY_NAME,
  IIP_YOY_NAME,
  GDP_GROWTH_NAME,
  INDIA_VIX_NAME,
  USDINR_NAME,
  BRENT_CRUDE_NAME,
  WTI_CRUDE_NAME,
  GOLD_NAME,
  SPX_NAME,
  US_10Y_NAME,
  DXY_NAME,
  HANG_SENG_NAME,
  NIKKEI_225_NAME,
  EM_PROXY_NAME,
} from "@/lib/market-data/market-indicators";
import { BENCHMARK_INDEX_NAME } from "@/lib/market-data/benchmark-index";

export const dynamic = "force-dynamic";

const GRANGER_LAG = 2;

const MIN_ALIGNED_MONTHS = 30;

const TEST_WINDOW_MONTHS = 36;

const READ_WINDOW_MONTHS = 39;

const CACHE_TTL_MS = 30 * 60 * 1000;

const MACRO_CAUSE_SERIES: ReadonlyArray<{ key: string; label: string }> = [
  { key: GSEC_10Y_NAME, label: "India 10Y G-sec yield" },
  { key: GSEC_2Y_NAME, label: "India 2Y G-sec yield" },
  { key: REPO_RATE_NAME, label: "India repo rate" },
  { key: CPI_YOY_NAME, label: "India CPI inflation (YoY)" },
  { key: IIP_YOY_NAME, label: "India industrial production (YoY)" },
  { key: GDP_GROWTH_NAME, label: "India GDP growth" },
  { key: INDIA_VIX_NAME, label: "India VIX" },
  { key: USDINR_NAME, label: "USD/INR" },
  { key: BRENT_CRUDE_NAME, label: "Brent crude" },
  { key: WTI_CRUDE_NAME, label: "WTI crude" },
  { key: GOLD_NAME, label: "Gold (USD/oz)" },
  { key: SPX_NAME, label: "S&P 500" },
  { key: US_10Y_NAME, label: "US 10Y Treasury yield" },
  { key: DXY_NAME, label: "US dollar index" },
  { key: HANG_SENG_NAME, label: "Hang Seng" },
  { key: NIKKEI_225_NAME, label: "Nikkei 225" },
  { key: EM_PROXY_NAME, label: "EM proxy (EEMA)" },
];

interface GrangerRow {
  seriesKey: string;
  label: string;
  verdict: "insufficient-data" | "no-evidence" | "causes";
  pValue: number | null;
  fStat: number | null;
  n: number;
  significant: boolean | null;
  note: string;
}

interface FmSummary {
  r2Mean: number | null;
  nPeriodsUsed: number;
  nPeriods: number;
  note: string;
}

interface FmPremiumRow {
  factor: string;
  mean: number | null;
  se: number | null;
  tStat: number | null;
  pValue: number | null;
  nPeriodsUsed: number;
}

interface FactorMathPayload {
  ok: boolean;
  granger: GrangerRow[];
  premia: FmPremiumRow[];
  fm: FmSummary;
  meta: {
    monthsTested: number;
    seriesTested: number;
    note: string;
  };
}

const MEMO_GLOBAL = globalThis as typeof globalThis & {
  __factorMathMemo?: { at: number; payload: FactorMathPayload };
};

function windowStartKey(now: Date, monthsBack: number): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1))
    .toISOString()
    .slice(0, 10);
}

function nextMonthKey(monthKey: string): string {
  const y = Number(monthKey.slice(0, 4));
  const m = Number(monthKey.slice(5, 7));
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

function monthlyLastObservation(rows: Array<{ dateKey: string; value: number }>): Array<{ monthKey: string; value: number }> {
  const last = new Map<string, { dateKey: string; value: number }>();
  for (const r of rows) {
    if (!Number.isFinite(r.value)) continue;
    const monthKey = r.dateKey.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
    const prev = last.get(monthKey);
    if (prev === undefined || r.dateKey > prev.dateKey) last.set(monthKey, { dateKey: r.dateKey, value: r.value });
  }
  return [...last.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([monthKey, p]) => ({ monthKey, value: p.value }));
}

function longestContiguousRun(monthKeys: string[]): string[] {
  let best: string[] = [];
  let run: string[] = [];
  for (const mk of monthKeys) {
    if (run.length === 0 || nextMonthKey(run[run.length - 1]) === mk) run.push(mk);
    else run = [mk];
    if (run.length > best.length) best = run;
  }
  return best;
}

async function computeFactorMath(): Promise<FactorMathPayload> {
  const now = new Date();
  const cutoffKey = windowStartKey(now, READ_WINDOW_MONTHS);

  const allNames = [BENCHMARK_INDEX_NAME, ...MACRO_CAUSE_SERIES.map((s) => s.key)];
  const rows = await db.marketIndicatorPoint.findMany({
    where: { name: { in: allNames }, dateKey: { gte: cutoffKey } },
    orderBy: { dateKey: "asc" },
    select: { name: true, dateKey: true, value: true },
  });
  const bySeries = new Map<string, Array<{ dateKey: string; value: number }>>();
  for (const r of rows) {
    const bucket = bySeries.get(r.name) ?? [];
    bucket.push({ dateKey: r.dateKey, value: r.value });
    bySeries.set(r.name, bucket);
  }

  const niftyMonthly = monthlyLastObservation(bySeries.get(BENCHMARK_INDEX_NAME) ?? []);
  const returnByMonth = new Map<string, number>();
  for (let i = 1; i < niftyMonthly.length; i++) {
    const prev = niftyMonthly[i - 1];
    const cur = niftyMonthly[i];
    if (nextMonthKey(prev.monthKey) !== cur.monthKey) continue;
    if (!(prev.value > 0) || !(cur.value > 0)) continue;
    const r = cur.value / prev.value - 1;
    if (Number.isFinite(r)) returnByMonth.set(cur.monthKey, r);
  }

  const granger: GrangerRow[] = [];
  let thinSkipped = 0;
  let longestTested = 0;
  for (const def of MACRO_CAUSE_SERIES) {
    const monthly = monthlyLastObservation(bySeries.get(def.key) ?? []);

    const alignedMonths = monthly.filter((p) => returnByMonth.has(p.monthKey)).map((p) => p.monthKey);
    const runKeys = longestContiguousRun(alignedMonths);
    if (runKeys.length < MIN_ALIGNED_MONTHS) {
      thinSkipped += 1;
      continue;
    }

    const windowKeys = runKeys.slice(-TEST_WINDOW_MONTHS);
    const windowSet = new Set(windowKeys);
    const cause: number[] = [];
    const effect: number[] = [];
    for (const p of monthly) {
      if (!windowSet.has(p.monthKey)) continue;
      const r = returnByMonth.get(p.monthKey);
      if (r === undefined) continue;
      cause.push(p.value);
      effect.push(r);
    }

    const res = grangerCausality(cause, effect, GRANGER_LAG);
    granger.push({
      seriesKey: def.key,
      label: def.label,
      verdict: res.verdict,
      pValue: res.pValue,
      fStat: res.fStat,
      n: res.n,
      significant: res.significant,
      note: res.note,
    });
    if (windowKeys.length > longestTested) longestTested = windowKeys.length;
  }

  const fm: FmSummary = {
    r2Mean: null,
    nPeriodsUsed: 0,
    nPeriods: 0,
    note:
      "Fama–MacBeth premia need the matured outcome ledger — graded predictions must accumulate first: " +
      "the ledger's one exported reader (readScoringOutcomeRows) serves the newest matured snapshot per ticker — a single cross-section — " +
      "not the per-(period, stock) panel of ≥ 8 monthly cross-sections × ≥ 10 complete rows the two-pass fit needs, " +
      "so no panel is forced and every premium stays null by design (a refusal, never a zero).",
  };

  const stored = MACRO_CAUSE_SERIES.filter((s) => (bySeries.get(s.key)?.length ?? 0) > 0).length;
  const metaNote =
    granger.length === 0
      ? `No stored macro series carries the ${MIN_ALIGNED_MONTHS} aligned contiguous monthly observations the screen needs yet ` +
        `(${stored} of ${MACRO_CAUSE_SERIES.length} candidate series have any stored points in the newest ~${READ_WINDOW_MONTHS} months; ` +
        `NIFTY_50 benchmark months with a return: ${returnByMonth.size}) — run FETCH ALL DATA and let the daily macro sweeps accumulate. ` +
        `Nothing is fabricated: the Granger list is empty by refusal, and a series that fails to lead never earns a prediction tilt.`
      : `Granger screen at lag ${GRANGER_LAG} on monthly last-observation values, newest ≤ ${TEST_WINDOW_MONTHS} aligned contiguous months per series: ` +
        `${granger.length} of ${MACRO_CAUSE_SERIES.length} candidate series screened` +
        (thinSkipped > 0 ? `, ${thinSkipped} skipped for thin history (< ${MIN_ALIGNED_MONTHS} aligned months — counted, never padded)` : "") +
        `. A series that fails to lead never earns a prediction tilt; passing buys consideration, never the tilt itself. ` +
        `Fama–MacBeth leg: ${fm.note}`;

  return {
    ok: true,
    granger,
    premia: [],
    fm,
    meta: {
      monthsTested: longestTested,
      seriesTested: granger.length,
      note: metaNote,
    },
  };
}

export async function GET() {
  try {
    const memo = MEMO_GLOBAL.__factorMathMemo;
    if (memo && Date.now() - memo.at < CACHE_TTL_MS) {
      return NextResponse.json(memo.payload);
    }
    const payload = await computeFactorMath();
    if (payload.granger.length > 0) {
      MEMO_GLOBAL.__factorMathMemo = { at: Date.now(), payload };
    } else {
      delete MEMO_GLOBAL.__factorMathMemo;
    }
    return NextResponse.json(payload);
  } catch (error) {
    console.error("factor-math route error", error);
    return NextResponse.json({
      ok: false,
      granger: [],
      premia: [],
      fm: {
        r2Mean: null,
        nPeriodsUsed: 0,
        nPeriods: 0,
        note: "The Fama–MacBeth leg did not run — the read failed before any panel could be assembled.",
      },
      meta: {
        monthsTested: 0,
        seriesTested: 0,
        note: "The factor-math read failed on an unexpected error — nothing is fabricated; try again in a moment.",
      },
    } satisfies FactorMathPayload);
  }
}
