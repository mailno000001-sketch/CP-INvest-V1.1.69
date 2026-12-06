import { NextResponse } from "next/server";
import { getAllAnalytics } from "@/lib/analytics-service";
import { fyEndClose } from "@/lib/engine/pead";
import { runBacktest, strategyFyReturnSeries, type BacktestEntryInput, type BacktestTrialRecord, appendTrial, parseTrialsLedger, TRIALS_LEDGER_SETTING_KEY } from "@/lib/engine/backtest";
import { deflatedSharpe, DSR_MIN_TRIALS, type DeflatedSharpeResult, HANDSET_CONSTANT_TRIALS } from "@/lib/engine/deflated-sharpe";
import { probabilityOfBacktestOverfitting, PBO_MIN_TRIALS, PBO_DEFAULT_PARTITIONS, type PboResult } from "@/lib/engine/backtest-overfitting";
import { thesisSurvival as computeThesisSurvival, KM_MIN_OBSERVATIONS, type CohortSurvival, type KaplanMeierResult, type SurvivalObservation } from "@/lib/engine/thesis-survival";
import { tripleBarrierLabels } from "@/lib/engine/triple-barrier";
import { istDateKey } from "@/lib/engine/order-tracking";
import { stdev } from "@/lib/engine/math";
import { buildBenchmarkComparison, dividendReinvestmentFactor, totalReturnCagrPct, type SeriesPoint } from "@/lib/engine/tri-backtest";
import { archiveEraLabel, pitAttrition } from "@/lib/engine/truth-archive";
import { getArchiveStatus } from "@/lib/market-data/bhavcopy-archive";
import { db } from "@/lib/db";

const BG_LOCK = globalThis as typeof globalThis & { __ccBacktestTrialsLock?: Promise<unknown> };
async function withTrialsLedgerLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = BG_LOCK.__ccBacktestTrialsLock ?? Promise.resolve();
  const run = prev.then(() => fn(), () => fn());
  BG_LOCK.__ccBacktestTrialsLock = run;
  return run;
}

export const dynamic = "force-dynamic";

const STRATEGIES = ["saurabh-mukherjea", "quality"] as const;
type Strategy = (typeof STRATEGIES)[number];
const YEARS_ALLOWED = [5, 7, 10] as const;
const ENTRY_CAP = 500;

const STRATEGY_LABELS: Record<Strategy, string> = {
  "saurabh-mukherjea": "Saurabh Mukherjea (strict ≥10% growth + ≥15% ROCE, year by year)",
  quality: "Business Quality Score ≥ 70",
};

interface QualifiedRow {
  ticker: string;
  name: string;
  entryFy: string;
  exitFy: string;

  entryYear: number;
  exitYear: number;
  entryPrice: number;
  exitPrice: number;
  yearsHeld: number;
  cagrPct: number;
  coffeeCanPass: boolean;
  qualityScore: number | null;

  fyCloses: Map<number, number>;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const strategyParam = (searchParams.get("strategy") ?? "saurabh-mukherjea").toLowerCase();
    const yearsParam = Number(searchParams.get("years") ?? "10");

    if (!STRATEGIES.includes(strategyParam as Strategy)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Unknown strategy "${strategyParam}" — allowed: ${STRATEGIES.join(", ")}`,
          allowedStrategies: STRATEGIES,
        },
        { status: 400 }
      );
    }
    const strategy = strategyParam as Strategy;

    if (!YEARS_ALLOWED.includes(yearsParam as 5 | 7 | 10)) {
      return NextResponse.json(
        {
          ok: false,
          error: `years must be one of ${YEARS_ALLOWED.join(", ")} (got "${searchParams.get("years") ?? ""}")`,
          allowedYears: YEARS_ALLOWED,
        },
        { status: 400 }
      );
    }
    const years = yearsParam as 5 | 7 | 10;

    const all = await getAllAnalytics();

    const qualified: QualifiedRow[] = [];
    for (const { profile, detail } of all) {
      const fs = detail.financials;
      const entryIdx = fs.length - 1 - years;
      if (entryIdx < 0) continue;
      const entryRow = fs[entryIdx];
      const exitRow = fs[fs.length - 1];
      const entryPrice = fyEndClose(entryRow, profile.companyType);
      const exitPrice = fyEndClose(exitRow, profile.companyType);
      if (entryPrice == null || entryPrice <= 0 || exitPrice == null || exitPrice <= 0) continue;
      const yearsHeld = exitRow.year - entryRow.year;
      if (yearsHeld < 1) continue;

      const fyCloses = new Map<number, number>();
      for (const row of fs) {
        if (row.year < entryRow.year || row.year > exitRow.year) continue;
        const close = fyEndClose(row, profile.companyType);
        if (close != null && Number.isFinite(close) && close > 0) fyCloses.set(row.year, close);
      }
      qualified.push({
        ticker: profile.ticker,
        name: profile.name,
        entryFy: entryRow.fiscalYear,
        exitFy: exitRow.fiscalYear,
        entryYear: entryRow.year,
        exitYear: exitRow.year,
        entryPrice,
        exitPrice,
        yearsHeld,
        cagrPct: (Math.pow(exitPrice / entryPrice, 1 / yearsHeld) - 1) * 100,
        coffeeCanPass: detail.coffeeCan.status === "SAURABH MUKHERJEA PASS",
        qualityScore: detail.businessQuality.total ?? null,
        fyCloses,
      });
    }

    const universeReturns = qualified.map((q) => q.cagrPct);

    let picked: QualifiedRow[] = [];
    let strategyWhy = "";
    if (strategy === "saurabh-mukherjea") {
      picked = qualified.filter((q) => q.coffeeCanPass);
      strategyWhy = `Strict Saurabh Mukherjea PASS (revenue growth ≥10% AND ROCE ≥15% for EVERY year) — ${picked.length} of ${qualified.length} qualifying companies.`;
    } else {
      picked = qualified.filter((q) => (q.qualityScore ?? 0) >= 70);
      strategyWhy = `Business Quality Score ≥ 70 — ${picked.length} of ${qualified.length} qualifying companies.`;
    }

    let trialsLedger: BacktestTrialRecord[] = [];
    let trialsLedgerRaw: string | null = null;
    try {
      const stored = await db.appSetting.findUnique({ where: { key: TRIALS_LEDGER_SETTING_KEY } });
      trialsLedgerRaw = stored?.value ?? null;
      trialsLedger = parseTrialsLedger(trialsLedgerRaw) ?? [];
    } catch {
      trialsLedger = [];
    }
    const inputs: BacktestEntryInput[] = picked.map((q) => ({
      ticker: q.ticker,
      name: q.name,
      strategyLabel: `${strategy} ${years}Y`,
      entryPrice: q.entryPrice,
      exitPrice: q.exitPrice,
      yearsHeld: q.yearsHeld,
    }));
    const result = runBacktest(inputs, universeReturns, {
      costs: {},
      trialsSharpeValues: trialsLedger.map((t) => t.sharpe),
    });

    if (result.risk != null && result.summary.entries > 0) {

      let returnSeries: number[] | null = null;
      try {
        returnSeries = strategyFyReturnSeries(
          picked.map((q) => ({ ticker: q.ticker, entryYear: q.entryYear, exitYear: q.exitYear, closesByYear: q.fyCloses })),
        );
      } catch (seriesErr) {
        console.error("[api/backtest] return-series computation failed:", seriesErr);
        returnSeries = null;
      }
      const record: BacktestTrialRecord = {
        strategyLabel: `${strategy} ${years}Y`,
        atMs: Date.now(),
        entries: result.summary.entries,
        medianSpreadPct: result.summary.medianSpreadPct ?? 0,
        sharpe: result.risk.sharpe,
        sortinoRatio: result.risk.sortinoRatio ?? null,
        omegaRatio: result.risk.omegaRatio ?? null,
        ...(returnSeries != null ? { returnSeries } : {}),
      };

      try {
        await withTrialsLedgerLock(async () => {
          let freshLedger = trialsLedger;
          try {
            const storedNow = await db.appSetting.findUnique({ where: { key: TRIALS_LEDGER_SETTING_KEY } });
            freshLedger = parseTrialsLedger(storedNow?.value ?? null) ?? trialsLedger;
          } catch {
            freshLedger = trialsLedger;
          }
          const istDayOf = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
          const recordDay = istDayOf(record.atMs);
          if (freshLedger.some((t) => t.strategyLabel === record.strategyLabel && istDayOf(t.atMs) === recordDay)) {
            return;
          }
          const nextLedger = appendTrial(freshLedger, record);
          await db.appSetting.upsert({
            where: { key: TRIALS_LEDGER_SETTING_KEY },
            create: { key: TRIALS_LEDGER_SETTING_KEY, value: JSON.stringify(nextLedger) },
            update: { value: JSON.stringify(nextLedger) },
          });
        });
      } catch (persistErr) {
        console.error("[api/backtest] trials-ledger persist failed:", persistErr);
      }
    }

    let dsr:
      | (DeflatedSharpeResult & { ledgerCount: number; handsetConstantTrials: number; trialSharpeStdev: number | null })
      | null = null;
    try {
      if (result.risk != null && trialsLedger.length >= DSR_MIN_TRIALS) {

        const ledgerTrialStdev = stdev(trialsLedger.map((t) => t.sharpe));

        const nTrialsWithConstantSpace = trialsLedger.length + HANDSET_CONSTANT_TRIALS;
        const dsrResult = deflatedSharpe({
          sharpe: result.risk.sharpe,
          nObs: result.risk.n,
          skew: result.risk.skewness,
          excessKurtosis: result.risk.excessKurtosis,
          nTrials: nTrialsWithConstantSpace,
          trialSharpeStdev: ledgerTrialStdev,
        });
        if (dsrResult !== null) {
          dsr = {
            ...dsrResult,
            ledgerCount: trialsLedger.length,
            handsetConstantTrials: HANDSET_CONSTANT_TRIALS,
            trialSharpeStdev: ledgerTrialStdev,
          };
        }
      }
    } catch (dsrErr) {
      console.error("[api/backtest] dsr annotation failed:", dsrErr);
      dsr = null;
    }

    let pbo: { result: PboResult | null; ledgerTrials: number; note: string } | null = null;
    try {
      const seriesByTrial: number[][] = [];
      if (trialsLedgerRaw != null) {
        try {
          const parsedRaw: unknown = JSON.parse(trialsLedgerRaw);
          if (Array.isArray(parsedRaw)) {
            for (const rec of parsedRaw) {
              if (rec == null || typeof rec !== "object") continue;
              const s = (rec as Record<string, unknown>).returnSeries;
              if (!Array.isArray(s) || s.length === 0) continue;
              if (!s.every((x) => typeof x === "number" && Number.isFinite(x))) continue;
              seriesByTrial.push(s as number[]);
            }
          }
        } catch (err) {
          console.debug("backtest pbo ledger skip:", err);
        }
      }
      const pboResult = seriesByTrial.length > 0 ? probabilityOfBacktestOverfitting(seriesByTrial) : null;

      const minT = seriesByTrial.reduce((m, s) => Math.min(m, s.length), Number.POSITIVE_INFINITY);
      const maxT = seriesByTrial.reduce((m, s) => Math.max(m, s.length), 0);
      const note =
        pboResult !== null
          ? pboResult.note
          : seriesByTrial.length >= PBO_MIN_TRIALS
            ? `${seriesByTrial.length} ledgered trials carry a returnSeries, but the CSCV panel did not form: the engine requires every trial to cover the SAME periods (an aligned panel — the recorded series run ${Number.isFinite(minT) ? `${minT}` : "?"}..${maxT} periods) and at least 2 × ${PBO_DEFAULT_PARTITIONS} = ${2 * PBO_DEFAULT_PARTITIONS} periods (the symmetric-split floor at the default ${PBO_DEFAULT_PARTITIONS} blocks). No probability of backtest overfitting is stated (never a fabricated one).`
            : seriesByTrial.length > 0
              ? `${seriesByTrial.length} ledgered trial${seriesByTrial.length === 1 ? "" : "s"} carr${seriesByTrial.length === 1 ? "ies" : "y"} a returnSeries — below the PBO_MIN_TRIALS = ${PBO_MIN_TRIALS} floor: at fewer than 4 trials the bottom-half rank ω = (rank − 1)/(N − 1) is one coin flip, so no probability of backtest overfitting is stated (never a fabricated one).`
              : `The pre-run trials ledger${trialsLedger.length > 0 ? ` (${trialsLedger.length} record${trialsLedger.length === 1 ? "" : "s"})` : ""} carries no returnSeries: the per-FY series writer landed with this version, so only trials recorded from now on carry one — THIS run's own series is recorded on append and counts from the NEXT read. The probability of backtest overfitting (CSCV) needs each trial's per-FY return series, aligned across trials; nothing is synthesized, so PBO stays null until the ledger accumulates them.`;
      pbo = { result: pboResult, ledgerTrials: trialsLedger.length, note };
    } catch (pboErr) {
      console.error("[api/backtest] pbo annotation failed:", pboErr);
      pbo = null;
    }

    type TriDividendsSummary = {
      entriesWithDividends: number;
      entriesWithoutDividends: number;
      medianPriceCagrPct: number | null;
      medianTotalReturnCagrPct: number | null;

      medianDividendBoostPp: number | null;
      dividendsCounted: number;
      dividendsSkippedNoPrice: number;
      note: string;
    };
    let tri: {
      windowFromKey: string | null;
      windowToKey: string | null;
      benchmark: ReturnType<typeof buildBenchmarkComparison> | null;
      dividends: TriDividendsSummary | null;
      perEntryTrCagrPct: Record<string, number | null>;
    } | null = null;
    try {

      const windowSource = picked.length > 0 ? picked : qualified;
      const medYear = (vals: number[]): number | null => {
        const s = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
        if (s.length === 0) return null;
        return s[Math.floor(s.length / 2)]!;
      };
      const medEntryYear = medYear(windowSource.map((q) => q.entryYear));
      const medExitYear = medYear(windowSource.map((q) => q.exitYear));
      let benchmark: ReturnType<typeof buildBenchmarkComparison> | null = null;
      let windowFromKey: string | null = null;
      let windowToKey: string | null = null;
      if (medEntryYear != null && medExitYear != null && medExitYear > medEntryYear) {
        windowFromKey = `${medEntryYear}-03-31`;
        windowToKey = `${medExitYear}-03-31`;

        const reachBackKey = new Date(Date.parse(`${windowFromKey}T00:00:00Z`) - 15 * 86_400_000).toISOString().slice(0, 10);
        const [priceRows, triRows] = await Promise.all([
          db.marketIndicatorPoint.findMany({
            where: { name: "NIFTY_50", dateKey: { gte: reachBackKey, lte: windowToKey } },
            select: { dateKey: true, value: true },
            orderBy: { dateKey: "asc" },
          }),
          db.benchmarkRow.findMany({
            where: { symbol: "NIFTY_50_TRI", dateKey: { gte: reachBackKey, lte: windowToKey } },
            select: { dateKey: true, close: true },
            orderBy: { dateKey: "asc" },
          }),
        ]);
        const pricePoints: SeriesPoint[] = priceRows.filter((r) => r.value > 0).map((r) => ({ dateKey: r.dateKey, value: r.value }));
        const triPoints: SeriesPoint[] = triRows.filter((r) => r.close > 0).map((r) => ({ dateKey: r.dateKey, value: r.close }));
        benchmark = buildBenchmarkComparison({
          pricePoints,
          triPoints,
          fromKey: windowFromKey,
          toKey: windowToKey,
          strategyMedianCagrPct: result.summary.medianCagrPct,
        });
      }

      const perEntryTrCagrPct: Record<string, number | null> = {};
      let dividends: TriDividendsSummary | null = null;
      if (picked.length > 0) {
        const dividendTickers = [...new Set(picked.map((q) => q.ticker))].sort().slice(0, 600);
        const pickedByTickerD = new Map(picked.map((q) => [q.ticker, q]));
        const minFrom = Math.min(...dividendTickers.map((t) => pickedByTickerD.get(t)!.entryYear));
        const maxTo = Math.max(...dividendTickers.map((t) => pickedByTickerD.get(t)!.exitYear));
        const divRows = await db.dividendEvent.findMany({
          where: { ticker: { in: dividendTickers }, exDateKey: { gte: `${minFrom}-03-31`, lte: `${maxTo}-03-31` } },
          select: { ticker: true, exDateKey: true, amount: true },
          orderBy: { exDateKey: "asc" },
        });
        const divsByTicker = new Map<string, Array<{ exDateKey: string; amount: number }>>();
        for (const d of divRows) {
          if (!Number.isFinite(d.amount) || d.amount <= 0) continue;
          let arr = divsByTicker.get(d.ticker);
          if (!arr) {
            arr = [];
            divsByTicker.set(d.ticker, arr);
          }
          arr.push({ exDateKey: d.exDateKey, amount: d.amount });
        }

        const pairs: Array<{ ticker: string; exDateKey: string; reachFromKey: string }> = [];
        for (const [t, arr] of divsByTicker) {
          for (const d of arr) {
            pairs.push({
              ticker: t,
              exDateKey: d.exDateKey,
              reachFromKey: new Date(Date.parse(`${d.exDateKey}T00:00:00Z`) - 10 * 86_400_000).toISOString().slice(0, 10),
            });
          }
        }

        const closeByTickerDate = new Map<string, Map<string, number>>();
        const CHUNK = 400;
        for (let i = 0; i < pairs.length; i += CHUNK) {
          const chunk = pairs.slice(i, i + CHUNK);
          const conditions = chunk.map(() => `(ticker = ? AND dateKey >= ? AND dateKey <= ?)`);
          const params: string[] = [];
          for (const p of chunk) params.push(p.ticker, p.reachFromKey, p.exDateKey);
          const rows = await db.$queryRawUnsafe<Array<{ ticker: string; dateKey: string; close: number }>>(
            `SELECT ticker, dateKey, close FROM StockPricePoint WHERE ${conditions.join(" OR ")} ORDER BY dateKey ASC`,
            ...params,
          );
          for (const r of rows) {
            if (typeof r.close !== "number" || !(r.close > 0)) continue;
            let m = closeByTickerDate.get(r.ticker);
            if (!m) {
              m = new Map();
              closeByTickerDate.set(r.ticker, m);
            }
            m.set(r.dateKey, r.close);
          }
        }
        const resolveCloseOnOrBefore = (ticker: string, exKey: string): number | null => {
          const m = closeByTickerDate.get(ticker);
          if (!m) return null;
          let best: { key: string; close: number } | null = null;
          for (const [k, v] of m) {
            if (k <= exKey && (best == null || k > best.key)) best = { key: k, close: v };
          }
          return best?.close ?? null;
        };
        let dividendsCounted = 0;
        let dividendsSkippedNoPrice = 0;
        const withDivs: Array<{ priceCagr: number; trCagr: number }> = [];
        let withoutDivs = 0;
        for (const t of dividendTickers) {
          const q = pickedByTickerD.get(t);
          const divs = divsByTicker.get(t) ?? [];
          if (q == null) continue;
          const entryKey = `${q.entryYear}-03-31`;
          const exitKey = `${q.exitYear}-03-31`;
          const legs = divs
            .filter((d) => d.exDateKey > entryKey && d.exDateKey <= exitKey)
            .map((d) => ({ amount: d.amount, priceOnExDate: resolveCloseOnOrBefore(t, d.exDateKey) }));
          if (legs.length === 0) {
            withoutDivs += 1;
            perEntryTrCagrPct[t] = null;
            continue;
          }
          const f = dividendReinvestmentFactor(legs);
          dividendsCounted += f.counted;
          dividendsSkippedNoPrice += f.skipped;
          const tr = totalReturnCagrPct(q.entryPrice, q.exitPrice, q.yearsHeld, f.factor);
          perEntryTrCagrPct[t] = tr != null ? Math.round(tr * 100) / 100 : null;
          if (f.counted > 0 && tr != null) withDivs.push({ priceCagr: q.cagrPct, trCagr: tr });
        }
        const med = (vals: number[]): number | null => {
          const s = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
          if (s.length === 0) return null;
          return s[Math.floor(s.length / 2)]!;
        };
        dividends = {
          entriesWithDividends: withDivs.length,
          entriesWithoutDividends: withoutDivs,
          medianPriceCagrPct: med(withDivs.map((x) => x.priceCagr)) != null ? Math.round(med(withDivs.map((x) => x.priceCagr))! * 100) / 100 : null,
          medianTotalReturnCagrPct: med(withDivs.map((x) => x.trCagr)) != null ? Math.round(med(withDivs.map((x) => x.trCagr))! * 100) / 100 : null,
          medianDividendBoostPp:
            med(withDivs.map((x) => x.trCagr - x.priceCagr)) != null ? Math.round(med(withDivs.map((x) => x.trCagr - x.priceCagr))! * 100) / 100 : null,
          dividendsCounted,
          dividendsSkippedNoPrice,
          note:
            withDivs.length === 0
              ? "no picked entry has a resolvable dividend history in its window (DividendEvent rows + ex-date closes — the price-history/dividends sweep stores both) — the dividend-inclusive leg abstains"
              : `${withDivs.length} of ${dividendTickers.length} picked entries carry a dividend history${dividendTickers.length < new Set(picked.map((q) => q.ticker)).size ? ` (the dividend leg covers the first 600 tickers, alphabetical — bounded, stated)` : ""} — ${dividendsCounted} payout(s) reinvested at their own ex-date closes${dividendsSkippedNoPrice > 0 ? `, ${dividendsSkippedNoPrice} skipped (no stored close within 10 days before the ex-date — counted, never guessed)` : ""}`,
        };
      }
      tri = { windowFromKey, windowToKey, benchmark, dividends, perEntryTrCagrPct };
    } catch (triErr) {
      console.error("[api/backtest] tri annotation failed:", triErr);
      tri = null;
    }

    let survivorship: {
      pitFreezeCount: number;
      pitFirstFreezeKey: string | null;
      pitLatestFreezeKey: string | null;
      pitAttritionSummary: { disappeared: number; firstCount: number; disappearedSharePct: number | null } | null;
      archiveFirstDay: string | null;
      archiveLastDay: string | null;
      archiveDayCount: number;
      preArchiveNote: string;
      note: string;
    } | null = null;
    try {
      const freezeKeys = await db.pITUniverseRow.groupBy({ by: ["asOfKey"] }).then((gs) => gs.map((g) => g.asOfKey).sort());
      let attritionSummary: { disappeared: number; firstCount: number; disappearedSharePct: number | null } | null = null;
      if (freezeKeys.length >= 2) {
        const first = freezeKeys[0]!;
        const latest = freezeKeys[freezeKeys.length - 1]!;
        const [firstRows, latestRows] = await Promise.all([
          db.pITUniverseRow.findMany({ where: { asOfKey: first }, select: { ticker: true } }),
          db.pITUniverseRow.findMany({ where: { asOfKey: latest }, select: { ticker: true } }),
        ]);
        const att = pitAttrition(
          firstRows.map((r) => r.ticker),
          latestRows.map((r) => r.ticker),
        );
        attritionSummary = { disappeared: att.disappeared.length, firstCount: att.firstCount, disappearedSharePct: att.disappearedSharePct };
      }
      const archiveStatus = await getArchiveStatus();
      const era = archiveEraLabel({ firstDay: archiveStatus.firstDay, lastDay: archiveStatus.lastDay, dayCount: archiveStatus.dayCount });
      survivorship = {
        pitFreezeCount: freezeKeys.length,
        pitFirstFreezeKey: freezeKeys[0] ?? null,
        pitLatestFreezeKey: freezeKeys[freezeKeys.length - 1] ?? null,
        pitAttritionSummary: attritionSummary,
        archiveFirstDay: archiveStatus.firstDay,
        archiveLastDay: archiveStatus.lastDay,
        archiveDayCount: archiveStatus.dayCount,
        preArchiveNote: era.preArchiveNote,
        note:
          freezeKeys.length === 0
            ? "no PIT freezes yet (the weekly Monday-20:30-IST pass plants them) — this run's universe is today's listed companies only, stated, unavoidable"
            : attritionSummary != null
              ? `${freezeKeys.length} weekly PIT freeze(s) ${freezeKeys[0]} → ${freezeKeys[freezeKeys.length - 1]}: ${attritionSummary.disappeared} of the first freeze's ${attritionSummary.firstCount} companies (${attritionSummary.disappearedSharePct?.toFixed(1) ?? "?"}%) are absent from the latest — the OBSERVED attrition so far; this run's window still qualifies on today's state, the pre-freeze era stays survivorship-biased by construction`
              : `${freezeKeys.length} PIT freeze(s) stored — attrition needs ≥ 2 to compare`,
      };
    } catch (survErr) {
      console.error("[api/backtest] survivorship annotation failed:", survErr);
      survivorship = null;
    }

    let thesisSurvival: {

      episodes: number;

      cohorts: CohortSurvival[] | null;

      pooled: KaplanMeierResult | null;
      note: string;
    } | null = null;
    try {
      const journalRows = await db.decisionJournalEntry.findMany({
        select: { ticker: true, action: true, dateKey: true, conviction: true, outcomeGrade: true },
        orderBy: [{ dateKey: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });

      const parseKey = (key: string): { y: number; m: number; d: number } | null => {
        const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
        if (mt == null) return null;
        const y = Number(mt[1]);
        const m = Number(mt[2]);
        const d = Number(mt[3]);
        if (m < 1 || m > 12 || d < 1 || d > 31) return null;
        return { y, m, d };
      };
      const completedMonths = (fromKey: string, toKey: string): number | null => {
        const a = parseKey(fromKey);
        const b = parseKey(toKey);
        if (a == null || b == null) return null;
        const months = (b.y - a.y) * 12 + (b.m - a.m);
        return b.d < a.d ? months - 1 : months;
      };

      type Episode = { ticker: string; entryKey: string; conviction: number; closeKey: string | null; closeGrade: string | null };
      const episodes: Episode[] = [];
      const openByTicker = new Map<string, { ticker: string; entryKey: string; conviction: number }>();
      let unpairableRows = 0;
      let unusableRows = 0;
      for (const row of journalRows) {
        if (parseKey(row.dateKey) == null) {
          unusableRows += 1;
          continue;
        }
        if (row.action === "BUY") {
          if (openByTicker.has(row.ticker)) continue;
          if (!(Number.isInteger(row.conviction) && row.conviction >= 1 && row.conviction <= 5)) {
            unusableRows += 1;
            continue;
          }
          openByTicker.set(row.ticker, { ticker: row.ticker, entryKey: row.dateKey, conviction: row.conviction });
        } else if (row.action === "ADD") {
          if (!openByTicker.has(row.ticker)) unpairableRows += 1;
        } else if (row.action === "SELL" || row.action === "REDUCE") {
          const open = openByTicker.get(row.ticker);
          if (open == null) {
            unpairableRows += 1;
            continue;
          }
          openByTicker.delete(row.ticker);
          episodes.push({ ...open, closeKey: row.dateKey, closeGrade: row.outcomeGrade });
        } else {
          unpairableRows += 1;
        }
      }
      const stillOpen = [...openByTicker.values()];
      for (const open of stillOpen) episodes.push({ ...open, closeKey: null, closeGrade: null });

      const todayKey = istDateKey(Date.now());
      const HIGH_COHORT = "4-5 stars";
      const observations: SurvivalObservation[] = [];
      let excludedEpisodes = 0;
      for (const ep of episodes) {
        const months = completedMonths(ep.entryKey, ep.closeKey ?? todayKey);
        if (months == null || months < 0) {
          excludedEpisodes += 1;
          continue;
        }
        observations.push({
          cohort: ep.conviction >= 4 ? HIGH_COHORT : "1-3 stars",
          months,

          event: ep.closeKey != null && ep.closeGrade === "WRONG",
        });
      }

      observations.sort((a, b) => (a.cohort === b.cohort ? 0 : a.cohort === HIGH_COHORT ? -1 : 1));
      const deaths = observations.filter((o) => o.event).length;
      const bookkeeping =
        `${journalRows.length} journal row${journalRows.length === 1 ? "" : "s"} read → ${episodes.length} BUY episode${episodes.length === 1 ? "" : "s"} ` +
        `(${episodes.length - stillOpen.length} closed, ${stillOpen.length} still open)` +
        `${unpairableRows > 0 ? `, ${unpairableRows} unpairable row${unpairableRows === 1 ? "" : "s"} ignored (ADD/SELL/REDUCE with no open episode, or an unknown action)` : ""}` +
        `${unusableRows > 0 ? `, ${unusableRows} unusable row${unusableRows === 1 ? "" : "s"} skipped (bad dateKey or conviction outside 1-5)` : ""}` +
        `${excludedEpisodes > 0 ? `, ${excludedEpisodes} episode${excludedEpisodes === 1 ? "" : "s"} excluded (unusable date span)` : ""}.`;
      const mappingNote =
        `Mapping: one episode = one BUY on a ticker closed by its first later SELL/REDUCE on the same ticker (ADDs — and second BUYs — extend, start unchanged); ` +
        `thesis death = the closing action graded WRONG (${deaths} of ${observations.length} observation${observations.length === 1 ? "" : "s"}); ` +
        `RIGHT/MIXED/PENDING closes and the ${stillOpen.length} still-open episode${stillOpen.length === 1 ? "" : "s"} are censorings, not deaths (open ones censored at today, ${todayKey} IST); ` +
        `cohorts = the opening BUY's conviction band; months = completed months from entry to close.`;
      if (observations.length === 0) {

        const why =
          journalRows.length === 0
            ? "The decision journal is empty"
            : episodes.length === 0
              ? `${journalRows.length} decision-journal row${journalRows.length === 1 ? "" : "s"} read, but no BUY episode exists to open one`
              : `${episodes.length} BUY episode${episodes.length === 1 ? "" : "s"} built, but none carried a usable date span`;
        thesisSurvival = {
          episodes: episodes.length,
          cohorts: null,
          pooled: null,
          note: `${why} — a survival observation starts at a BUY and closes at the first later SELL/REDUCE on the same ticker, so the thesis-survival panel abstains (null cohorts and pooled, never a fabricated curve). ${bookkeeping}`,
        };
      } else {
        const engineResult = computeThesisSurvival(observations);

        thesisSurvival = {
          episodes: episodes.length,
          cohorts: engineResult?.cohorts ?? null,
          pooled: engineResult?.pooled ?? null,
          note:
            engineResult != null
              ? `${mappingNote} ${bookkeeping} ${engineResult.note}`
              : `${mappingNote} ${bookkeeping} The engine returned no comparison (below the ${KM_MIN_OBSERVATIONS}-observation floor) — the honest null.`,
        };
      }
    } catch (tsErr) {
      console.error("[api/backtest] thesis-survival annotation failed:", tsErr);
      thesisSurvival = null;
    }

    let tripleBarrier: {

      n: number;

      wins: number;

      losses: number;

      times: number;

      open: number;

      winRatePct: number | null;

      avgBarsHeld: number | null;

      avgWinRetPct: number | null;

      avgLossRetPct: number | null;
      note: string;
    } | null = null;
    try {
      const fyReturns = strategyFyReturnSeries(
        picked.map((q) => ({ ticker: q.ticker, entryYear: q.entryYear, exitYear: q.exitYear, closesByYear: q.fyCloses })),
      );

      const closes: number[] = [];
      if (fyReturns != null) {
        let level = 100;
        closes.push(level);
        for (const r of fyReturns) {
          level *= 1 + r / 100;
          closes.push(level);
        }
      }
      if (closes.length >= 3) {
        const labels = tripleBarrierLabels(closes, { upperPct: 10, lowerPct: 8, horizonBars: 60 });
        const mean1dp = (xs: number[]): number | null =>
          xs.length === 0 ? null : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
        const retOf = (lab: 1 | -1): number[] => labels.flatMap((l) => (l.label === lab && l.retPct != null ? [l.retPct] : []));
        const heldBars = labels.flatMap((l) => (l.label !== null && l.barsHeld != null ? [l.barsHeld] : []));
        const wins = labels.filter((l) => l.label === 1).length;
        const losses = labels.filter((l) => l.label === -1).length;
        if (labels.length > 0) {
          tripleBarrier = {
            n: labels.length,
            wins,
            losses,
            times: labels.filter((l) => l.label === 0).length,
            open: labels.filter((l) => l.label === null).length,
            winRatePct: wins + losses > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : null,
            avgBarsHeld: mean1dp(heldBars),
            avgWinRetPct: mean1dp(retOf(1)),
            avgLossRetPct: mean1dp(retOf(-1)),
            note: "upper +10% / lower −8% / 60-bar time limit — the first barrier touched decides",
          };
        }
      }
    } catch (tbErr) {
      console.error("[api/backtest] triple-barrier summary failed:", tbErr);
      tripleBarrier = null;
    }

    const pickedByTicker = new Map(picked.map((q) => [q.ticker, q]));
    const entryRows = [...result.entries]
      .map((e) => ({ e, q: pickedByTicker.get(e.ticker) }))
      .sort((a, b) => b.e.cagrPct - a.e.cagrPct)
      .slice(0, ENTRY_CAP)
      .map(({ e, q }) => ({
        ticker: e.ticker,
        name: e.name,
        entryFy: q?.entryFy ?? null,
        exitFy: q?.exitFy ?? null,
        yearsHeld: e.yearsHeld,
        entryPrice: e.entryPrice,
        exitPrice: e.exitPrice,
        cagrPct: e.cagrPct,

        trCagrPct: tri?.perEntryTrCagrPct[e.ticker] ?? null,
        vsUniversePct: e.vsUniversePct,
        beatUniverse: e.beatUniverse,
      }));

    return NextResponse.json({
      strategy,
      strategyLabel: STRATEGY_LABELS[strategy],
      strategyWhy,
      years,
      universeSize: universeReturns.length,
      summary: {
        winRate: result.summary.winRatePct,
        medianCagr: result.summary.medianCagrPct,
        universeMedianCagr: result.summary.universeMedianCagrPct,
        p25: result.summary.p25SpreadPct,
        p75: result.summary.p75SpreadPct,
        entryCount: result.summary.entries,
        skippedInputs: result.summary.skipped,
        medianSpread: result.summary.medianSpreadPct,
      },
      entries: entryRows,
      honestyNote: result.honestyNote,

      risk: result.risk ?? null,
      costs: result.costs ?? null,
      trialsLedgerCount: trialsLedger.length,

      dsr,

      pbo,

      tri,

      survivorship,

      thesisSurvival,

      tripleBarrier,
    });
  } catch (error) {
    console.error("backtest error", error);
    return NextResponse.json(
      { ok: false, error: "The backtest could not be computed right now — please retry." },
      { status: 500 }
    );
  }
}
